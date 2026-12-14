// SPDX-License-Identifier: GPL-3.0-or-later
// Sentinel: Grumete keeps an eye on the machine and speaks up when something
// needs you: memory running out, a disk filling up, the CPU cooking, one
// process eating the processor, a system service that just failed. Plus a
// check-up on demand (Super+Alt+G).
//
// Cheap by design: one pass every 30 s reading a few /proc and /sys files;
// the expensive bits (per-process scan, systemctl) only run when needed.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

import {_, fmt, ngettext} from '../lib/i18n.js';
import {launchDesktop, readText, spawnCapture} from '../lib/utils.js';

const POLL_S = 30;
const UNITS_EVERY = 10; // polls (≈5 min)
const COOLDOWN_MS = 45 * 60 * 1000; // same problem, same level: stay quiet this long
const REAL_FS = new Set(['ext4', 'ext3', 'btrfs', 'xfs', 'f2fs', 'vfat', 'exfat', 'ntfs3', 'ntfs', 'zfs']);
const GiB = 1024 ** 3;

function fmtBytes(b) {
    if (b >= GiB)
        return `${(b / GiB).toFixed(b >= 10 * GiB ? 0 : 1)} GB`;
    return `${Math.round(b / 1024 ** 2)} MB`;
}

function mountLabel(path) {
    if (path === '/')
        return _('o disco do sistema');
    if (path === GLib.get_home_dir())
        return _('a pasta pessoal');
    return path;
}

