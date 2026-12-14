// SPDX-License-Identifier: GPL-3.0-or-later
// System stats, brightness, desktop toggles and session actions.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import {diskLabel, parseMounts} from '../lib/storage.js';
import {launchDesktop, readTextSync, spawnDetached} from '../lib/utils.js';

const VIRTUAL_IF = /^(lo|docker|veth|br-|virbr|vnet|tun|tap|wg)/;

// GNOME < 48 has no Main.brightnessManager: talk to gsd-power like the stock slider did.
const SCREEN_IFACE = 'org.gnome.SettingsDaemon.Power.Screen';

export class SystemService extends EventEmitter {
    constructor(island) {
        super();
        this._island = island;
        this._lastCpu = null;
        this._lastNet = null;
        this._sampleId = 0;
        this._users = 0;
        this.stats = {cpu: 0, mem: 0, down: 0, up: 0, memUsedGb: 0, memTotalGb: 0};

        this._iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._notif = new Gio.Settings({schema_id: 'org.gnome.desktop.notifications'});
        try {
            this._color = new Gio.Settings({schema_id: 'org.gnome.settings-daemon.plugins.color'});
        } catch {
            this._color = null;
        }
        this._iface.connectObject('changed::color-scheme', () => this.emit('toggles-changed'), this);
        this._notif.connectObject('changed::show-banners', () => this.emit('toggles-changed'), this);
        this._color?.connectObject('changed::night-light-enabled', () => this.emit('toggles-changed'), this);

        this._screen = null;
        this._screenCancel = null;
        const scale = Main.brightnessManager?.globalScale;
        if (scale)
            scale.connectObject('notify::value', () => this.emit('brightness-changed'), this);
        else
            this._initScreenProxy();
    }

    _initScreenProxy() {
        this._screenCancel = new Gio.Cancellable();
        Gio.DBusProxy.new_for_bus(Gio.BusType.SESSION, Gio.DBusProxyFlags.DO_NOT_AUTO_START, null,
            'org.gnome.SettingsDaemon.Power', '/org/gnome/SettingsDaemon/Power', SCREEN_IFACE,
            this._screenCancel, (o, res) => {
                try {
                    this._screen = Gio.DBusProxy.new_for_bus_finish(res);
                } catch (e) {
                    if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        console.warn(`[ilha] brightness: ${e.message}`);
                    return;
                }
                this._screen.connectObject('g-properties-changed', () => this.emit('brightness-changed'), this);
                this.emit('brightness-changed');
            });
    }

    _screenBrightness() {
        const v = this._screen?.get_cached_property('Brightness')?.unpack();
        return Number.isInteger(v) && v >= 0 ? v : null;
    }

    // ------------------------------------------------------------- stats ---

