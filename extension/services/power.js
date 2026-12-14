// SPDX-License-Identifier: GPL-3.0-or-later
// Battery (UPower), power profiles (power-profiles-daemon) and battery
// protection: stop charging at a limit and let the laptop run on the charger
// while the battery rests (a root helper behind polkit writes the limits).

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import {batteryMode, cleanLimits, HELPER, isProtecting, needsApply, readControl} from '../lib/battery.js';
import {_, fmt} from '../lib/i18n.js';
import {readTextSync} from '../lib/utils.js'; // also: promisified D-Bus helpers

const GREEN = '#30d158';
const RED = '#ff453a';
const AMBER = '#ff9f0a';

// UPower device states
const CHARGING = 1, DISCHARGING = 2, FULL = 4, PENDING_CHARGE = 5;
const PLUGGED = [CHARGING, FULL, PENDING_CHARGE];

const PROFILES = ['power-saver', 'balanced', 'performance'];
export const PROFILE_LABEL = {'power-saver': _('Economia'), 'balanced': _('Equilibrado'), 'performance': _('Desempenho')};
export const PROFILE_ICON = {
    'power-saver': 'power-profile-power-saver-symbolic',
    'balanced': 'power-profile-balanced-symbolic',
    'performance': 'power-profile-performance-symbolic',
};

export class PowerService extends EventEmitter {
    constructor(island, settings, extensionPath = '') {
        super();
        this._island = island;
        this._settings = settings;
        this._helperDir = GLib.build_filenamev([extensionPath, 'helpers', 'battery']);
        this._applying = false;
        settings.connectObject(
            'changed::battery-protect', () => this._syncProtection(),
            'changed::battery-charge-start', () => this._syncProtection(),
            'changed::battery-charge-end', () => this._syncProtection(),
            this);
        this._cancellable = new Gio.Cancellable();
        this._battery = null;
        this._profiles = null;
        this._lastState = null;
        this._warned = new Set();
        this._init();
        this._syncProtection(); // other firmwares forget the limits at boot: apply at login
    }

    // ------------------------------------------------- battery protection ---

    /** First battery that can limit its charge, or null. */
    get _controlDir() {
        for (const n of ['BAT0', 'BAT1', 'BAT2', 'BATT', 'BATC']) {
            const dir = `/sys/class/power_supply/${n}`;
            if (GLib.file_test(`${dir}/charge_control_end_threshold`, GLib.FileTest.EXISTS))
                return dir;
        }
        return null;
    }

    /** What the battery's charge-control files say now (three tiny reads). */
    get control() {
        const dir = this._controlDir;
        if (!dir)
            return readControl({start: '', end: '', types: ''});
        return readControl({
            start: readTextSync(`${dir}/charge_control_start_threshold`),
            end: readTextSync(`${dir}/charge_control_end_threshold`),
            types: readTextSync(`${dir}/charge_types`),
        });
    }

    /** The laptop can limit its charge. */
    get protectionSupported() {
        return this._controlDir !== null;
    }

    /** The root helper is installed (asked at install time, or from the island). */
    get helperInstalled() {
        return GLib.file_test(HELPER, GLib.FileTest.IS_EXECUTABLE);
    }

    get limits() {
        return cleanLimits(this._settings.get_int('battery-charge-start'), this._settings.get_int('battery-charge-end'));
    }

    get protecting() {
        return this._settings.get_boolean('battery-protect') && this.helperInstalled;
    }

    /** 'rest' (on the charger, battery resting) | 'charging' | 'battery' | 'off'. */
    get batteryMode() {
        return batteryMode({protect: this.protecting, upowerState: this.state});
    }

