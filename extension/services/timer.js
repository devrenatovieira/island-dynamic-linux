// SPDX-License-Identifier: GPL-3.0-or-later
import GLib from 'gi://GLib';

import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import {formatClock, label, makeIcon} from '../lib/utils.js';
import {ProgressRing} from '../lib/widgets.js';

const ORANGE = '#ff9f0a';

export class TimerService extends EventEmitter {
    constructor(island, settings) {
        super();
        this._island = island;
        this._settings = settings;
        this.duration = settings.get_int('timer-last-minutes') * 60;
        this.remaining = this.duration;
        this.running = false;
        this.active = false; // started and not reset
        this._endsAt = 0;
        this._tickId = 0;
        this._labels = new Set();
        this._rings = new Set();
        this.label = 'Timer';
    }

    get progress() {
        return this.duration ? 1 - this.remaining / this.duration : 0;
    }

    set(minutes, labelText = 'Timer') {
        this.reset();
        this.duration = Math.round(minutes * 60);
        this.remaining = this.duration;
        this.label = labelText;
        this._settings.set_int('timer-last-minutes', Math.max(1, Math.round(minutes)));
        this.emit('changed');
    }

    start(minutes = null, labelText = null) {
        if (minutes !== null)
            this.set(minutes, labelText ?? 'Timer');
        if (this.remaining <= 0)
            this.remaining = this.duration;
        this.running = true;
        this.active = true;
        this._endsAt = GLib.get_monotonic_time() + this.remaining * 1e6;
        this._startTick();
        this._syncActivity();
        this.emit('changed');
    }

    pause() {
        if (!this.running)
            return;
        this._tick();
        this.running = false;
        this._stopTick();
        this._syncActivity();
        this.emit('changed');
    }

    toggle() {
        if (this.running)
            this.pause();
        else
            this.start();
    }

    addMinutes(m) {
        this.remaining = Math.max(0, this.remaining + m * 60);
        this.duration = Math.max(this.duration + m * 60, this.remaining);
        if (this.running)
            this._endsAt = GLib.get_monotonic_time() + this.remaining * 1e6;
        this._update();
        this.emit('changed');
    }

    reset() {
        this._stopTick();
        this.running = false;
        this.active = false;
        this.remaining = this.duration;
        this._island.removeActivity('timer');
        this.emit('changed');
    }

    _startTick() {
        this._stopTick();
        this._tickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            this._tick();
            return this.running ? GLib.SOURCE_CONTINUE : GLib.SOURCE_REMOVE;
        });
    }

    _stopTick() {
        if (this._tickId)
            GLib.source_remove(this._tickId);
        this._tickId = 0;
    }

    _tick() {
        if (!this.running)
            return;
        const left = Math.max(0, (this._endsAt - GLib.get_monotonic_time()) / 1e6);
        const prevSec = Math.ceil(this.remaining);
        this.remaining = left;
        if (Math.ceil(left) !== prevSec) {
            this._update();
            this.emit('tick');
        }
        if (left <= 0)
            this._finish();
    }

    _update() {
        const text = formatClock(Math.ceil(this.remaining));
        for (const l of this._labels)
            l.text = text;
        for (const r of this._rings)
            r.setProgress(this.progress);
    }

    _finish() {
        this.running = false;
        this.active = false;
        this._tickId = 0;
        this.remaining = 0;
        this._island.removeActivity('timer');
        this.emit('changed');
        try {
            global.display.get_sound_player().play_from_theme('complete', 'Timer concluído', null);
        } catch {}
        this._island.toast({
            id: 'timer-done',
            mood: 'happy',
            kind: 'banner',
            icon: 'alarm-symbolic',
            title: `${this.label} concluído`,
            subtitle: `${Math.round(this.duration / 60)} min`,
            accent: ORANGE,
            duration: 8000,
            tab: 'timer',
        });
        this.remaining = this.duration;
    }

    _syncActivity() {
        if (!this._settings.get_boolean('enable-timer') || !this.active) {
            this._island.removeActivity('timer');
            return;
        }
        const track = (set, w) => {
            set.add(w);
            w.connect('destroy', () => set.delete(w));
            return w;
        };
        this._island.setActivity('timer', {
            priority: 60,
            accent: ORANGE,
            tab: 'timer',
            left: () => {
                const ring = track(this._rings, new ProgressRing({size: 20, lineWidth: 3, color: ORANGE, progress: this.progress}));
                ring.add_child(makeIcon(this.running ? 'alarm-symbolic' : 'media-playback-pause-symbolic', 10, 'dil-ring-icon'));
                return ring;
            },
            right: () => track(this._labels, label(formatClock(Math.ceil(this.remaining)), 'dil-live-timer', {ellipsize: false})),
            bubble: () => track(this._rings, new ProgressRing({size: 20, lineWidth: 3, color: ORANGE, progress: this.progress})),
        });
    }

    destroy() {
        this._stopTick();
        this._island.removeActivity('timer');
        this._labels.clear();
        this._rings.clear();
    }
}