    /** Sample stats every 1.5 s while at least one consumer wants them. */
    acquireStats() {
        this._users++;
        if (!this._sampleId) {
            this._sample();
            this._sampleId = GLib.timeout_add(GLib.PRIORITY_LOW, 1500, () => {
                this._sample();
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    releaseStats() {
        this._users = Math.max(0, this._users - 1);
        if (!this._users && this._sampleId) {
            GLib.source_remove(this._sampleId);
            this._sampleId = 0;
        }
    }

    _sample() {
        const cpuLine = readTextSync('/proc/stat').split('\n')[0].trim().split(/\s+/).slice(1, 9).map(Number);
        const idle = cpuLine[3] + cpuLine[4];
        const total = cpuLine.reduce((a, b) => a + b, 0);
        if (this._lastCpu && total > this._lastCpu.total)
            this.stats.cpu = Math.round(100 * (1 - (idle - this._lastCpu.idle) / (total - this._lastCpu.total)));
        this._lastCpu = {idle, total};

        const mem = readTextSync('/proc/meminfo');
        const kb = n => Number(new RegExp(`^${n}:\\s+(\\d+)`, 'm').exec(mem)?.[1] ?? 0);
        const memTotal = kb('MemTotal');
        const memAvail = kb('MemAvailable');
        this.stats.mem = memTotal ? Math.round(100 * (1 - memAvail / memTotal)) : 0;
        this.stats.memTotalGb = memTotal / 1048576;
        this.stats.memUsedGb = (memTotal - memAvail) / 1048576;

        let rx = 0, tx = 0;
        for (const line of readTextSync('/proc/net/dev').split('\n').slice(2)) {
            const [name, counters] = line.split(':');
            if (!counters || VIRTUAL_IF.test(name.trim()))
                continue;
            const v = counters.trim().split(/\s+/).map(Number);
            rx += v[0];
            tx += v[8];
        }
        const now = GLib.get_monotonic_time();
        if (this._lastNet) {
            const dt = (now - this._lastNet.t) / 1e6;
            this.stats.down = Math.max(0, (rx - this._lastNet.rx) / dt);
            this.stats.up = Math.max(0, (tx - this._lastNet.tx) / dt);
        }
        this._lastNet = {rx, tx, t: now};
        this.emit('stats');
    }

    // ---------------------------------------------------------- storage ---

    /**
     * The device's disks, the system disk ('/') first.
     * @returns {Promise<Array<{mount: string, label: string, fs: string, size: number, free: number, used: number, pct: number}>>}
     */
    async disks() {
        const out = [];
        for (const {mount, fs} of parseMounts(readTextSync('/proc/mounts'))) {
            try {
                // eslint-disable-next-line no-await-in-loop
                const info = await Gio.File.new_for_path(mount).query_filesystem_info_async(
                    'filesystem::size,filesystem::free', GLib.PRIORITY_LOW, null);
                const size = info.get_attribute_uint64('filesystem::size');
                const free = info.get_attribute_uint64('filesystem::free');
                if (size > 0)
                    out.push({mount, label: diskLabel(mount), fs, size, free, used: size - free, pct: (size - free) / size});
            } catch {
                // unreadable mounts (permissions, gone) are simply left out
            }
        }
        return out.sort((a, b) => (b.mount === '/') - (a.mount === '/'));
    }

    // ------------------------------------------------------- brightness ---

    get hasBrightness() {
        return Boolean(Main.brightnessManager?.globalScale) || this._screenBrightness() !== null;
    }

    get brightness() {
        const scale = Main.brightnessManager?.globalScale;
        if (scale)
            return scale.value;
        return (this._screenBrightness() ?? 0) / 100;
    }

    setBrightness(v) {
        const clamped = Math.max(0.01, Math.min(1, v));
        const scale = Main.brightnessManager?.globalScale;
        if (scale) {
            scale.value = clamped;
            return;
        }
        if (this._screenBrightness() === null)
            return;
        const percent = Math.round(clamped * 100);
        this._screen.call('org.freedesktop.DBus.Properties.Set',
            new GLib.Variant('(ssv)', [SCREEN_IFACE, 'Brightness', new GLib.Variant('i', percent)]),
            Gio.DBusCallFlags.NONE, -1, null, null);
    }

    // ---------------------------------------------------------- toggles ---

    get dark() {
        return this._iface.get_string('color-scheme') === 'prefer-dark';
    }

    set dark(v) {
        this._iface.set_string('color-scheme', v ? 'prefer-dark' : 'default');
    }

    get dnd() {
        return !this._notif.get_boolean('show-banners');
    }

    set dnd(v) {
        this._notif.set_boolean('show-banners', !v);
    }

    get hasNightLight() {
        return Boolean(this._color);
    }

    get nightLight() {
        return this._color?.get_boolean('night-light-enabled') ?? false;
    }

    set nightLight(v) {
        this._color?.set_boolean('night-light-enabled', v);
    }

    // ---------------------------------------------------------- session ---

    openSettings(panel = null) {
        this._island.collapse();
        if (panel)
            spawnDetached(['gnome-control-center', panel]);
        else
            launchDesktop('org.gnome.Settings.desktop', ['gnome-control-center']);
    }

    lock() {
        this._island.collapse();
        Main.screenShield?.lock(true);
    }

    suspend() {
        this._island.collapse();
        Gio.DBus.system.call('org.freedesktop.login1', '/org/freedesktop/login1', 'org.freedesktop.login1.Manager',
            'Suspend', new GLib.Variant('(b)', [true]), null, Gio.DBusCallFlags.NONE, -1, null, null);
    }

    /** GNOME's own dialog asks for confirmation (with a countdown) before restarting. */
    reboot() {
        this._island.collapse();
        spawnDetached(['gnome-session-quit', '--reboot']);
    }

    /** GNOME's own dialog asks for confirmation (with a countdown) before logging out. */
    logOut() {
        this._island.collapse();
        spawnDetached(['gnome-session-quit', '--logout']);
    }

    powerOff() {
        this._island.collapse();
        spawnDetached(['gnome-session-quit', '--power-off']);
    }

    screenshot() {
        this._island.collapse();
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            Main.screenshotUI?.open().catch?.(() => {});
            return GLib.SOURCE_REMOVE;
        });
    }

    destroy() {
        if (this._sampleId)
            GLib.source_remove(this._sampleId);
        this._iface.disconnectObject(this);
        this._notif.disconnectObject(this);
        this._color?.disconnectObject(this);
        Main.brightnessManager?.globalScale?.disconnectObject(this);
        this._screenCancel?.cancel();
        this._screen?.disconnectObject(this);
        this._screen = null;
    }
}