    /** Make the battery match the setting; the helper needs no password (polkit). */
    async _syncProtection() {
        if (this._applying || !this.helperInstalled || !this.protectionSupported)
            return;
        const want = this.limits;
        const current = this.control;
        let argv = null;
        if (this._settings.get_boolean('battery-protect')) {
            if (needsApply(current, want)) {
                // remember the firmware's own mode, to give it back when switched off
                if (current.type && current.type !== 'Custom')
                    this._settings.set_string('battery-prev-type', current.type);
                argv = [HELPER, 'apply', String(want.start), String(want.end)];
            }
        } else if (isProtecting(current, want)) {
            argv = [HELPER, 'restore', this._settings.get_string('battery-prev-type') || 'Standard'];
        }
        if (!argv)
            return;
        this._applying = true;
        try {
            await this._pkexec(argv);
        } catch (e) {
            console.warn(`[ilha] bateria: ${e.message}`);
            this._island.toast({kind: 'banner', icon: 'battery-caution-symbolic', title: _('Não deu para mudar a carga da bateria'),
                subtitle: _('O firmware recusou esses limites'), accent: AMBER, duration: 5000});
        } finally {
            this._applying = false;
            this.emit('changed');
        }
    }

    /** Run with pkexec and wait; rejects when it fails or the password is refused. */
    _pkexec(argv) {
        return new Promise((resolve, reject) => {
            let proc;
            try {
                proc = Gio.Subprocess.new(['pkexec', ...argv], Gio.SubprocessFlags.STDERR_PIPE | Gio.SubprocessFlags.STDOUT_SILENCE);
            } catch (e) {
                reject(e);
                return;
            }
            proc.communicate_utf8_async(null, this._cancellable, (p, res) => {
                try {
                    const [, , err] = p.communicate_utf8_finish(res);
                    if (p.get_successful())
                        resolve();
                    else
                        reject(new Error((err ?? '').trim() || `exit ${p.get_exit_status()}`));
                } catch (e) {
                    reject(e);
                }
            });
        });
    }

    /**
     * Turn protection on or off from the island. The first time, installs the
     * helper (the one password prompt), then protection works without asking.
     */
    async setProtection(on) {
        if (on && !this.helperInstalled) {
            try {
                await this._pkexec(['/bin/bash', GLib.build_filenamev([this._helperDir, 'setup.sh']), 'install', this._helperDir]);
            } catch (e) {
                console.warn(`[ilha] bateria: ${e.message}`);
                this._island.toast({kind: 'banner', icon: 'dialog-password-symbolic', title: _('Proteção da bateria não instalada'),
                    subtitle: _('É preciso a senha de administrador uma vez'), accent: AMBER, duration: 4000});
                return;
            }
        }
        this._settings.set_boolean('battery-protect', on);
        this._syncProtection();
        this.emit('changed');
    }

    async _init() {
        try {
            this._battery = await Gio.DBusProxy.new_for_bus(Gio.BusType.SYSTEM, Gio.DBusProxyFlags.NONE, null,
                'org.freedesktop.UPower', '/org/freedesktop/UPower/devices/DisplayDevice',
                'org.freedesktop.UPower.Device', this._cancellable);
            this._lastState = this._prop(this._battery, 'State');
            this._battery.connectObject('g-properties-changed', () => this._onBattery(), this);
            this.emit('changed');
        } catch (e) {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                console.debug(`[ilha] UPower indisponível: ${e.message}`);
        }
        try {
            this._profiles = await Gio.DBusProxy.new_for_bus(Gio.BusType.SYSTEM, Gio.DBusProxyFlags.NONE, null,
                'net.hadess.PowerProfiles', '/net/hadess/PowerProfiles', 'net.hadess.PowerProfiles', this._cancellable);
            this._profiles.connectObject('g-properties-changed', () => this.emit('changed'), this);
            this.emit('changed');
        } catch {
            this._profiles = null;
        }
    }

    _prop(proxy, name) {
        return proxy?.get_cached_property(name)?.unpack();
    }

    get present() {
        return Boolean(this._prop(this._battery, 'IsPresent'));
    }

    get percent() {
        return Math.round(this._prop(this._battery, 'Percentage') ?? 0);
    }

    get state() {
        return this._prop(this._battery, 'State') ?? 0;
    }

    get charging() {
        return PLUGGED.includes(this.state);
    }

    get icon() {
        return this._prop(this._battery, 'IconName') || 'battery-symbolic';
    }

