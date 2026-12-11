// SPDX-License-Identifier: GPL-3.0-or-later
// The resting pill: the clock and, when the island takes over the panel's
// corner, the system status (network, Bluetooth, sound, battery).

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GnomeDesktop from 'gi://GnomeDesktop?version=4.0';
import St from 'gi://St';

import {normalizeDisplayName} from '../lib/profile.js';
import {label, makeIcon} from '../lib/utils.js';

/** Clock text shared by the idle pill and the live activities. */
export function clockText(settings, iface, {date = false} = {}) {
    const now = GLib.DateTime.new_now_local();
    const h12 = iface.get_string('clock-format') === '12h';
    const secs = settings.get_boolean('show-seconds');
    let text = now.format(h12 ? (secs ? '%l:%M:%S' : '%l:%M') : (secs ? '%H:%M:%S' : '%H:%M')).trim();
    if (date)
        text = `${now.format('%a %e').replace(/\s+/g, ' ')}  ${text}`;
    return text;
}

/**
 * Network, Bluetooth, sound and battery. The island hides the panel's own
 * system icons, so these stay on screen in every compact view (setting
 * idle-status-icons).
 */
export class StatusIcons {
    constructor(island, view) {
        this._island = island;
        this._view = view;
        this.actor = new St.BoxLayout({style_class: 'dil-idle-status', y_align: Clutter.ActorAlign.CENTER});
        this._net = makeIcon('network-wireless-signal-excellent-symbolic', 14, 'dil-idle-icon');
        this._bt = makeIcon('bluetooth-active-symbolic', 13, 'dil-idle-icon');
        this._vol = makeIcon('audio-volume-high-symbolic', 14, 'dil-idle-icon');
        this._bat = makeIcon('battery-full-symbolic', 14, 'dil-idle-icon');
        this._batPct = label('', 'dil-idle-battery', {ellipsize: false});
        this._batPct.y_align = Clutter.ActorAlign.CENTER;
        for (const a of [this._net, this._bt, this._vol, this._bat, this._batPct])
            this.actor.add_child(a);
        island.settings.connectObject('changed::idle-status-icons', () => this.sync(), this);
    }

    bindServices() {
        const s = this._island.services;
        for (const svc of [s.network, s.audio, s.power, s.bluetooth])
            svc?.connectObject('changed', () => this.sync(), this);
        this.sync();
    }

    sync() {
        const show = this._island.settings.get_boolean('idle-status-icons');
        this.actor.visible = show;
        if (!show)
            return;
        const s = this._island.services;
        const net = s.network;
        this._net.visible = Boolean(net?.ready);
        if (net?.ready)
            this._net.gicon = makeIcon(net.icon).gicon;
        this._bt.visible = Boolean(s.bluetooth?.connectedCount);
        this._vol.visible = Boolean(s.audio);
        if (s.audio)
            this._vol.gicon = makeIcon(s.audio.icon).gicon;
        const p = s.power;
        this._bat.visible = this._batPct.visible = Boolean(p?.present);
        if (p?.present) {
            this._bat.gicon = makeIcon(p.icon).gicon;
            this._batPct.text = `${p.percent}%`;
            if (p.percent <= 20 && !p.charging)
                this._batPct.add_style_class_name('dil-low');
            else
                this._batPct.remove_style_class_name('dil-low');
        }
        if (this._island._view === this._view)
            this._island.relayout();
    }

    /** True when stage (x, y) falls on the icons: a press there opens the controls. */
    contains(x, y) {
        if (!this.actor.visible)
            return false;
        const [ax, ay] = this.actor.get_transformed_position();
        const [aw, ah] = this.actor.get_transformed_size();
        const pad = 6;
        return x >= ax - pad && x < ax + aw + pad && y >= ay - pad && y < ay + ah + pad;
    }

    destroy() {
        const s = this._island.services;
        for (const svc of [s.network, s.audio, s.power, s.bluetooth])
            svc?.disconnectObject(this);
        this._island.settings.disconnectObject(this);
    }
}

