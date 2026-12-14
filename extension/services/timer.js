// SPDX-License-Identifier: GPL-3.0-or-later
// Timers: the main countdown (the big ring in the Timer tab), any number of
// extra countdowns kept running beside it, and a stopwatch. The island shows
// the countdown that ends first; the stopwatch has its own activity.
// Pomodoro "Foco" turns on Do Not Disturb while it runs (timer-focus-dnd).

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import {_, fmt} from '../lib/i18n.js';
import * as T from '../lib/timers.js';
import {formatClock, label, makeIcon} from '../lib/utils.js';
import {ProgressRing} from '../lib/widgets.js';

const ORANGE = '#ff9f0a';
const CYAN = '#64d2ff';
const FOCUS_LABEL = _('Foco');

const now = () => GLib.get_monotonic_time() / 1e6;

export class TimerService extends EventEmitter {
    constructor(island, settings) {
        super();
        this._island = island;
        this._settings = settings;
        this._main = T.makeTimer({duration: settings.get_int('timer-last-minutes') * 60});
        this.extras = []; // countdowns kept running beside the main one
        this.stopwatch = T.makeTimer({kind: 'stopwatch'});
        this._tickId = 0;
        this._sig = '';
        this._shown = null; // countdown in the 'timer' activity
        this._shownKey = '';
        this._labels = new Set();
        this._rings = new Set();
        this._swLabels = new Set();
        this._notif = null;
        this._dndSaved = null; // show-banners before Foco turned DND on
        // the shell went down while Foco held Do Not Disturb: give the banners back
        if (settings.get_boolean('timer-dnd-held')) {
            this._notif = new Gio.Settings({schema_id: 'org.gnome.desktop.notifications'});
            if (!this._notif.get_boolean('show-banners'))
                this._notif.set_boolean('show-banners', true);
            settings.set_boolean('timer-dnd-held', false);
        }
        settings.connectObject(
            'changed::enable-timer', () => this._syncActivity(true),
            'changed::timer-focus-dnd', () => this._syncFocus(),
            this);
    }

    // ---- the main countdown (same API as before) ----

    get duration() {
        return this._main.duration;
    }

    get remaining() {
        return T.value(this._main, now());
    }

    get running() {
        return this._main.running;
    }

    get active() {
        return this._main.active;
    }

    get label() {
        return this._main.label;
    }

    get progress() {
        return T.progress(this._main, now());
    }

    set(minutes, labelText = _('Timer')) {
        this.reset();
        this._main = T.makeTimer({duration: Math.round(minutes * 60), label: labelText});
        this._settings.set_int('timer-last-minutes', Math.max(1, Math.round(minutes)));
        this.emit('changed');
    }

    start(minutes = null, labelText = null) {
        if (minutes !== null)
            this.set(minutes, labelText ?? _('Timer'));
        T.start(this._main, now());
        this._changed();
    }

    pause() {
        if (!this._main.running)
            return;
        T.pause(this._main, now());
        this._changed();
    }

    toggle() {
        if (this.running)
            this.pause();
        else
            this.start();
    }

    addMinutes(m) {
        T.addSeconds(this._main, m * 60, now());
        this._changed();
    }

    reset() {
        T.reset(this._main);
        this._changed();
    }

    // ---- several timers ----

    /** Keep the main countdown running in the list and free the ring for another. */
    keepAndNew() {
        if (!this._main.active)
            return;
        this.extras.push(this._main);
        this._main = T.makeTimer({duration: this._main.duration});
        this._changed();
    }

    toggleExtra(t) {
        if (t.running)
            T.pause(t, now());
        else
            T.start(t, now());
        this._changed();
    }

    removeExtra(t) {
        this.extras = this.extras.filter(x => x !== t);
        this._changed();
    }

    /** Seconds left on any countdown. */
    timeLeft(t) {
        return T.value(t, now());
    }

    // ---- stopwatch ----

    get stopwatchSeconds() {
        return T.value(this.stopwatch, now());
    }

    toggleStopwatch() {
        if (this.stopwatch.running)
            T.pause(this.stopwatch, now());
        else
            T.start(this.stopwatch, now());
        this._changed();
    }

    resetStopwatch() {
        T.reset(this.stopwatch);
        this._changed();
    }

    // ---- ticking ----

    _all() {
        return [this._main, ...this.extras, this.stopwatch];
    }

    _changed() {
        this._sig = '';
        if (this._all().some(t => t.running))
            this._startTick();
        else
            this._stopTick();
        this._syncActivity();
        this._syncFocus();
        this.emit('changed');
    }

