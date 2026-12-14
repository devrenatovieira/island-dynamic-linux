// SPDX-License-Identifier: GPL-3.0-or-later
// Small hand-drawn widgets shared by the views.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {marqueePlan} from './marquee.js';
import {hexToRgb, makeIcon} from './utils.js';

function setSource(cr, hex, alpha = 1) {
    const [r, g, b] = hexToRgb(hex);
    cr.setSourceRGBA(r / 255, g / 255, b / 255, alpha);
}

function roundedRect(cr, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    cr.newSubPath();
    cr.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
    cr.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
    cr.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
    cr.arc(x + r, y + r, r, Math.PI, 1.5 * Math.PI);
    cr.closePath();
}

// Ornaments rest while nobody is looking: after IDLE_MS without input every
// animated widget stops asking for frames until the user is back. The watches
// exist only while some animated widget is on screen.
const IDLE_MS = 60_000;
const rest = {away: false, areas: new Set(), idleId: 0, activeId: 0};

// Every animated frame makes the whole compositor redraw, so ornaments that
// run for hours (equalizer, agent sparkle) cost real CPU/GPU. 'light' caps
// them at a low frame rate, 'off' draws one still frame, 'smooth' is the
// widget's own rate. Set by the island from the live-animations setting.
const ORNAMENT_FPS = {light: 10, smooth: Infinity, off: 0};
let ornamentMode = 'light';

/** 'light' | 'smooth' | 'off': how animated ornaments run. */
export function setOrnamentMode(mode) {
    const next = mode in ORNAMENT_FPS ? mode : 'light';
    if (next === ornamentMode)
        return;
    ornamentMode = next;
    for (const area of rest.areas) {
        area._stopTimeline?.(); // restart at the new rate
        area._syncTimeline?.();
        area.queue_repaint?.();
    }
}

function restMonitor() {
    return global.backend.get_core_idle_monitor();
}

function restResync() {
    for (const area of rest.areas)
        area._syncTimeline();
}

function restTrack(area, on) {
    if (on)
        rest.areas.add(area);
    else
        rest.areas.delete(area);
    try {
        if (rest.areas.size && !rest.idleId) {
            rest.idleId = restMonitor().add_idle_watch(IDLE_MS, () => {
                rest.away = true;
                restResync();
                if (!rest.activeId) {
                    rest.activeId = restMonitor().add_user_active_watch(() => {
                        rest.activeId = 0; // one-shot watch
                        rest.away = false;
                        restResync();
                    });
                }
            });
        } else if (!rest.areas.size && rest.idleId) {
            restMonitor().remove_watch(rest.idleId);
            if (rest.activeId)
                restMonitor().remove_watch(rest.activeId);
            rest.idleId = rest.activeId = 0;
            rest.away = false;
        }
    } catch {
        // no idle monitor: animate as before
    }
}

/**
 * A frame-clock driven DrawingArea. Subclasses implement `_draw(cr, w, h, t)`
 * and return true from `_wantsFrames()` while they are animating. Frames stop
 * when the widget is unmapped, so hidden widgets cost nothing.
 */
