// SPDX-License-Identifier: GPL-3.0-or-later
// The island itself: one chrome actor whose size, corner radius and glow are
// springs, hosting four views (idle, live activity, toast, expanded) that
// cross-fade while the shape morphs between them.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Mtk from 'gi://Mtk';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import {hoverPolicy} from './hover.js';
import {_} from './i18n.js';
import {MOTION, SpringSystem} from './spring.js';
import {SwipeTracker} from './swipe.js';
import {islandDecor, normalizeTheme, THEMES} from './theme.js';
import {islandTint} from './tint.js';
import {IdleView} from '../views/idle.js';
import {LiveView, Bubble} from '../views/live.js';
import {ToastView} from '../views/toast.js';
import {ExpandedView} from '../views/expanded.js';
import {Mascot} from './mascot.js';
import {setOrnamentMode} from './widgets.js';

export const IDLE_HEIGHT = 30;
const MAX_RADIUS = 34;
const HOVER_GROW_W = 10;
const HOVER_GROW_H = 2;

export class Island extends EventEmitter {
    constructor(settings, services) {
        super();
        this._settings = settings;
        this.services = services;
        this._activities = new Map();
        this._toastQueue = [];
        this._toast = null;
        this._toastTimer = 0;
        this._expanded = false;
        this._modalGrab = null;
        this._hoverTimer = 0;
        this._leaveTimer = 0;
        this._previewing = false;
        this._view = null;
        this._fading = new Set();
        this._lastStyle = '';
        this._accentOverride = null;
        this._destroyed = false;
        this._holds = 0;

        this.actor = new St.Widget({
            name: 'dilIsland',
            style_class: 'dil-island',
            reactive: true,
            track_hover: true,
            can_focus: true,
            accessible_name: _('Ilha dinâmica'),
        });
        this.actor.set_pivot_point(0.5, 0.5);
        this._bg = new St.Widget({style_class: 'dil-island-bg'});
        this._content = new St.Widget({style_class: 'dil-island-content', clip_to_allocation: true});
        this.actor.add_child(this._bg);
        this.actor.add_child(this._content);

        this._bubble = new Bubble(this);
        this._bubble.actor.hide();

        this._views = {
            idle: new IdleView(this),
            live: new LiveView(this),
            toast: new ToastView(this),
            expanded: new ExpandedView(this),
        };
        for (const view of Object.values(this._views)) {
            view.actor.hide();
            view.actor.opacity = 0;
            view.actor.set_pivot_point(0.5, 0.5);
            this._content.add_child(view.actor);
        }

        this._springs = new SpringSystem(this.actor, {w: 120, h: IDLE_HEIGHT, glow: 0, bx: 0, bo: 0},
            v => this._applyFrame(v));
        this._applyMotion();
        this._applyTheme({redraw: false});

        this._addChrome();
        this._mascot = new Mascot(this, settings);
        this._connectInput();

        Main.layoutManager.connectObject(
            'monitors-changed', () => this._applyFrame(this._springs.values()),
            'hot-corners-changed', () => this._applyFrame(this._springs.values()), this);
        Main.panel.connectObject('notify::height', () => this._applyFrame(this._springs.values()), this);
        this._settings.connectObject(
            'changed::motion', () => this._applyMotion(),
            'changed::live-animations', () => this._applyMotion(),
            'changed::position', () => this.relayout(),
            'changed::vertical-offset', () => this.relayout(),
            'changed::monitor', () => this._onMonitorSetting(),
            'changed::clock-in-live', () => this._update(),
            'changed::idle-status-icons', () => this._update(),
            'changed::free-x', () => this.relayout(),
            'changed::free-y', () => this.relayout(),
            'changed::idle-content', () => this.relayout(),
            'changed::island-opacity', () => this._forceStyle(),
            'changed::accent-color', () => this._forceStyle(),
            'changed::media-tint', () => this._forceStyle(),
            'changed::show-in-fullscreen', () => this._syncVisibility(),
            'changed::theme', () => this._applyTheme(),
            'changed::motion-follow-system', () => this._applyMotion(),
            this);
        global.display.connectObject('in-fullscreen-changed', () => this._syncVisibility(), this);
        // system "reduce animation": springs settle at once, no bounce
        St.Settings.get().connectObject('notify::enable-animations', () => this._applyMotion(), this);

        // first layout once styles are resolved
        this._startupId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._startupId = 0;
            this._update({immediate: true});
            return GLib.SOURCE_REMOVE;
        });
    }

    // ------------------------------------------------------------ chrome ---

    _addChrome() {
        // Fullscreen is handled by _syncVisibility(): the island hides over a
        // fullscreen app but still pops up for every notice, so nothing ever
        // falls back to the stock banners.
        Main.layoutManager.addTopChrome(this.actor, {trackFullscreen: false});
        Main.layoutManager.addTopChrome(this._bubble.actor, {trackFullscreen: false});
    }

    // ---------------------------------------------------------- monitors ---

    /** Index of the screen the island lives on (setting `monitor`, a connector such as DP-1). */
    get monitorIndex() {
        const lm = Main.layoutManager;
        const connector = this._settings.get_string('monitor');
        if (connector) {
            try {
                const i = global.backend.get_monitor_manager().get_monitor_for_connector(connector);
                if (i >= 0 && lm.monitors[i])
                    return i;
            } catch {
                // monitor unplugged or API change: fall back to the primary screen
            }
        }
        return lm.primaryIndex;
    }

    get monitor() {
        const lm = Main.layoutManager;
        return lm.monitors[this.monitorIndex] ?? lm.primaryMonitor;
    }

    /** True when the island sits on the screen that has the top panel. */
    get onPanelMonitor() {
        return this.monitorIndex === Main.layoutManager.primaryIndex;
    }

    _onMonitorSetting() {
        this._fsHidden = false;
        this.actor.show();
        this.actor.opacity = 255;
        this._applyFrame(this._springs.values());
        this._syncVisibility();
        this.emit('monitor-changed');
    }

    _monitorAt(x, y) {
        const lm = Main.layoutManager;
        const rect = new Mtk.Rectangle({x: Math.round(x), y: Math.round(y), width: 1, height: 1});
        const i = global.display.get_monitor_index_for_rect(rect);
        return lm.monitors[i] ?? this.monitor;
    }

    /** Connector name (DP-1, eDP-1…) of the logical monitor `index`. */
    static connectorFor(index) {
        try {
            const mm = global.backend.get_monitor_manager();
            for (const lm of mm.get_logical_monitors()) {
                if (lm.get_number() === index)
                    return lm.get_monitors()[0]?.get_connector() ?? '';
            }
        } catch {
            // ignore
        }
        return '';
    }

    _syncVisibility() {
        if (this._destroyed)
            return;
        const fullscreen = this.monitor?.inFullscreen ?? false;
        const hide = fullscreen && !this._settings.get_boolean('show-in-fullscreen') &&
            !this._toast && !this._expanded;
        if (hide === Boolean(this._fsHidden))
            return;
        this._fsHidden = hide;
        const a = this.actor;
        a.remove_transition('opacity');
        if (hide) {
            a.ease({
                opacity: 0, duration: 220, mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onComplete: () => {
                    if (this._fsHidden)
                        a.hide();
                },
            });
            this._bubble.actor.hide();
        } else {
            a.show();
            a.ease({opacity: 255, duration: 160, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
            this._applyFrame(this._springs.values());
        }
    }

    /** The island can always show a notice: over fullscreen apps it peeks in. */
    get onScreen() {
        return !this._destroyed && Boolean(this.monitor);
    }

    get accent() {
        return this._accentOverride ?? this._settings.get_string('accent-color');
    }

    get settings() {
        return this._settings;
    }

    /** ms the live pill's scrolling text needs for one full lap (0 if it fits). */
    get liveTextLapMs() {
        return this._views?.live?._center?.lapMs ?? 0;
    }

    get expanded() {
        return this._expanded;
    }

    _applyMotion() {
        // the system's "reduce animation" (when followed) stills the ornaments too
        const reduced = this._settings.get_boolean('motion-follow-system') && !St.Settings.get().enable_animations;
        setOrnamentMode(reduced ? 'off' : this._settings.get_string('live-animations'));
        const motion = MOTION[this._settings.get_string('motion')] ?? MOTION.normal;
        this._springs.configure(motion);
        this._springs.followSystem = this._settings.get_boolean('motion-follow-system');
        if (this._springs.followSystem && !St.Settings.get().enable_animations)
            this._springs.settle();
    }

    /** Theme = a style class plus what islandDecor() adds to the inline style; glass blurs behind. */
    _applyTheme({redraw = true} = {}) {
        const theme = normalizeTheme(this._settings.get_string('theme'));
        for (const t of THEMES)
            this.actor.remove_style_class_name(`dil-theme-${t}`);
        this.actor.add_style_class_name(`dil-theme-${theme}`);
        this._theme = theme;
        if (theme === 'glass' && !this._blur) {
            try {
                // Shell.BlurEffect exists on 46 and 50; guard anyway
                const effect = new Shell.BlurEffect({mode: Shell.BlurMode.BACKGROUND});
                if ('radius' in effect)
                    effect.radius = 24;
                effect.brightness = 0.85;
                this._blur = new St.Widget({style_class: 'dil-island-blur'});
                this._blur.add_effect(effect);
                this.actor.insert_child_below(this._blur, this._bg);
            } catch {
                this._blur = null; // translucency alone
            }
        } else if (theme !== 'glass' && this._blur) {
            this._blur.destroy();
            this._blur = null;
        }
        if (redraw)
            this._forceStyle();
    }

    _topY() {
        const off = this._settings.get_int('vertical-offset');
        // the top panel only exists on the primary screen
        const onPanel = this.onPanelMonitor;
        const panelH = onPanel && Main.panel?.visible ? Main.panel.height : 0;
        if (!onPanel && this._settings.get_string('position') === 'panel')
            return 6 + off;
        switch (this._settings.get_string('position')) {
        case 'below-panel':
            return panelH + 6 + off;
        case 'top-edge':
            return off;
        case 'free':
            return 0; // see _anchor()
        default:
            return Math.max(0, Math.round((panelH - IDLE_HEIGHT) / 2)) + off;
        }
    }

    // ------------------------------------------------------------ frames ---

    _applyFrame({w, h, glow, bx, bo}) {
        if (this._destroyed)
            return;
        const anchor = this._anchor();
        const mon = this._drag?.active ? this._monitorAt(...anchor) : this.monitor;
        if (!mon)
            return;
        const W = Math.max(8, Math.round(w));
        const H = Math.max(8, Math.round(h));
        let x, y;
        if (anchor) {
            // anywhere on screen: grow around the point, downwards in the top
            // half and upwards in the bottom half, always kept on screen
            const [ax, ay] = anchor;
            const M = 6;
            x = Math.round(ax - W / 2);
            x = Math.max(mon.x + M, Math.min(x, mon.x + mon.width - W - M));
            const top = ay < mon.y + mon.height / 2;
            y = Math.round(top ? ay - IDLE_HEIGHT / 2 : ay + IDLE_HEIGHT / 2 - H);
            y = Math.max(mon.y + M, Math.min(y, mon.y + mon.height - H - M));
        } else {
            x = mon.x + Math.round((mon.width - W) / 2);
            y = mon.y + this._topY();
        }
        this.actor.set_position(x, y);
        this.actor.set_size(W, H);
        this._bg.set_size(W, H);
        this._content.set_size(W, H);

        const r = Math.round(Math.min(H / 2, MAX_RADIUS));
        const topEdge = this._settings.get_string('position') === 'top-edge';
        const radius = topEdge ? `0 0 ${r}px ${r}px` : `${r}px`;
        const decor = islandDecor(this._theme, {glow, glowColor: this._glowColor ?? this.accent, accent: this.accent});
        const alpha = Math.round(this._settings.get_int('island-opacity') * decor.alphaScale * 10) / 1000;
        const style = `border-radius: ${radius}; background-color: ${islandTint(this._tintColor(), alpha)}; ${decor.css}`;
        if (this._blur) {
            // the blur is square: keep it inside the rounded shape (the straight middle)
            this._blur.set_position(r, 0);
            this._blur.set_size(Math.max(0, W - 2 * r), H);
        }
        if (style !== this._lastStyle) {
            this._lastStyle = style;
            this._bg.set_style(style);
        }

        for (const view of [this._view, ...this._fading]) {
            if (!view?._size)
                continue;
            const [vw, vh] = view._size;
            view.actor.set_position(Math.round((W - vw) / 2), Math.round((H - vh) / 2));
        }

        // secondary bubble rides on the right of the island
        const bubble = this._bubble.actor;
        if (bo > 0.01 && !this._fsHidden) {
            const bs = IDLE_HEIGHT;
            bubble.show();
            bubble.set_size(bs, bs);
            const gap = Math.round(6 * bo + bx);
            const left = x + W + gap + bs > mon.x + mon.width; // near the right edge: ride on the left
            bubble.set_position(left ? x - gap - bs : x + W + gap, y + Math.round((H - bs) / 2));
            bubble.opacity = Math.round(255 * Math.min(1, bo));
            bubble.set_scale(0.4 + 0.6 * Math.min(1, bo), 0.4 + 0.6 * Math.min(1, bo));
        } else {
            bubble.hide();
        }
        this._mascot?.place(x, y, W, H, mon);
    }

    /** Centre of the idle pill for the free position (or while dragging). */
    _anchor() {
        if (this._drag?.active)
            return this._drag.anchor;
        if (this._settings.get_string('position') !== 'free')
            return null;
        const mon = this.monitor;
        if (!mon)
            return null;
        return [
            mon.x + this._settings.get_double('free-x') * mon.width,
            mon.y + this._settings.get_double('free-y') * mon.height,
        ];
    }

    _forceStyle() {
        this._lastStyle = '';
        this._applyFrame(this._springs.values());
    }

    setGlowColor(color) {
        this._glowColor = color;
        this._forceStyle();
    }

    // -------------------------------------------------------- state machine

    /** Re-measure the current view and animate towards its size. */
    relayout({immediate = false} = {}) {
        if (!this._view || this._destroyed)
            return;
        this._view._size = this._measure(this._view);
        let [w, h] = this._view._size;
        if (this._hovered() && !this._expanded) {
            w += HOVER_GROW_W;
            h += HOVER_GROW_H;
        }
        const glow = this._view === this._views.live && this._topActivity()?.glow && this._settings.get_boolean('media-glow') ? 1 : 0;
        const second = !this._expanded && !this._toast ? this._secondActivity() : null;
        this._springs.setTargets({w, h, glow, bo: second ? 1 : 0, bx: 0}, {immediate});
        this._applyFrame(this._springs.values()); // the tint follows tab and activity at once
    }

    _measure(view) {
        const actor = view.actor;
        const [, nw] = actor.get_preferred_width(-1);
        const [, nh] = actor.get_preferred_height(nw);
        return [Math.ceil(nw), Math.ceil(nh)];
    }

    _hovered() {
        return this.actor.hover || this._bubble.actor.hover;
    }

    /**
     * The cover's colour while music leads (its pill on top, or the Música tab
     * open), so the island takes the album's colour like the player's buttons.
     */
    _tintColor() {
        if (!this._settings.get_boolean('media-tint'))
            return null;
        const media = [...this._activities.values()].find(a => a.tab === 'media');
        if (!media?.accent)
            return null;
        if (this._expanded)
            return this._views.expanded.currentTab === 'media' ? media.accent : null;
        return !this._toast && this._topActivity() === media ? media.accent : null;
    }

    _topActivity() {
        let best = null;
        for (const a of this._activities.values()) {
            if (!best || a.priority > best.priority)
                best = a;
        }
        return best;
    }

    _secondActivity() {
        const top = this._topActivity();
        let best = null;
        for (const a of this._activities.values()) {
            if (a !== top && (!best || a.priority > best.priority))
                best = a;
        }
        return best;
    }

    _update({immediate = false} = {}) {
        if (this._destroyed)
            return;
        let next;
        if (this._expanded) {
            next = this._views.expanded;
        } else if (this._toast) {
            next = this._views.toast;
            next.setToast(this._toast);
        } else if (this._topActivity()) {
            next = this._views.live;
            next.setActivity(this._topActivity());
        } else {
            next = this._views.idle;
            next.sync();
        }
        const second = !this._expanded && !this._toast ? this._secondActivity() : null;
        this._bubble.setActivity(second);

        const live = this._view === this._views.live || next === this._views.live;
        this.setGlowColor(live ? this._topActivity()?.accent ?? null : null);

        if (next !== this._view)
            this._switchView(next, immediate);
        this.relayout({immediate});
        this._syncVisibility();
        if (this._mascot && (this._toast !== this._mascotToast || this._expanded !== this._mascotExpanded)) {
            this._mascotToast = this._toast;
            this._mascotExpanded = this._expanded;
            this._mascot.react(this._toast, {expanded: this._expanded});
        }
    }

    /** Act on the toast on screen (the mascot forwards its clicks here). */
    activateToast() {
        if (this._toast)
            this._onPrimary();
    }

    _switchView(next, immediate) {
        const prev = this._view;
        this._view = next;
        const animate = !immediate && St.Settings.get().enable_animations;
        if (prev) {
            prev.onHide?.();
            this._fading.add(prev);
            prev.actor.remove_all_transitions();
            const done = () => {
                this._fading.delete(prev);
                if (this._view !== prev)
                    prev.actor.hide();
            };
            if (animate) {
                prev.actor.ease({
                    opacity: 0, scale_x: 0.9, scale_y: 0.9,
                    duration: 140, mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                    onStopped: done,
                });
            } else {
                prev.actor.opacity = 0;
                done();
            }
        }
        this._fading.delete(next);
        next.actor.remove_all_transitions();
        next.actor.show();
        next.onShow?.();
        next._size = this._measure(next);
        if (animate) {
            next.actor.opacity = 0;
            next.actor.set_scale(0.92, 0.92);
            next.actor.ease({
                opacity: 255, scale_x: 1, scale_y: 1,
                delay: prev ? 70 : 0, duration: 260,
                mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            });
        } else {
            next.actor.opacity = 255;
            next.actor.set_scale(1, 1);
        }
    }

    // ------------------------------------------------------- activities ---

    /**
     * Register or replace a live activity.
     * spec: {priority, accent, glow, left(): actor, right(): actor, center?: string,
     *        bubble?(): actor, tab?, onClick?}
     */
    setActivity(id, spec) {
        spec.id = id;
        this._activities.set(id, spec);
        this._update();
    }

    removeActivity(id) {
        if (this._activities.delete(id))
            this._update();
    }

    /** True while a toast with this id is on screen or waiting in the queue. */
    hasToast(id) {
        return this._toast?.id === id || this._toastQueue.some(t => t.id === id);
    }

    hasActivity(id) {
        return this._activities.has(id);
    }

    // ----------------------------------------------------------- toasts ---

    /**
     * Show a transient toast.
     * t: {id?, kind: 'osd'|'banner', icon, title, subtitle, level, maxLevel,
     *     accent, duration, onActivate, tab, image}
     * Returns false when the island is not on screen, so callers can fall
     * back to the stock shell UI.
     */
    toast(t) {
        if (!this.onScreen)
            return false;
        t.duration ??= t.kind === 'osd' ? 1500 : 4000;
        // something waiting for an answer (Claude asking, a call): show it now
        if (this._expanded && t.sticky)
            this.collapse();
        if (this._expanded) {
            if (t.kind === 'osd')
                return true; // the user is looking at the island; a stale OSD later is noise
            this._toastQueue.push(t);
            return true;
        }
        if (this._toast && t.id && this._toast.id === t.id) {
            Object.assign(this._toast, t);
            this._views.toast.setToast(this._toast);
            if (!this._previewing)
                this._armToastTimer();
            if (!this._forceTimer)
                this._armForceTimer(); // a limit added by the update; an existing deadline is kept
            this.relayout();
            return true;
        }
        if (t.kind === 'osd' || !this._toast || (t.sticky && !this._toast.sticky)) {
            // OSD feedback must be instant and a question beats a plain notice
            if (this._toast && this._toast.kind !== 'osd')
                this._toastQueue.unshift(this._toast);
            this._showToast(t);
        } else {
            this._toastQueue = this._toastQueue.filter(q => !t.id || q.id !== t.id);
            // questions wait ahead of plain notices: answer one, the next appears
            const at = t.sticky ? this._toastQueue.findIndex(q => !q.sticky) : -1;
            if (at >= 0)
                this._toastQueue.splice(at, 0, t);
            else
                this._toastQueue.push(t);
        }
        return true;
    }

    _showToast(t) {
        this._clearPreview();
        this._toast = t;
        this._armToastTimer();
        this._armForceTimer();
        this._update();
    }

    /** t.forceAfter (ms): gone by then no matter what (hover, preview, sticky). */
    _armForceTimer() {
        if (this._forceTimer)
            GLib.source_remove(this._forceTimer);
        this._forceTimer = 0;
        const t = this._toast;
        if (!t?.forceAfter)
            return;
        this._forceTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, t.forceAfter, () => {
            this._forceTimer = 0;
            if (this._toast === t)
                this._nextToast();
            return GLib.SOURCE_REMOVE;
        });
    }

    _armToastTimer() {
        if (this._toastTimer)
            GLib.source_remove(this._toastTimer);
        this._toastTimer = 0;
        if (this._toast.sticky)
            return; // stays until answered or closed
        this._toastTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._toast.duration, () => {
            this._toastTimer = 0;
            if (this._hovered() && this._toast?.kind !== 'osd') {
                this._armToastTimer(); // keep it while the pointer rests on it
                return GLib.SOURCE_REMOVE;
            }
            this._nextToast();
            return GLib.SOURCE_REMOVE;
        });
    }

    _nextToast() {
        if (this._toastTimer) {
            GLib.source_remove(this._toastTimer);
            this._toastTimer = 0;
        }
        if (this._forceTimer) {
            GLib.source_remove(this._forceTimer);
            this._forceTimer = 0;
        }
        this._clearPreview();
        this._toast = null;
        const next = this._toastQueue.shift();
        if (next && !this._expanded)
            this._showToast(next);
        else
            this._update();
    }

    /** Dismiss `t` (default: the current toast), wherever it is. */
    dismissToast(t = null) {
        if (t && t !== this._toast) {
            this._toastQueue = this._toastQueue.filter(q => q !== t);
            return;
        }
        this._nextToast();
    }

    /** `t` changed in place (e.g. its queue position): redraw it if it is on screen. */
    refreshToast(t) {
        if (t !== this._toast || this._destroyed)
            return;
        this._views.toast.setToast(t);
        this.relayout();
    }

    /** Drop a toast by id, e.g. a question already answered elsewhere. */
    removeToast(id) {
        this._toastQueue = this._toastQueue.filter(q => q.id !== id);
        if (this._toast?.id === id)
            this._nextToast();
    }

    // --------------------------------------------------------- expansion ---

    /**
     * The tab an activity's icon opens on its own when the pointer rests on
     * it (the music cover → only the music part), or null.
     */
    /** What hovering the current toast does (the preview can be switched off). */
    _toastHoverPolicy() {
        return hoverPolicy(this._toast, {preview: this._settings.get_boolean('notification-hover-preview')});
    }

    _hoverSoloTab() {
        if (!this._settings.get_boolean('media-hover-solo'))
            return null;
        const spec = this._topActivity();
        if (this._view !== this._views.live || !spec?.hoverTab || !this._views.live.pointerOnLeft())
            return null;
        return this._settings.get_strv('tabs').includes(spec.hoverTab) ? spec.hoverTab : null;
    }

    expand(tab = null, {modal = true, solo = false} = {}) {
        if (this._destroyed)
            return;
        this._cancelTimers();
        this._clearPreview();
        if (this._toast) {
            if (this._toastTimer)
                GLib.source_remove(this._toastTimer);
            this._toastTimer = 0;
            if (this._toast.sticky)
                this._toastQueue.unshift(this._toast); // still unanswered: back after collapse
            this._toast = null;
        }
        this._views.expanded.setSolo(solo);
        this._views.expanded.selectTab(tab);
        if (!this._expanded) {
            this._expanded = true;
            this._update();
            this._springs.setTargets({}, {kick: {h: 260}});
        }
        if (modal)
            this._pushModal();
        this.emit('expanded-changed', true);
    }

    collapse() {
        if (!this._expanded)
            return;
        this._cancelTimers();
        this._popModal();
        this._expanded = false;
        this._views.expanded.setSolo(false);
        this.emit('expanded-changed', false);
        const next = this._toastQueue.shift();
        if (next)
            this._showToast(next);
        else
            this._update();
    }

    toggle(tab = null) {
        if (this._expanded && (!tab || this._views.expanded.currentTab === tab))
            this.collapse();
        else
            this.expand(tab);
    }

    _pushModal() {
        if (this._modalGrab)
            return;
        // GNOME 50: the grab always succeeds (Clutter.Grab lost get_seat_state()).
        // GNOME 46: it can fail while another grab is active; back off then.
        const grab = Main.pushModal(this.actor, {actionMode: Shell.ActionMode.POPUP});
        if (grab.get_seat_state && !(grab.get_seat_state() & Clutter.GrabState.KEYBOARD)) {
            Main.popModal(grab);
            return;
        }
        this._modalGrab = grab;
        try {
            // a click into a text field (the quick note) keeps its focus
            if (!this._editableFocused())
                this.actor.grab_key_focus();
            // with a grab, propagation starts at the grab actor, not the stage
            this._capturedId = this.actor.connect('captured-event', (actor, event) => this._onCapturedEvent(event));
        } catch (e) {
            console.error(`[ilha] modal: ${e.message}`);
            this._popModal(); // never leave the shell stuck in a modal
        }
    }

    _popModal() {
        if (this._capturedId) {
            this.actor.disconnect(this._capturedId);
            this._capturedId = 0;
        }
        if (!this._modalGrab)
            return;
        Main.popModal(this._modalGrab);
        this._modalGrab = null;
        const focus = global.stage.key_focus;
        if (focus && this.actor.contains(focus))
            global.stage.set_key_focus(null);
    }

    _onCapturedEvent(event) {
        const type = event.type();
        if (type === Clutter.EventType.BUTTON_PRESS || type === Clutter.EventType.TOUCH_BEGIN) {
            // Under a grab every event is routed to the grab actor, so decide by position.
            const [x, y] = event.get_coords();
            const inside = actor => {
                if (!actor.visible)
                    return false;
                const [ax, ay] = actor.get_transformed_position();
                const [aw, ah] = actor.get_transformed_size();
                return x >= ax && x < ax + aw && y >= ay && y < ay + ah;
            };
            if (!inside(this.actor) && !inside(this._bubble.actor)) {
                // the release of this press is still routed to us (implicit grab)
                this._swallowRelease = true;
                this.collapse();
                return Clutter.EVENT_STOP;
            }
        } else if (type === Clutter.EventType.KEY_PRESS) {
            return this._onKey(event);
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _onKey(event) {
        const sym = event.get_key_symbol();
        if (sym === Clutter.KEY_Escape) {
            this.collapse();
            return Clutter.EVENT_STOP;
        }
        // typing in a text field: digits, arrows and Tab belong to the text
        if (this._editableFocused())
            return Clutter.EVENT_PROPAGATE;
        if (!this._expanded)
            return Clutter.EVENT_PROPAGATE;
        return this._views.expanded.handleKey(event) ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;
    }

    /** True while an editable text inside the island has the keyboard. */
    _editableFocused() {
        const focus = global.stage.key_focus;
        return focus instanceof Clutter.Text && focus.editable && this.actor.contains(focus);
    }

    /** Pin an island opened by hover, e.g. when its text field takes the keyboard. */
    pinOpen() {
        if (!this._expanded || this._modalGrab || this._destroyed)
            return;
        this._cancelTimers();
        this._pushModal();
    }

    /** Keep the island open during an interaction (e.g. a slider drag). */
    hold(on) {
        this._holds = Math.max(0, this._holds + (on ? 1 : -1));
        if (!this._holds && this._expanded && !this._modalGrab && !this._hovered()) {
            this._cancelTimers();
            this._scheduleLeaveCollapse();
        }
    }

    /** Called by the extension once every service exists. */
    servicesReady() {
        for (const view of Object.values(this._views))
            view.bindServices?.();
        this._update();
    }

    /** Badges and dots changed (unread notifications, agents waiting). */
    refreshIndicators() {
        const unread = this.services.notifications?.unread ?? 0;
        this._views.expanded.setBadge('notifications', unread);
        if (this._view === this._views.idle)
            this._views.idle.sync();
    }

    // ------------------------------------------------------------- input ---

    _connectInput() {
        this.actor.connect('notify::hover', () => this._onHoverChanged());
        this._bubble.actor.connect('notify::hover', () => this._onHoverChanged());
        this.actor.connect('button-press-event', (a, event) => {
            this._swallowRelease = false;
            if (event.get_button() === 1 && !this._expanded) {
                this.actor.ease({scale_x: 0.96, scale_y: 0.96, duration: 90, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
                const [px, py] = event.get_coords();
                const [ax, ay] = this.actor.get_transformed_position();
                const [aw] = this.actor.get_transformed_size();
                const ih = IDLE_HEIGHT / 2;
                const mon = this.monitor;
                // the status icons in the idle pill open the controls straight away
                this._pressTab = this._view?.tabAt?.(px, py) ?? null;
                const bottom = mon && ay > mon.y + mon.height / 2;
                const [, ah] = this.actor.get_transformed_size();
                // offset from the pointer to the anchor (centre of the idle pill)
                this._drag = {
                    start: [px, py], active: false,
                    dx: ax + aw / 2 - px,
                    dy: (bottom ? ay + ah - ih : ay + ih) - py,
                };
            }
            return Clutter.EVENT_PROPAGATE;
        });
        // drag the island anywhere (the press keeps an implicit grab on us)
        this.actor.connect('motion-event', (a, event) => {
            const d = this._drag;
            if (!d || this._expanded)
                return Clutter.EVENT_PROPAGATE;
            if (!(event.get_state() & Clutter.ModifierType.BUTTON1_MASK)) {
                this._drag = null;
                return Clutter.EVENT_PROPAGATE;
            }
            const [px, py] = event.get_coords();
            if (!d.active && Math.hypot(px - d.start[0], py - d.start[1]) < 12)
                return Clutter.EVENT_PROPAGATE;
            d.active = true;
            d.anchor = [px + d.dx, py + d.dy];
            this._applyFrame(this._springs.values());
            return Clutter.EVENT_STOP;
        });
        this.actor.connect('button-release-event', (a, event) => this._onRelease(event));
        this.actor.connect('touch-event', (a, event) => {
            if (event.type() === Clutter.EventType.TOUCH_END && !this._expanded)
                this._onPrimary();
            return Clutter.EVENT_PROPAGATE;
        });
        this.actor.connect('scroll-event', (a, event) => this._onScroll(event));
        this.actor.connect('key-press-event', (a, event) => this._onKey(event));
    }

    _onHoverChanged() {
        if (this._destroyed)
            return;
        const hovered = this._hovered();
        if (!this._expanded)
            this.relayout();
        this._cancelTimers();
        if (!this._expanded && (this._previewing || this._toastHoverPolicy().preview)) {
            this._onToastHover(hovered);
            return;
        }
        if (hovered && !this._expanded && this._settings.get_boolean('expand-on-hover')) {
            this._hoverTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._settings.get_int('hover-delay'), () => {
                this._hoverTimer = 0;
                const [, , mods] = global.get_pointer();
                const pressed = mods & (Clutter.ModifierType.BUTTON1_MASK | Clutter.ModifierType.BUTTON3_MASK);
                // Whatever it shows, hovering opens the island on Início. The one
                // exception is a notice with buttons (Claude asking for permission):
                // opening would hide the buttons the pointer is heading for.
                const t = this._toast;
                const answerable = t && (t.actions?.length || t.choices);
                if (this._hovered() && !answerable && !pressed && !this._drag?.active) {
                    const solo = this._hoverSoloTab();
                    this.expand(solo ?? 'home', {modal: false, solo: Boolean(solo)});
                }
                return GLib.SOURCE_REMOVE;
            });
        } else if (!hovered && this._expanded && !this._modalGrab) {
            this._scheduleLeaveCollapse();
        }
    }

    /**
     * Notifications preview instead of opening the island: after hover-delay
     * the toast shows everything; leaving closes the preview and dismisses it
     * (a critical one stays). Brushing past before the delay changes nothing.
     */
    _onToastHover(hovered) {
        if (hovered && !this._previewing) {
            this._hoverTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._settings.get_int('hover-delay'), () => {
                this._hoverTimer = 0;
                if (this._hovered() && !this._expanded && this._toastHoverPolicy().preview && !this._drag?.active)
                    this._startPreview();
                return GLib.SOURCE_REMOVE;
            });
        } else if (!hovered && this._previewing) {
            const {dismissOnLeave} = this._toastHoverPolicy();
            this._clearPreview();
            if (dismissOnLeave) {
                this.dismissToast();
            } else {
                if (this._toast)
                    this._armToastTimer();
                this.relayout();
            }
        }
    }

    _startPreview() {
        this._previewing = true;
        if (this._toastTimer)
            GLib.source_remove(this._toastTimer);
        this._toastTimer = 0;
        this._views.toast.setPreview(true);
        this.relayout();
    }

    _clearPreview() {
        if (!this._previewing)
            return;
        this._previewing = false;
        this._views.toast.setPreview(false);
    }

    _scheduleLeaveCollapse() {
        this._leaveTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._settings.get_int('collapse-delay'), () => {
            this._leaveTimer = 0;
            const grab = global.stage.get_grab_actor?.();
            if (this._holds > 0 || (grab && this.actor.contains(grab))) {
                this._scheduleLeaveCollapse(); // a slider drag is in progress
                return GLib.SOURCE_REMOVE;
            }
            if (!this._hovered() && !this._modalGrab)
                this.collapse();
            return GLib.SOURCE_REMOVE;
        });
    }

    _cancelTimers() {
        if (this._hoverTimer)
            GLib.source_remove(this._hoverTimer);
        if (this._leaveTimer)
            GLib.source_remove(this._leaveTimer);
        this._hoverTimer = this._leaveTimer = 0;
    }

    _onRelease(event) {
        this.actor.ease({scale_x: 1, scale_y: 1, duration: 220, mode: Clutter.AnimationMode.EASE_OUT_BACK});
        const drag = this._drag;
        this._drag = null;
        if (drag?.active) {
            this._dropAt(drag.anchor);
            return Clutter.EVENT_STOP;
        }
        if (this._swallowRelease) {
            this._swallowRelease = false;
            return Clutter.EVENT_STOP;
        }
        const button = event.get_button();
        if (button === 1) {
            if (!this._expanded) {
                this._onPrimary();
            } else if (!this._modalGrab) {
                // opened by hover: a click pins it open until a click outside or Esc
                this._cancelTimers();
                this._pushModal();
            }
            return Clutter.EVENT_STOP;
        }
        if (button === 2) {
            this.services.media?.active?.playPause();
            return Clutter.EVENT_STOP;
        }
        if (button === 3) {
            if (this._settings.get_boolean('replace-date-menu')) {
                this.toggle('notifications');
            } else {
                if (this._expanded)
                    this.collapse();
                Main.panel.statusArea.dateMenu?.menu.toggle();
            }
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    /** Save a dragged position; near the top centre it snaps back into the panel. */
    _dropAt([ax, ay]) {
        const mon = this._monitorAt(ax, ay);
        if (!mon)
            return;
        if (mon.index !== this.monitorIndex) {
            // dropped on another screen: the island moves there for good
            const connector = mon.index === Main.layoutManager.primaryIndex ? '' : Island.connectorFor(mon.index);
            this._settings.set_string('monitor', connector);
        }
        const fx = Math.max(0, Math.min(1, (ax - mon.x) / mon.width));
        const fy = Math.max(0, Math.min(1, (ay - mon.y) / mon.height));
        const panelH = mon.index === Main.layoutManager.primaryIndex && Main.panel?.visible ? Main.panel.height : 0;
        if (Math.abs(ax - (mon.x + mon.width / 2)) < 140 && ay - mon.y < Math.max(panelH, 24) + 8) {
            this._settings.set_string('position', 'panel');
        } else {
            this._settings.set_double('free-x', fx);
            this._settings.set_double('free-y', fy);
            this._settings.set_string('position', 'free');
        }
        this.relayout();
    }

    /**
     * A click anywhere on the island opens it, on the tab that matches what
     * it is showing. Buttons inside a toast still do their own thing; an
     * unanswered question comes back when the island closes.
     */
    _onPrimary() {
        const pressTab = this._pressTab;
        this._pressTab = null;
        if (this._toast) {
            const t = this._toast;
            this._expandClicked(t.tab ?? (t.kind === 'osd' ? 'controls' : 'notifications'));
            return;
        }
        if (pressTab) {
            this._expandClicked(pressTab);
            return;
        }
        this._expandClicked(this._topActivity()?.tab ?? null);
    }

    onBubbleClicked(activity) {
        if (activity?.onClick)
            activity.onClick();
        else
            this._expandClicked(activity?.tab ?? null);
    }

    /**
     * A click on something with its own tab (music, timer, a notice, the
     * status icons) opens only that page, without the tab bar; a click on
     * the plain island opens it whole. Switched off: always whole.
     */
    _expandClicked(tab) {
        this.expand(tab, {solo: Boolean(tab) && this._settings.get_boolean('click-opens-solo')});
    }

    _onScroll(event) {
        if (this._expanded)
            return Clutter.EVENT_PROPAGATE;
        const dir = event.get_scroll_direction();
        let delta = 0;
        if (dir === Clutter.ScrollDirection.UP)
            delta = 1;
        else if (dir === Clutter.ScrollDirection.DOWN)
            delta = -1;
        else if (dir === Clutter.ScrollDirection.SMOOTH) {
            const [dx, dy] = event.get_scroll_delta();
            if (this._settings.get_boolean('touchpad-swipe-tracks')) {
                // two fingers sideways: one swipe changes one track
                this._swipe ??= new SwipeTracker();
                const finished = (event.get_scroll_finish_flags?.() ?? 0) !== 0;
                const {horizontal, action} = this._swipe.feed(dx, dy, event.get_time(), finished);
                if (horizontal) {
                    if (action === 'next')
                        this.services.media?.active?.next();
                    else if (action === 'previous')
                        this.services.media?.active?.previous();
                    return Clutter.EVENT_STOP;
                }
            }
            this._smoothAcc = (this._smoothAcc ?? 0) - dy;
            if (Math.abs(this._smoothAcc) >= 1) {
                delta = Math.sign(this._smoothAcc);
                this._smoothAcc = 0;
            }
        }
        if (!delta)
            return Clutter.EVENT_STOP;
        const action = this._settings.get_string('scroll-action');
        if (action === 'volume')
            this.services.audio?.nudgeVolume(delta * 0.05);
        else if (action === 'tracks')
            delta > 0 ? this.services.media?.active?.next() : this.services.media?.active?.previous();
        return Clutter.EVENT_STOP;
    }

    // ----------------------------------------------------------- cleanup ---

    destroy() {
        this._destroyed = true;
        this._cancelTimers();
        this._popModal();
        if (this._toastTimer)
            GLib.source_remove(this._toastTimer);
        if (this._forceTimer)
            GLib.source_remove(this._forceTimer);
        if (this._startupId)
            GLib.source_remove(this._startupId);
        this._settings.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        Main.panel.disconnectObject(this);
        global.display.disconnectObject(this);
        St.Settings.get().disconnectObject(this);
        this._springs.destroy();
        for (const view of Object.values(this._views))
            view.destroy?.();
        this._bubble.destroy();
        this._mascot?.destroy();
        this._mascot = null;
        this.actor.destroy();
        this._activities.clear();
        this._toastQueue = [];
    }
}