    _startTick() {
        if (this._tickId)
            return;
        this._tickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            this._tick();
            if (this._all().some(t => t.running))
                return GLib.SOURCE_CONTINUE;
            this._tickId = 0;
            return GLib.SOURCE_REMOVE;
        });
    }

    _stopTick() {
        if (this._tickId)
            GLib.source_remove(this._tickId);
        this._tickId = 0;
    }

    _tick() {
        const n = now();
        for (const t of [this._main, ...this.extras]) {
            if (T.isDone(t, n))
                this._finish(t);
        }
        const sig = this._all().filter(t => t.running).map(t => Math.ceil(T.value(t, n))).join(',');
        if (sig !== this._sig) {
            this._sig = sig;
            this._update();
            this.emit('tick');
        }
    }

    _update() {
        const n = now();
        if (this._shown) {
            const text = formatClock(Math.ceil(T.value(this._shown, n)));
            for (const l of this._labels)
                l.text = text;
            for (const r of this._rings)
                r.setProgress(T.progress(this._shown, n));
        }
        const sw = formatClock(Math.floor(T.value(this.stopwatch, n)));
        for (const l of this._swLabels)
            l.text = sw;
    }

    _finish(t) {
        const minutes = Math.round(t.duration / 60);
        T.reset(t);
        if (t !== this._main)
            this.extras = this.extras.filter(x => x !== t);
        this._changed();
        try {
            global.display.get_sound_player().play_from_theme('complete', _('Timer concluído'), null);
        } catch {}
        this._island.toast({
            id: 'timer-done',
            mood: 'happy',
            kind: 'banner',
            icon: 'alarm-symbolic',
            title: fmt(_('{timer} concluído'), {timer: t.label}),
            subtitle: `${minutes} min`,
            accent: ORANGE,
            duration: 8000,
            tab: 'timer',
        });
    }

    // ---- island ----

    _syncActivity(force = false) {
        const enabled = this._settings.get_boolean('enable-timer');
        const shown = enabled ? T.soonest([this._main, ...this.extras], now()) : null;
        const count = [this._main, ...this.extras].filter(t => t.active).length;
        const key = shown ? `${count}:${shown.running}` : '';
        if (shown !== this._shown || key !== this._shownKey || force)
            this._showTimer(shown, key);
        this._showStopwatch(enabled && this.stopwatch.active, force);
        this._update();
    }

    _track(set, w) {
        set.add(w);
        w.connect('destroy', () => set.delete(w));
        return w;
    }

    _showTimer(shown, key) {
        this._shown = shown;
        this._shownKey = key;
        if (!shown) {
            this._island.removeActivity('timer');
            return;
        }
        const n = now();
        const ring = () => this._track(this._rings, new ProgressRing({size: 20, lineWidth: 3, color: ORANGE, progress: T.progress(shown, n)}));
        this._island.setActivity('timer', {
            priority: 60,
            accent: ORANGE,
            tab: 'timer',
            left: () => {
                const r = ring();
                r.add_child(makeIcon(shown.running ? 'alarm-symbolic' : 'media-playback-pause-symbolic', 10, 'dil-ring-icon'));
                return r;
            },
            right: () => this._track(this._labels, label(formatClock(Math.ceil(T.value(shown, now()))), 'dil-live-timer', {ellipsize: false})),
            bubble: ring,
        });
    }

    _showStopwatch(on, force) {
        const key = on ? `${this.stopwatch.running}` : '';
        if (key === this._swKey && !force)
            return;
        this._swKey = key;
        if (!on) {
            this._island.removeActivity('stopwatch');
            return;
        }
        const icon = () => makeIcon(this.stopwatch.running ? 'preferences-system-time-symbolic' : 'media-playback-pause-symbolic', 16, 'dil-stopwatch-icon');
        this._island.setActivity('stopwatch', {
            priority: 55,
            accent: CYAN,
            tab: 'timer',
            left: icon,
            right: () => this._track(this._swLabels, label(formatClock(Math.floor(this.stopwatchSeconds)), 'dil-live-timer dil-live-stopwatch', {ellipsize: false})),
            bubble: icon,
        });
    }

    // ---- Foco → Do Not Disturb ----

    _syncFocus() {
        const want = this._settings.get_boolean('timer-focus-dnd') &&
            [this._main, ...this.extras].some(t => t.running && t.label === FOCUS_LABEL);
        if (want && this._dndSaved === null) {
            this._notif ??= new Gio.Settings({schema_id: 'org.gnome.desktop.notifications'});
            this._dndSaved = this._notif.get_boolean('show-banners');
            if (this._dndSaved) {
                this._settings.set_boolean('timer-dnd-held', true); // survives a crash
                this._notif.set_boolean('show-banners', false);
            }
        } else if (!want && this._dndSaved !== null) {
            this._releaseFocus();
        }
    }

    _releaseFocus() {
        // the user may have switched DND off by hand meanwhile: leave that alone
        if (this._dndSaved && !this._notif.get_boolean('show-banners'))
            this._notif.set_boolean('show-banners', true);
        if (this._dndSaved)
            this._settings.set_boolean('timer-dnd-held', false);
        this._dndSaved = null;
    }

    /** True while Foco holds Do Not Disturb (for tests). */
    get focusDnd() {
        return this._dndSaved !== null;
    }

    destroy() {
        this._stopTick();
        this._settings.disconnectObject(this);
        if (this._dndSaved !== null)
            this._releaseFocus();
        this._notif = null;
        this._island.removeActivity('timer');
        this._island.removeActivity('stopwatch');
        this._labels.clear();
        this._rings.clear();
        this._swLabels.clear();
        this._shown = null;
    }
}