export class IdleView {
    constructor(island) {
        this._island = island;
        this.actor = new St.BoxLayout({style_class: 'dil-idle', y_align: Clutter.ActorAlign.CENTER});
        this._leftDot = new St.Widget({style_class: 'dil-dot dil-dot-unread', y_align: Clutter.ActorAlign.CENTER});
        this._clock = label('', 'dil-idle-clock', {ellipsize: false});
        this._clock.y_align = Clutter.ActorAlign.CENTER;
        this._status = new StatusIcons(island, this);
        this._rightDot = new St.Widget({style_class: 'dil-dot dil-dot-ai', y_align: Clutter.ActorAlign.CENTER});
        this._signature = label('', 'dil-signature', {ellipsize: false, xExpand: true});
        this._signature.x_align = Clutter.ActorAlign.CENTER;
        this.actor.add_child(this._leftDot);
        this.actor.add_child(this._clock);
        this.actor.add_child(this._signature);
        this.actor.add_child(this._status.actor);
        this.actor.add_child(this._rightDot);

        this._interface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._wallclock = new GnomeDesktop.WallClock({time_only: true});
        this._wallclock.connectObject('notify::clock', () => this.sync(), this);
        this._interface.connectObject('changed::clock-format', () => this.sync(), this);
        island.settings.connectObject(
            'changed::show-seconds', () => this._syncSeconds(),
            'changed::idle-content', () => this.sync(),
            'changed::display-name', () => this._syncName(), this);
        this._syncSeconds();
        this._syncName();
    }

    /** The user's name in the middle of the pill; hidden while empty. */
    _syncName() {
        const name = normalizeDisplayName(this._island.settings.get_string('display-name'));
        this._signature.text = name;
        this._signature.visible = name !== '';
        this._island.relayout?.();
    }

    /** Services are created after the island: the extension calls this once they exist. */
    bindServices() {
        this._status.bindServices();
        this.sync();
    }

    /** WallClock ticks per minute; a seconds clock needs its own beat while visible. */
    _syncSeconds() {
        if (this._secondsId)
            GLib.source_remove(this._secondsId);
        this._secondsId = 0;
        if (this._island.settings.get_boolean('show-seconds') && this._visible) {
            this._secondsId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
                this._syncClock();
                return GLib.SOURCE_CONTINUE;
            });
        }
        this.sync();
    }

    _syncClock() {
        const mode = this._island.settings.get_string('idle-content');
        const text = clockText(this._island.settings, this._interface, {date: mode === 'clock-date'});
        if (this._clock.text !== text)
            this._clock.text = text;
    }

    sync() {
        const mode = this._island.settings.get_string('idle-content');
        this._syncClock();
        this._clock.visible = mode !== 'empty';
        this.actor.style_class = mode === 'empty' ? 'dil-idle dil-idle-empty' : 'dil-idle';

        const unread = this._island.services.notifications?.unread ?? 0;
        this._leftDot.visible = unread > 0;
        const ai = this._island.services.ai;
        this._rightDot.visible = Boolean(ai?.waitingCount);
        this._status.sync();
        if (this._island._view === this)
            this._island.relayout();
    }

    /** Which tab a press at stage (x, y) should open: the status icons go to the controls. */
    tabAt(x, y) {
        return this._status.contains(x, y) ? 'controls' : null;
    }

    onShow() {
        this._visible = true;
        this._syncSeconds();
    }

    onHide() {
        this._visible = false;
        this._syncSeconds();
    }

    destroy() {
        if (this._secondsId)
            GLib.source_remove(this._secondsId);
        this._secondsId = 0;
        this._wallclock.disconnectObject(this);
        this._interface.disconnectObject(this);
        this._island.settings.disconnectObject(this);
        this._status.destroy();
        this._wallclock = null;
        this.actor.destroy();
    }
}
