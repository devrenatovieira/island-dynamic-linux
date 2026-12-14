// SPDX-License-Identifier: GPL-3.0-or-later
// Battery (UPower) and power profiles (power-profiles-daemon).

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import {_, fmt} from '../lib/i18n.js';
import '../lib/utils.js'; // promisified D-Bus helpers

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
    constructor(island, settings) {
        super();
        this._island = island;
        this._settings = settings;
        this._cancellable = new Gio.Cancellable();
        this._battery = null;
        this._profiles = null;
        this._lastState = null;
        this._warned = new Set();
        this._init();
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
        if (state === FULL && prev === CHARGING) {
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
        this._cancellable.cancel();
        this._battery?.disconnectObject(this);
        this._profiles?.disconnectObject(this);
        this._battery = this._profiles = null;
    }
}