const AnimatedArea = GObject.registerClass(
class AnimatedArea extends St.DrawingArea {
    _init(params) {
        super._init(params);
        this._t = 0;
        this._timeline = null;
        this.connect('repaint', area => {
            const cr = area.get_context();
            const [w, h] = area.get_surface_size();
            try {
                this._draw(cr, w, h, this._t);
            } finally {
                cr.$dispose();
            }
        });
        this.connect('notify::mapped', () => {
            restTrack(this, this.mapped);
            this._syncTimeline();
        });
        this.connect('destroy', () => {
            restTrack(this, false);
            this._stopTimeline();
        });
    }

    _wantsFrames() {
        return false;
    }

    _syncTimeline() {
        if (this.mapped && !rest.away && ornamentMode !== 'off' && this._wantsFrames())
            this._startTimeline();
        else
            this._stopTimeline();
    }

    // Small ornaments do not need the monitor's refresh rate: a fixed low
    // frame rate keeps the compositor mostly idle while an agent works for hours.
    _fps() {
        return 24;
    }

    _startTimeline() {
        if (this._timeline)
            return;
        const start = GLib.get_monotonic_time();
        const fps = Math.min(this._fps(), ORNAMENT_FPS[ornamentMode]);
        this._timeline = GLib.timeout_add(GLib.PRIORITY_DEFAULT_IDLE, Math.round(1000 / fps), () => {
            this._t = (GLib.get_monotonic_time() - start) / 1e6;
            this.queue_repaint();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopTimeline() {
        if (this._timeline)
            GLib.source_remove(this._timeline);
        this._timeline = null;
    }

    _draw() {}
});

/** Bouncing equaliser bars, the "now playing" signature. */
export const Equalizer = GObject.registerClass(
class Equalizer extends AnimatedArea {
    _init({bars = 4, color = '#30d158', playing = true, width = 20, height = 16} = {}) {
        super._init({width, height, y_align: Clutter.ActorAlign.CENTER});
        this._bars = bars;
        this._color = color;
        this._playing = playing;
        this._level = playing ? 1 : 0.15;
        this._phase = [...Array(bars).keys()].map(i => i * 1.7 + Math.random());
    }

    setColor(color) {
        this._color = color;
        this.queue_repaint();
    }

    setPlaying(playing) {
        this._playing = playing;
        this._syncTimeline();
        this.queue_repaint();
    }

    _wantsFrames() {
        return this._playing;
    }

    _fps() {
        return 30;
    }

    _draw(cr, w, h, t) {
        const gap = w / (this._bars * 3 - 1);
        const bw = gap * 2;
        setSource(cr, this._color);
        for (let i = 0; i < this._bars; i++) {
            const p = this._phase[i];
            const v = this._playing
                ? 0.25 + 0.75 * Math.abs(Math.sin(t * (3.1 + i * 0.7) + p) * Math.cos(t * (1.3 + i * 0.3) + p * 0.5))
                : 0.18;
            const bh = Math.max(bw, v * h);
            roundedRect(cr, i * (bw + gap), (h - bh) / 2, bw, bh, bw / 2);
            cr.fill();
        }
    }
});

/** Thin horizontal level bar (volume, brightness, battery). */
export const LevelBar = GObject.registerClass(
class LevelBar extends St.DrawingArea {
    _init({width = 160, height = 6, color = '#ffffff', value = 0, max = 1} = {}) {
        super._init({width, height, y_align: Clutter.ActorAlign.CENTER, x_expand: true});
        this._color = color;
        this._value = value;
        this._max = max;
        this._shown = value;
        this.connect('repaint', area => {
            const cr = area.get_context();
            const [w, hh] = area.get_surface_size();
            setSource(cr, '#ffffff', 0.16);
            roundedRect(cr, 0, 0, w, hh, hh / 2);
            cr.fill();
            const frac = Math.max(0, Math.min(1, this._shown / Math.max(this._max, 1e-6)));
            if (frac > 0) {
                setSource(cr, this._color);
                roundedRect(cr, 0, 0, Math.max(hh, w * frac), hh, hh / 2);
                cr.fill();
            }
            if (this._max > 1) {
                // marker at 100% when over-amplification is allowed
                setSource(cr, '#ffffff', 0.5);
                cr.rectangle(w / this._max - 1, 0, 2, hh);
                cr.fill();
            }
            cr.$dispose();
        });
    }

    set({value, max, color}) {
        if (color)
            this._color = color;
        if (max !== undefined)
            this._max = max;
        if (value !== undefined)
            this._value = value;
        this._shown = this._value;
        this.queue_repaint();
    }
});

/** Circular progress ring with optional centred child. */
export const ProgressRing = GObject.registerClass(
class ProgressRing extends St.Widget {
    _init({size = 22, lineWidth = 3, color = '#ff9f0a', progress = 0} = {}) {
        super._init({width: size, height: size, layout_manager: new Clutter.BinLayout(), y_align: Clutter.ActorAlign.CENTER});
        this._color = color;
        this._progress = progress;
        this._lineWidth = lineWidth;
        this._area = new St.DrawingArea({x_expand: true, y_expand: true});
        this._area.connect('repaint', area => {
            const cr = area.get_context();
            const [w, h] = area.get_surface_size();
            const r = Math.min(w, h) / 2 - this._lineWidth / 2;
            cr.setLineWidth(this._lineWidth);
            cr.setLineCap(1 /* ROUND */);
            setSource(cr, this._color, 0.22);
            cr.arc(w / 2, h / 2, r, 0, 2 * Math.PI);
            cr.stroke();
            if (this._progress > 0) {
                setSource(cr, this._color);
                cr.arc(w / 2, h / 2, r, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * Math.min(1, this._progress));
                cr.stroke();
            }
            cr.$dispose();
        });
        this.add_child(this._area);
    }

    setProgress(progress, color = null) {
        this._progress = progress;
        if (color)
            this._color = color;
        this._area.queue_repaint();
    }
});

/** Spinning arc, used for "an agent is working". */
export const Spinner = GObject.registerClass(
class Spinner extends AnimatedArea {
    _init({size = 16, color = '#d97757', lineWidth = 2.4} = {}) {
        super._init({width: size, height: size, y_align: Clutter.ActorAlign.CENTER});
        this._color = color;
        this._lw = lineWidth;
    }

    _wantsFrames() {
        return true;
    }

    _draw(cr, w, h, t) {
        const r = Math.min(w, h) / 2 - this._lw;
        cr.setLineWidth(this._lw);
        cr.setLineCap(1);
        setSource(cr, this._color, 0.2);
        cr.arc(w / 2, h / 2, r, 0, 2 * Math.PI);
        cr.stroke();
        setSource(cr, this._color);
        const a = t * 5.5;
        const len = 1.1 + 0.7 * Math.sin(t * 2.2);
        cr.arc(w / 2, h / 2, r, a, a + len);
        cr.stroke();
    }
});

/** Pulsing dot (recording, unread, waiting). */
export const PulseDot = GObject.registerClass(
class PulseDot extends AnimatedArea {
    _init({size = 10, color = '#ff453a', pulse = true} = {}) {
        super._init({width: size + 6, height: size + 6, y_align: Clutter.ActorAlign.CENTER});
        this._color = color;
        this._size = size;
        this._pulse = pulse;
    }

    _wantsFrames() {
        return this._pulse;
    }

    _draw(cr, w, h, t) {
        const k = this._pulse ? (Math.sin(t * 4) + 1) / 2 : 0;
        setSource(cr, this._color, 0.25 * k);
        cr.arc(w / 2, h / 2, this._size / 2 + 3 * k, 0, 2 * Math.PI);
        cr.fill();
        setSource(cr, this._color, 0.75 + 0.25 * (1 - k));
        cr.arc(w / 2, h / 2, this._size / 2, 0, 2 * Math.PI);
        cr.fill();
    }
});

/** The Claude-style sparkle, gently breathing while an agent works. */
export const Sparkle = GObject.registerClass(
class Sparkle extends AnimatedArea {
    _init({size = 18, color = '#d97757', animate = true, rays = 8} = {}) {
        super._init({width: size, height: size, y_align: Clutter.ActorAlign.CENTER});
        this._color = color;
        this._animate = animate;
        this._rays = rays;
        if (color === 'currentColor')
            this.connect('style-changed', () => this.queue_repaint());
    }

    setAnimate(animate) {
        this._animate = animate;
        this._syncTimeline();
        this.queue_repaint();
    }

    _wantsFrames() {
        return this._animate;
    }

    _draw(cr, w, h, t) {
        const cx = w / 2, cy = h / 2;
        const R = Math.min(w, h) / 2;
        const rot = this._animate ? t * 1.2 : 0;
        const breathe = this._animate ? 0.82 + 0.18 * Math.sin(t * 3.2) : 1;
        if (this._color === 'currentColor') {
            const c = this.get_theme_node().get_foreground_color();
            cr.setSourceRGBA(c.red / 255, c.green / 255, c.blue / 255, c.alpha / 255);
        } else {
            setSource(cr, this._color);
        }
        cr.setLineCap(1);
        for (let i = 0; i < this._rays; i++) {
            const a = rot + (i * 2 * Math.PI) / this._rays;
            const len = (i % 2 ? 0.72 : 1) * R * breathe;
            cr.setLineWidth(Math.max(1.6, R * 0.26));
            cr.moveTo(cx + Math.cos(a) * R * 0.18, cy + Math.sin(a) * R * 0.18);
            cr.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
            cr.stroke();
        }
    }
});

/** Vertical bars for a 7-day series. */
export const BarChart = GObject.registerClass(
class BarChart extends St.DrawingArea {
    _init({width = 180, height = 44, color = '#d97757', values = [], highlightLast = true} = {}) {
        super._init({width, height});
        this._values = values;
        this._color = color;
        this._highlightLast = highlightLast;
        this.connect('repaint', area => {
            const cr = area.get_context();
            const [w, hh] = area.get_surface_size();
            const n = Math.max(1, this._values.length);
            const gap = 4;
            const bw = (w - gap * (n - 1)) / n;
            const max = Math.max(1, ...this._values);
            this._values.forEach((v, i) => {
                const bh = Math.max(3, (v / max) * hh);
                setSource(cr, this._color, this._highlightLast && i === n - 1 ? 1 : 0.45);
                roundedRect(cr, i * (bw + gap), hh - bh, bw, bh, Math.min(3, bw / 2));
                cr.fill();
            });
            cr.$dispose();
        });
    }

    setValues(values, color = null) {
        this._values = values;
        if (color)
            this._color = color;
        this.queue_repaint();
    }
});

/** Album art: a rounded box with the image as background. */
export const Cover = GObject.registerClass(
class Cover extends St.Bin {
    _init({size = 24, radius = 6, fallbackIcon = 'audio-x-generic-symbolic'} = {}) {
        super._init({width: size, height: size, style_class: 'dil-cover', y_align: Clutter.ActorAlign.CENTER});
        this._size = size;
        this._radius = radius;
        this._fallback = fallbackIcon;
        this.setPath(null);
    }

    setPath(path, fallbackIcon = null) {
        if (fallbackIcon)
            this._fallback = fallbackIcon;
        if (path) {
            const uri = path.replace(/"/g, '%22');
            this.set_style(`border-radius: ${this._radius}px; background-image: url("file://${uri}"); background-size: cover;`);
            this.set_child(null);
        } else {
            this.set_style(`border-radius: ${this._radius}px; background-color: rgba(255,255,255,0.12);`);
            this.set_child(makeIcon(this._fallback, Math.round(this._size * 0.55), 'dil-cover-fallback'));
        }
    }
});

/** A round icon button. */
export function iconButton(icon, {size = 16, styleClass = 'dil-icon-button', onClick = null, accessibleName = ''} = {}) {
    const button = new St.Button({
        style_class: styleClass,
        child: makeIcon(icon, size),
        can_focus: true,
        accessible_name: accessibleName,
        y_align: Clutter.ActorAlign.CENTER,
    });
    if (onClick)
        button.connect('clicked', () => onClick(button));
    return button;
}

export function setButtonIcon(button, icon) {
    button.child.gicon = makeIcon(icon).gicon;
}

/**
 * Ticker-tape label: shows the text still when it fits; otherwise the whole
 * text slides left, a copy follows after a gap and the loop starts over, like
 * a shop sign. `maxWidth` caps how wide it asks to be (the pill uses it).
 */
export const Marquee = GObject.registerClass(
class Marquee extends St.Widget {
    _init({text = '', styleClass = '', maxWidth = Infinity, speed = 30, gap = 32, pauseMs = 1200} = {}) {
        super._init({clip_to_allocation: true, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._maxWidth = maxWidth;
        this._opts = {speed, gap};
        this._pauseMs = pauseMs;
        this._track = new St.BoxLayout();
        this._a = new St.Label({style_class: styleClass, y_align: Clutter.ActorAlign.CENTER});
        this._b = new St.Label({style_class: styleClass, y_align: Clutter.ActorAlign.CENTER, visible: false});
        this._spacer = new St.Widget({width: gap, visible: false});
        this._track.add_child(this._a);
        this._track.add_child(this._spacer);
        this._track.add_child(this._b);
        this.add_child(this._track);
        this.scrolling = false;
        this._plan = null;
        this._loopId = 0;
        this._idleId = 0;
        this._allowScroll = true;
        this.text = text;
        this.connect('notify::mapped', () => this._restart());
        this.connect('destroy', () => {
            this._stop();
            if (this._idleId)
                GLib.source_remove(this._idleId);
            this._idleId = 0;
            this._track = null; // late callbacks see a dead sign and do nothing
        });
    }

    get text() {
        return this._a.text;
    }

    set text(t) {
        if (t === this._a?.text)
            return;
        this._a.text = t ?? '';
        this._b.text = t ?? '';
        this._plan = null;
        this.queue_relayout();
    }

    setMaxWidth(w) {
        this._maxWidth = w;
        this.queue_relayout();
    }

    /** Off: a text that doesn't fit is cut with an ellipsis instead of scrolling. */
    setScrolling(on) {
        if (on === this._allowScroll)
            return;
        this._allowScroll = on;
        this._a.clutter_text.ellipsize = on ? 0 : 3; // Pango.EllipsizeMode.END
        this._plan = null;
        this.queue_relayout();
    }

    vfunc_get_preferred_width(forHeight) {
        const [, nat] = this._a.get_preferred_width(forHeight);
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        return [0, Math.min(nat, this._maxWidth * scale)];
    }

    vfunc_get_preferred_height(forWidth) {
        return this._a.get_preferred_height(-1);
    }

    vfunc_allocate(box) {
        this.set_allocation(box);
        const [, textW] = this._a.get_preferred_width(-1);
        const [, trackW] = this._track.get_preferred_width(-1);
        const h = box.get_height();
        const child = new Clutter.ActorBox();
        child.set_origin(0, 0);
        child.set_size(this._allowScroll ? Math.max(trackW, textW) : box.get_width(), h);
        this._track.allocate(child);
        const plan = this._allowScroll
            ? marqueePlan(textW, box.get_width(), this._opts)
            : marqueePlan(0, box.get_width(), this._opts);
        if (this._plan?.scroll !== plan.scroll || this._plan?.distance !== plan.distance) {
            this._plan = plan;
            // relayout must not happen inside allocate: defer the switch
            this._idleId ||= GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                this._idleId = 0;
                this._restart();
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _stop() {
        if (this._loopId)
            GLib.source_remove(this._loopId);
        this._loopId = 0;
        this._track?.remove_transition('translation-x');
        if (this._track)
            this._track.translation_x = 0;
    }

    /** ms for one full lap (pause + scroll) while scrolling, else 0. */
    get lapMs() {
        return this.scrolling && this._plan ? this._pauseMs + this._plan.durationMs : 0;
    }

    _restart() {
        if (!this._track)
            return;
        this._stop();
        const plan = this._plan;
        // without animations ease() ends at once: the loop would never yield
        this.scrolling = Boolean(plan?.scroll) && this.mapped && St.Settings.get().enable_animations;
        this._spacer.visible = this._b.visible = Boolean(plan?.scroll);
        if (this.scrolling)
            this._scheduleLap(plan);
    }

    /**
     * One lap after a pause. The next lap is always scheduled from a timer,
     * never from inside ease(): Clutter skips eases of actors that aren't on
     * screen and reports them finished at once, which would recurse.
     */
    _scheduleLap(plan) {
        this._loopId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._pauseMs, () => {
            this._loopId = 0;
            if (!this.scrolling || this._plan !== plan)
                return GLib.SOURCE_REMOVE;
            this._track.translation_x = 0;
            this._track.ease({
                translation_x: -plan.distance,
                duration: plan.durationMs,
                mode: Clutter.AnimationMode.LINEAR,
                onStopped: finished => {
                    if (finished && this.scrolling && this._plan === plan && !this._loopId)
                        this._scheduleLap(plan);
                },
            });
            return GLib.SOURCE_REMOVE;
        });
    }
});