    /** Human "time left" / "time to full", or ''. */
    get timeText() {
        const secs = this.charging ? this._prop(this._battery, 'TimeToFull') : this._prop(this._battery, 'TimeToEmpty');
        if (!secs || secs <= 0 || this.state === FULL)
            return '';
        const h = Math.floor(secs / 3600);
        const m = Math.round((secs % 3600) / 60);
        const t = h ? `${h} h ${m} min` : `${m} min`;
        return fmt(this.charging ? _('{time} até carregar') : _('{time} restantes'), {time: t});
    }

    get profile() {
        return this._prop(this._profiles, 'ActiveProfile') ?? null;
    }

    get hasProfiles() {
        return Boolean(this._profiles && this.profile);
    }

    cycleProfile() {
        if (!this.hasProfiles)
            return;
        const next = PROFILES[(PROFILES.indexOf(this.profile) + 1) % PROFILES.length];
        Gio.DBus.system.call('net.hadess.PowerProfiles', '/net/hadess/PowerProfiles',
            'org.freedesktop.DBus.Properties', 'Set',
            new GLib.Variant('(ssv)', ['net.hadess.PowerProfiles', 'ActiveProfile', new GLib.Variant('s', next)]),
            null, Gio.DBusCallFlags.NONE, -1, null, null);
    }

    _onBattery() {
        this.emit('changed');
        if (!this.present)
            return;
        const state = this.state;
        const prev = this._lastState;
        this._lastState = state;
        const pct = this.percent;
        const enabled = this._settings.get_boolean('enable-battery');

        if (pct > 25)
            this._warned.clear();

        if (!enabled || state === prev || !state || prev === null) {
            this._lowBatteryCheck(enabled);
            return;
        }
        const plugged = PLUGGED.includes(state);
        const resting = this.protecting && (state === FULL || state === PENDING_CHARGE);
        if (resting && PLUGGED.includes(prev) && prev !== FULL && prev !== PENDING_CHARGE) {
            // reached the limit: the charger powers the laptop, the battery rests
            if (this._settings.get_boolean('battery-rest-toast'))
                this._toast(_('Bateria em repouso'), fmt(_('{pct}% · usando a energia da tomada'), {pct}), GREEN, pct);
        } else if (resting && !PLUGGED.includes(prev)) {
            if (this._settings.get_boolean('battery-rest-toast'))
                this._toast(_('Na tomada · bateria em repouso'), fmt(_('Volta a carregar abaixo de {start}%'), {start: this.limits.start}), GREEN, pct);
        } else if (state === FULL && prev === CHARGING) {
            this._toast(_('Carga completa'), `${pct}%`, GREEN, pct);
        } else if (plugged !== PLUGGED.includes(prev)) {
            if (plugged)
                this._toast(_('Carregando'), this.timeText || `${pct}%`, GREEN, pct);
            else
                this._toast(_('Na bateria'), this.timeText || `${pct}%`, pct <= 20 ? RED : '#ffffff', pct);
        }
    }

    _lowBatteryCheck(enabled) {
        if (!enabled || this.charging || this.state !== DISCHARGING)
            return;
        const pct = this.percent;
        for (const limit of [5, 10, 20]) {
            if (pct <= limit && !this._warned.has(limit)) {
                for (const l of [5, 10, 20]) {
                    if (l >= limit)
                        this._warned.add(l);
                }
                this._toast(_('Bateria fraca'), this.timeText || fmt(_('{pct}% restante'), {pct}), limit <= 10 ? RED : AMBER, pct, 7000);
                break;
            }
        }
    }

    _toast(title, subtitle, accent, pct, duration = 3500) {
        this._island.toast({
            id: 'battery',
            kind: 'banner',
            icon: this.icon,
            title,
            subtitle,
            accent,
            duration,
            level: undefined,
            value: `${pct}%`,
            tab: 'home',
        });
    }

    destroy() {
        this._settings.disconnectObject(this);
        this._cancellable.cancel();
        this._battery?.disconnectObject(this);
        this._profiles?.disconnectObject(this);
        this._battery = this._profiles = null;
    }
}
