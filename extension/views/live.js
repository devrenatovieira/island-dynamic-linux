// SPDX-License-Identifier: GPL-3.0-or-later
// Compact live activity: something on the left, something on the right, and
// the "camera" gap in between, exactly like the phone.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GnomeDesktop from 'gi://GnomeDesktop?version=4.0';
import St from 'gi://St';

import {label} from '../lib/utils.js';
import {Marquee} from '../lib/widgets.js';

// an activity that asks for it (a session's name) scrolls through this width
const MARQUEE_W = 120;
import {StatusIcons, clockText} from './idle.js';

export class LiveView {
    constructor(island) {
        this._island = island;
        this._spec = null;
        this.actor = new St.BoxLayout({style_class: 'dil-live', y_align: Clutter.ActorAlign.CENTER});
        this._left = new St.Bin({style_class: 'dil-live-left', y_align: Clutter.ActorAlign.CENTER});
        this._center = new Marquee({styleClass: 'dil-live-center'});
        this._right = new St.Bin({style_class: 'dil-live-right', y_align: Clutter.ActorAlign.CENTER});
        this._clock = label('', 'dil-live-clock', {ellipsize: false});
        this._clock.y_align = Clutter.ActorAlign.CENTER;
        this.actor.add_child(this._left);
        this.actor.add_child(this._center);
        this.actor.add_child(this._clock);
        // battery, network and sound stay visible while an activity runs
        this._status = new StatusIcons(island, this);
        this.actor.add_child(this._status.actor);
        this.actor.add_child(this._right);

        this._interface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._wallclock = new GnomeDesktop.WallClock({time_only: true});
        this._wallclock.connectObject('notify::clock', () => this._syncClock(), this);
        island.settings.connectObject('changed::show-seconds', () => this._syncTicker(), this);
        island.settings.connectObject('changed::marquee-names', () => {
            if (this._spec) {
                this._spec._dirty = true;
                this.setActivity(this._spec);
            }
        }, this);
    }

    /** The time stays on screen while an activity runs (setting clock-in-live). */
    _syncClock() {
        const show = this._island.settings.get_boolean('clock-in-live');
        this._clock.visible = show;
        if (show) {
            const text = clockText(this._island.settings, this._interface);
            if (text !== this._clock.text) {
                this._clock.text = text;
                if (this._island._view === this)
                    this._island.relayout();
            }
        }
    }

    _syncTicker() {
        if (this._tickId)
            GLib.source_remove(this._tickId);
        this._tickId = 0;
        if (this._visible && this._island.settings.get_boolean('show-seconds')) {
            this._tickId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
                this._syncClock();
                return GLib.SOURCE_CONTINUE;
            });
        }
        this._syncClock();
    }

    bindServices() {
        this._status.bindServices();
    }

    /** A press on the status icons opens the controls, like in the resting pill. */
    tabAt(x, y) {
        return this._status.contains(x, y) ? 'controls' : null;
    }

    onShow() {
        this._visible = true;
        this._syncTicker();
    }

    onHide() {
        this._visible = false;
        this._syncTicker();
    }

    /** Is the pointer on the left icon (the music cover, say)? */
    pointerOnLeft() {
        const slot = this._left;
        if (!slot.mapped || !slot.child)
            return false;
        const [px, py] = global.get_pointer();
        const [x, y] = slot.get_transformed_position();
        const [w, h] = slot.get_transformed_size();
        const pad = 4;
        return px >= x - pad && px <= x + w + pad && py >= y - pad && py <= y + h + pad;
    }

    setActivity(spec) {
        if (spec === this._spec && !spec._dirty)
            return;
        spec._dirty = false;
        this._spec = spec;
        this._left.child?.destroy();
        this._right.child?.destroy();
        this._left.set_child(spec.left?.() ?? null);
        this._right.set_child(spec.right?.() ?? null);
        const text = spec.center ?? '';
        const marquee = spec.marquee && this._island.settings.get_boolean('marquee-names');
        this._center.setMaxWidth(marquee ? MARQUEE_W : Infinity);
        this._center.setScrolling(marquee);
        this._center.text = text;
        this._center.visible = Boolean(text);
        this.actor.style_class = text ? 'dil-live dil-live-wide' : 'dil-live';
        this._syncClock();
    }

    destroy() {
        if (this._tickId)
            GLib.source_remove(this._tickId);
        this._tickId = 0;
        this._wallclock.disconnectObject(this);
        this._island.settings.disconnectObject(this);
        this._status.destroy();
        this._wallclock = null;
        this.actor.destroy();
    }
}

/** The little satellite circle that carries a second concurrent activity. */
export class Bubble {
    constructor(island) {
        this._island = island;
        this._spec = null;
        this.actor = new St.Button({
            style_class: 'dil-bubble',
            reactive: true,
            track_hover: true,
            x_align: Clutter.ActorAlign.CENTER,
        });
        this.actor.set_pivot_point(0.5, 0.5);
        this.actor.connect('clicked', () => this._island.onBubbleClicked(this._spec));
    }

    setActivity(spec) {
        if (spec === this._spec && !spec?._bubbleDirty)
            return;
        this._spec = spec;
        if (spec)
            spec._bubbleDirty = false;
        this.actor.child?.destroy();
        this.actor.set_child(spec ? (spec.bubble ?? spec.left)?.() ?? null : null);
    }

    destroy() {
        this.actor.destroy();
    }
}