export class SentinelService {
    constructor(island, settings) {
        this._island = island;
        this._settings = settings;
        this._cancellable = new Gio.Cancellable();
        this._last = new Map(); // key -> {level, time}
        this._strikes = new Map(); // key -> consecutive bad polls
        this._cpuPrev = null;
        this._polls = 0;
        this._baselineUnits = null;
        this._notifSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.notifications'});

        this._pollId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, POLL_S, () => {
            this._poll().catch(e => this._warn(e));
            return GLib.SOURCE_CONTINUE;
        });
        // first look shortly after login, once the session has settled
        this._firstId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 20, () => {
            this._firstId = 0;
            this._poll().catch(e => this._warn(e));
            return GLib.SOURCE_REMOVE;
        });
    }

    get _enabled() {
        return this._settings.get_boolean('enable-sentinel');
    }

    _warn(e) {
        if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
            console.warn(`[ilha] sentinela: ${e.message}`);
    }

    // ------------------------------------------------------------ probes ---

    async _memory() {
        const text = await readText('/proc/meminfo', this._cancellable);
        const kb = key => Number(new RegExp(`^${key}:\\s+(\\d+)`, 'm').exec(text)?.[1] ?? 0) * 1024;
        const total = kb('MemTotal'), avail = kb('MemAvailable');
        const swapTotal = kb('SwapTotal'), swapFree = kb('SwapFree');
        return {
            total, avail, used: total - avail,
            pct: total ? (total - avail) / total : 0,
            swapPct: swapTotal ? (swapTotal - swapFree) / swapTotal : 0,
        };
    }

    async _cpu() {
        const line = (await readText('/proc/stat', this._cancellable)).split('\n')[0];
        const v = line.trim().split(/\s+/).slice(1).map(Number);
        const idle = v[3] + (v[4] ?? 0);
        const total = v.reduce((a, b) => a + b, 0);
        const prev = this._cpuPrev;
        this._cpuPrev = {idle, total};
        if (!prev || total === prev.total)
            return null;
        return 1 - (idle - prev.idle) / (total - prev.total);
    }

    async _disks() {
        const text = await readText('/proc/mounts', this._cancellable);
        const seen = new Set();
        const out = [];
        for (const line of text.split('\n')) {
            const [dev, path, fs] = line.split(' ');
            if (!REAL_FS.has(fs) || seen.has(dev) || path.startsWith('/snap') || path.startsWith('/var/lib'))
                continue;
            seen.add(dev);
            const mount = path.replace(/\\040/g, ' ');
            try {
                // eslint-disable-next-line no-await-in-loop
                const info = await Gio.File.new_for_path(mount).query_filesystem_info_async(
                    'filesystem::size,filesystem::free', GLib.PRIORITY_LOW, this._cancellable);
                const size = info.get_attribute_uint64('filesystem::size');
                const free = info.get_attribute_uint64('filesystem::free');
                if (size > 0)
                    out.push({mount, size, free, pct: free / size});
            } catch (e) {
                this._warn(e);
            }
        }
        return out;
    }

    async _temperatures() {
        const out = {cpu: null, nvme: null};
        const base = '/sys/class/hwmon';
        let entries = [];
        try {
            const dir = Gio.File.new_for_path(base);
            const en = dir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
            for (let info; (info = en.next_file(null));)
                entries.push(info.get_name());
        } catch {
            return out;
        }
        for (const hw of entries) {
            let name;
            try {
                // eslint-disable-next-line no-await-in-loop
                name = (await readText(`${base}/${hw}/name`, this._cancellable)).trim();
            } catch {
                continue;
            }
            const kind = ['coretemp', 'k10temp', 'zenpower', 'cpu_thermal'].includes(name) ? 'cpu'
                : name === 'nvme' ? 'nvme' : null;
            if (!kind)
                continue;
            let max = null;
            for (let i = 1; i <= 32; i++) {
                const f = `${base}/${hw}/temp${i}_input`;
                if (!GLib.file_test(f, GLib.FileTest.EXISTS))
                    continue;
                try {
                    // eslint-disable-next-line no-await-in-loop
                    const c = Number(await readText(f, this._cancellable)) / 1000;
                    if (Number.isFinite(c))
                        max = Math.max(max ?? c, c);
                } catch {}
            }
            if (max !== null)
                out[kind] = Math.max(out[kind] ?? max, max);
        }
        return out;
    }

    /** Busiest processes by CPU over ~1 s, or by memory. Own processes only can be closed. */
    async _topProcesses(by = 'mem', n = 1) {
        const pids = [];
        for (const name of (await this._listProc()))
            pids.push(Number(name));
        const uid = new Gio.Credentials().get_unix_user();
        const sample = async () => {
            const m = new Map();
            await Promise.all(pids.map(async pid => {
                try {
                    if (by === 'mem') {
                        const st = await readText(`/proc/${pid}/status`, this._cancellable);
                        const rss = Number(/^VmRSS:\s+(\d+)/m.exec(st)?.[1] ?? 0) * 1024;
                        const name = /^Name:\s+(.*)$/m.exec(st)?.[1] ?? '?';
                        const owner = Number(/^Uid:\s+(\d+)/m.exec(st)?.[1] ?? -1);
                        m.set(pid, {pid, name, value: rss, own: owner === uid});
                    } else {
                        const st = await readText(`/proc/${pid}/stat`, this._cancellable);
                        const close = st.lastIndexOf(')');
                        const name = st.slice(st.indexOf('(') + 1, close);
                        const f = st.slice(close + 2).split(' ');
                        m.set(pid, {pid, name, value: Number(f[11]) + Number(f[12])});
                    }
                } catch {}
            }));
            return m;
        };
        let list;
        if (by === 'mem') {
            list = [...(await sample()).values()];
        } else {
            const a = await sample();
            await new Promise(r => GLib.timeout_add(GLib.PRIORITY_LOW, 1000, () => r() ?? GLib.SOURCE_REMOVE));
            const b = await sample();
            const ticks = 100; // USER_HZ
            list = [...b.values()].map(p => ({...p, value: (p.value - (a.get(p.pid)?.value ?? p.value)) / ticks}));
            await Promise.all(list.map(async p => {
                try {
                    const st = await readText(`/proc/${p.pid}/status`, this._cancellable);
                    p.own = Number(/^Uid:\s+(\d+)/m.exec(st)?.[1] ?? -1) === uid;
                } catch {}
            }));
        }
        const top = list.sort((x, y) => y.value - x.value).slice(0, n);
        await Promise.all(top.map(async p => {
            p.name = await this._prettyName(p.pid, p.name);
        }));
        return top;
    }

    /** /proc names stop at 15 chars ("whatsapp-deskto"): use the executable instead. */
    async _prettyName(pid, fallback) {
        const candidates = [];
        try {
            candidates.push(GLib.file_read_link(`/proc/${pid}/exe`)); // Electron helpers: the real binary
        } catch {}
        try {
            candidates.push((await readText(`/proc/${pid}/cmdline`, this._cancellable)).split('\0')[0]);
        } catch {}
        for (const c of candidates) {
            const base = (c ?? '').replace(/ \(deleted\)$/, '').split('/').pop();
            if (base && base.length > fallback.length && base.startsWith(fallback.slice(0, 6)))
                return base;
        }
        return fallback;
    }

    async _listProc() {
        const out = [];
        const en = await Gio.File.new_for_path('/proc').enumerate_children_async('standard::name',
            Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_LOW, this._cancellable);
        for (;;) {
            // eslint-disable-next-line no-await-in-loop
            const infos = await en.next_files_async(256, GLib.PRIORITY_LOW, this._cancellable);
            if (!infos.length)
                break;
            for (const i of infos) {
                if (/^\d+$/.test(i.get_name()))
                    out.push(i.get_name());
            }
        }
        return out;
    }

    async _failedUnits() {
        const units = [];
        for (const scope of [[], ['--user']]) {
            try {
                // eslint-disable-next-line no-await-in-loop
                const out = await spawnCapture(['systemctl', ...scope, '--failed', '--no-legend', '--plain'],
                    {timeoutSec: 10, cancellable: this._cancellable});
                for (const line of out.split('\n')) {
                    const unit = line.trim().split(/\s+/)[0];
                    if (unit)
                        units.push({unit, user: scope.length > 0});
                }
            } catch {}
        }
        return units;
    }

    // ---------------------------------------------------------- the loop ---

    _strike(key, bad) {
        const n = bad ? (this._strikes.get(key) ?? 0) + 1 : 0;
        this._strikes.set(key, n);
        return n;
    }

    async _poll() {
        if (!this._enabled || this._busy)
            return;
        this._busy = true;
        try {
            this._polls++;
            const [mem, cpu, disks, temps] = await Promise.all([
                this._memory(), this._cpu(), this._disks(), this._temperatures()]);

            // memory: two bad polls in a row (a build spike is not a problem)
            const memLevel = mem.pct >= 0.95 ? 2 : mem.pct >= 0.9 ? 1 : 0;
            if (this._strike('mem', memLevel > 0) >= 2)
                await this._alertMemory(mem, memLevel);
            else if (!memLevel)
                this._clear('mem');

            for (const d of disks) {
                const level = d.free < 2 * GiB || d.pct < 0.03 ? 2
                    : d.pct < 0.1 && d.free < 15 * GiB ? 1 : 0;
                const key = `disk:${d.mount}`;
                if (level)
                    this._alertDisk(d, level, key);
                else
                    this._clear(key);
            }

            const hot = temps.cpu !== null && temps.cpu >= 92;
            if (this._strike('temp', hot) >= 2)
                this._say('temp', 1, {
                    icon: 'dialog-warning-symbolic',
                    title: fmt(_('Processador a {temp}°C'), {temp: Math.round(temps.cpu)}),
                    subtitle: _('Está fervendo! Veja se a ventilação está livre ou feche o que estiver pesado.'),
                    actions: [{label: _('Ver processos'), style: 'primary', onClick: () => this._openMonitor()}],
                });
            if (temps.nvme !== null && temps.nvme >= 75)
                this._say('nvme', 1, {
                    icon: 'drive-harddisk-solidstate-symbolic',
                    title: fmt(_('SSD a {temp}°C'), {temp: Math.round(temps.nvme)}),
                    subtitle: _('O SSD está quente; ele reduz a velocidade para se proteger.'),
                });

            const busy = cpu !== null && cpu >= 0.85;
            if (this._strike('cpu', busy) >= 4) // ~2 minutes pinned
                await this._alertCpu(cpu);
            else if (!busy)
                this._clear('cpu');

            if (this._polls % UNITS_EVERY === 1)
                await this._checkUnits();
        } finally {
            this._busy = false;
        }
    }

    async _alertMemory(mem, level) {
        const [top] = await this._topProcesses('mem');
        const actions = [{label: _('Ver processos'), style: 'primary', onClick: () => this._openMonitor()}];
        if (top?.own)
            actions.push({label: fmt(_('Fechar {app}'), {app: top.name}), style: 'danger', onClick: () => this._terminate(top)});
        this._say('mem', level, {
            icon: 'computer-chip-symbolic',
            title: fmt(_('Memória em {pct}%'), {pct: Math.round(mem.pct * 100)}),
            subtitle: (top ? `${fmt(_('{app} está usando {size}.'), {app: top.name, size: fmtBytes(top.value)})} ` : '') +
                fmt(_('Restam {size}{swap}.'), {
                    size: fmtBytes(mem.avail),
                    swap: mem.swapPct > 0.5 ? fmt(_(', swap {pct}%'), {pct: Math.round(mem.swapPct * 100)}) : '',
                }),
            actions,
        });
    }

    _alertDisk(d, level, key) {
        this._say(key, level, {
            icon: 'drive-harddisk-symbolic',
            title: fmt(level === 2 ? _('Disco quase cheio: {disk}') : _('Pouco espaço em {disk}'), {disk: mountLabel(d.mount)}),
            subtitle: `${fmt(_('Só {size} livres ({pct}%).'), {size: fmtBytes(d.free), pct: Math.round(d.pct * 100)})} ` +
                (d.mount === '/' ? _('Lixeira, cache e Downloads costumam ajudar.') : ''),
            actions: [
                {label: _('Ver o que ocupa'), style: 'primary', onClick: () => launchDesktop('org.gnome.baobab.desktop', ['baobab'])},
                {label: _('Esvaziar lixeira'), onClick: () => this._emptyTrash()},
            ],
        });
    }

    async _alertCpu(cpu) {
        const [top] = await this._topProcesses('cpu');
        if (!top || top.value < 0.5) {
            this._say('cpu', 1, {
                icon: 'speedometer-symbolic',
                title: fmt(_('Processador em {pct}% há 2 minutos'), {pct: Math.round(cpu * 100)}),
                subtitle: _('Vários processos dividindo o trabalho.'),
                actions: [{label: _('Ver processos'), style: 'primary', onClick: () => this._openMonitor()}],
            });
            return;
        }
        const actions = [{label: _('Ver processos'), style: 'primary', onClick: () => this._openMonitor()}];
        if (top.own)
            actions.push({label: fmt(_('Fechar {app}'), {app: top.name}), style: 'danger', onClick: () => this._terminate(top)});
        this._say(`cpu`, 1, {
            icon: 'speedometer-symbolic',
            title: fmt(_('{app} está puxando o processador'), {app: top.name}),
            subtitle: fmt(_('Usando {pct}% de um núcleo há uns 2 minutos (total {total}%).'), {pct: Math.min(100, Math.round(top.value * 100)), total: Math.round(cpu * 100)}),
            actions,
        });
    }

    async _checkUnits() {
        const units = await this._failedUnits();
        const names = new Set(units.map(u => u.unit));
        if (this._baselineUnits === null) {
            this._baselineUnits = names; // already failed before the island: shown in the check-up only
            return;
        }
        for (const u of units) {
            if (this._baselineUnits.has(u.unit))
                continue;
            this._baselineUnits.add(u.unit);
            this._say(`unit:${u.unit}`, 1, {
                icon: 'dialog-warning-symbolic',
                title: fmt(_('Serviço falhou: {unit}'), {unit: u.unit}),
                subtitle: u.user ? _('Um serviço da sua sessão parou com erro.') : _('Um serviço do sistema parou com erro.'),
                actions: [{label: _('Ver log'), style: 'primary', onClick: () => this._openLog(u)}],
            });
        }
        for (const old of [...this._baselineUnits]) {
            if (!names.has(old))
                this._baselineUnits.delete(old);
        }
    }

    // ------------------------------------------------------------ speech ---

    _clear(key) {
        this._last.delete(key);
    }

    /** Raise a notice unless the same thing was said recently at this level. */
    _say(key, level, toast) {
        const now = Date.now();
        const last = this._last.get(key);
        if (last && last.level >= level && now - last.time < COOLDOWN_MS)
            return;
        // Do not Disturb silences warnings; critical ones still get through
        if (level < 2 && !this._notifSettings.get_boolean('show-banners'))
            return;
        this._last.set(key, {level, time: now});
        this._island.toast({
            id: `sentinel-${key}`,
            kind: 'banner',
            mood: 'alert',
            accent: level >= 2 ? '#ff453a' : '#ff9f0a',
            duration: 12000,
            sticky: level >= 2,
            closable: true,
            tab: 'home',
            ...toast,
        });
    }

    // ----------------------------------------------------------- actions ---

    _openMonitor() {
        const apps = ['net.nokyan.Resources.desktop', 'io.missioncenter.MissionCenter.desktop', 'org.gnome.SystemMonitor.desktop'];
        const sys = Shell.AppSystem.get_default();
        const id = apps.find(a => sys.lookup_app(a)) ?? apps[2];
        launchDesktop(id, ['gnome-system-monitor']);
    }

    _terminate(p) {
        try {
            const proc = Gio.Subprocess.new(['kill', '-TERM', String(p.pid)], Gio.SubprocessFlags.NONE);
            proc.wait_async(null, null);
        } catch (e) {
            this._warn(e);
        }
    }

    _emptyTrash() {
        Gio.Subprocess.new(['gio', 'trash', '--empty'], Gio.SubprocessFlags.NONE).wait_async(null, (p, res) => {
            try {
                p.wait_finish(res);
                this._island.toast({kind: 'banner', mood: 'happy', icon: 'user-trash-symbolic', title: _('Lixeira esvaziada'), duration: 3000});
            } catch {}
        });
    }

    _openLog(u) {
        const cmd = `journalctl ${u.user ? '--user ' : ''}-u ${GLib.shell_quote(u.unit)} -n 80 --no-pager; echo; read -p ${GLib.shell_quote(_('Enter para fechar'))}`;
        launchDesktop('org.gnome.Ptyxis.desktop', ['ptyxis', '--', 'bash', '-c', cmd]);
    }

    // ---------------------------------------------------------- check-up ---

    /** Grumete's report on demand: everything at a glance, worst first. */
    async checkup() {
        const [mem, disks, temps, units] = await Promise.all([
            this._memory(), this._disks(), this._temperatures(), this._failedUnits()]);
        const cpu = await this._cpu() ?? 0;
        const issues = [];
        const fine = [];
        const memTxt = fmt(_('RAM {pct}% ({used} de {total})'), {pct: Math.round(mem.pct * 100), used: fmtBytes(mem.used), total: fmtBytes(mem.total)});
        (mem.pct >= 0.9 ? issues : fine).push(memTxt);
        for (const d of disks) {
            if (d.mount === '/boot/efi')
                continue;
            const txt = fmt(_('{disk} {size} livres'), {disk: d.mount === '/' ? _('Disco') : d.mount, size: fmtBytes(d.free)});
            (d.pct < 0.1 ? issues : fine).push(txt);
        }
        if (temps.cpu !== null)
            (temps.cpu >= 90 ? issues : fine).push(`CPU ${Math.round(temps.cpu)}°C`);
        if (units.length)
            issues.push(fmt(ngettext('{n} serviço com falha ({units})', '{n} serviços com falha ({units})', units.length), {n: units.length, units: units.map(u => u.unit).slice(0, 2).join(', ')}));
        const ok = issues.length === 0;
        this._island.toast({
            id: 'sentinel-checkup',
            kind: 'banner',
            mood: ok ? 'happy' : 'alert',
            icon: ok ? 'emblem-ok-symbolic' : 'dialog-warning-symbolic',
            accent: ok ? '#30d158' : '#ff9f0a',
            title: ok ? _('Tudo em ordem por aqui!') : fmt(ngettext('Achei {n} coisa para olhar', 'Achei {n} coisas para olhar', issues.length), {n: issues.length}),
            subtitle: [...issues, ...fine].join(' · '),
            detail: cpu > 0.6 ? fmt(_('Processador em {pct}% agora.'), {pct: Math.round(cpu * 100)}) : undefined,
            duration: 9000,
            closable: true,
            actions: ok ? []
                : issues.length === 1 && units.length
                    ? [{label: _('Ver log'), style: 'primary', onClick: () => this._openLog(units[0])}]
                    : [{label: _('Ver processos'), style: 'primary', onClick: () => this._openMonitor()}],
            tab: 'home',
        });
    }

    destroy() {
        this._cancellable.cancel();
        if (this._pollId)
            GLib.source_remove(this._pollId);
        if (this._firstId)
            GLib.source_remove(this._firstId);
    }
}
