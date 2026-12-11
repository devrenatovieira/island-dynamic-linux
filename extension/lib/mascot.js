// SPDX-License-Identifier: GPL-3.0-or-later
// The island's mascot. By default Grumete, the little pirate: an original
// character drawn with Cairo that hops out next to the island whenever
// something arrives and reacts to it: chatty for notices, worried and waving
// when something needs you, jumping for joy when a job is done. The user can
// pick another character from characters/ or their own picture instead; those
// act out the same moods with motion. Click it to open what it announces.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {parseManifest, resolveCharacter} from './profile.js';
import {hexToRgb} from './utils.js';

const CHAR_DIR = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_child('characters');

const SIZE_W = 86;
const SIZE_H = 106;
const GAP = 4;
const LINGER_MS = 1400; // stays a moment after the notice goes, then dives back

const C = {
    outline: '#2b1d1a',
    skin: '#f7c9a1',
    skinShade: '#e9a97f',
    cheek: '#ff7b7b',
    hat: '#1f2b4d',
    hatShade: '#16203a',
    gold: '#f2b84b',
    hair: '#7a3f22',
    shirt: '#ffffff',
    stripe: '#2f6fd6',
    eye: '#ffffff',
    pupil: '#22180f',
    mouth: '#7a2230',
    tongue: '#ff7f8f',
    bandana: '#e2423b',
};

function src(cr, hex, alpha = 1) {
    const [r, g, b] = hexToRgb(hex);
    cr.setSourceRGBA(r / 255, g / 255, b / 255, alpha);
}

function ellipse(cr, cx, cy, rx, ry) {
    cr.save();
    cr.translate(cx, cy);
    cr.scale(rx, ry);
    cr.arc(0, 0, 1, 0, 2 * Math.PI);
    cr.restore();
}

/** Decide how Grumete feels about a toast. */
export function moodFor(t) {
    if (!t || t.kind === 'osd')
        return null;
    if (t.mood)
        return t.mood;
    if (t.sticky || t.choices || t.actions?.some(a => a.style === 'danger'))
        return 'alert';
    if (t.accent === '#ff453a')
        return 'alert';
    return 'talk';
}

const PirateArea = GObject.registerClass(
class PirateArea extends St.DrawingArea {
    _init() {
        super._init({width: SIZE_W, height: SIZE_H, reactive: true, track_hover: true});
        this.mood = 'talk';
        this._t = 0;
        this._moodStart = 0;
        this._tick = 0;
        this._start = GLib.get_monotonic_time();
        this.connect('repaint', area => {
            const cr = area.get_context();
            const [w, h] = area.get_surface_size();
            try {
                this._draw(cr, w, h);
            } finally {
                cr.$dispose();
            }
        });
        this.connect('notify::mapped', () => this._sync());
        this.connect('destroy', () => this._stop());
    }

    setMood(mood) {
        if (mood === this.mood)
            return;
        this.mood = mood;
        this._moodStart = this._t;
        this.queue_repaint();
    }

    _sync() {
        if (this.mapped)
            this._run();
        else
            this._stop();
    }

    _run() {
        if (this._tick)
            return;
        this._tick = GLib.timeout_add(GLib.PRIORITY_DEFAULT_IDLE, 33, () => {
            this._t = (GLib.get_monotonic_time() - this._start) / 1e6;
            this.queue_repaint();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stop() {
        if (this._tick)
            GLib.source_remove(this._tick);
        this._tick = 0;
    }

    // -------------------------------------------------------------- draw ---

    _draw(cr, w, h) {
        const t = this._t;
        const since = t - this._moodStart;
        const mood = this.mood;
        // 100 x 124 design units: the top 12 are headroom for jumps
        const s = Math.min(w / 100, h / 124);
        cr.translate((w - 100 * s) / 2, h - 112 * s);
        cr.scale(s, s);

        // body motion per mood
        let dx = 0, dy = Math.sin(t * 2.4) * 1.6, tilt = Math.sin(t * 1.3) * 0.03;
        let squash = 1;
        if (mood === 'happy') {
            const j = Math.abs(Math.sin(t * 5.2));
            dy = -j * 9;
            squash = 1 + (1 - j) * 0.06;
            tilt = Math.sin(t * 5.2) * 0.05;
        } else if (mood === 'alert') {
            const burst = (since % 2.2) < 0.55;
            dx = burst ? Math.sin(t * 38) * 1.6 : 0;
            dy = Math.sin(t * 3.4) * 1.2;
        } else if (mood === 'talk') {
            dy = Math.sin(t * 3) * 1.8;
            tilt = Math.sin(t * 1.7) * 0.05;
        }

        // ground shadow
        src(cr, '#000000', 0.22 - Math.min(0.12, -dy * 0.01));
        ellipse(cr, 50, 108, 24 + dy * 0.6, 3.5);
        cr.fill();

        cr.save();
        cr.translate(50 + dx, 106 + dy);
        cr.rotate(tilt);
        cr.scale(1 / squash, squash);
        cr.translate(-50, -106);

        this._drawArms(cr, t, since, mood, 'back');
        this._drawBody(cr);
        this._drawArms(cr, t, since, mood, 'front');
        this._drawHead(cr, t, since, mood);
        cr.restore();

        if (mood === 'alert')
            this._drawBadge(cr, t, '!', '#ff9f0a');
        else if (mood === 'happy')
            this._drawSparkles(cr, t);
    }

    _drawBody(cr) {
        // striped shirt
        cr.save();
        ellipse(cr, 50, 94, 21, 14);
        cr.clip();
        src(cr, C.shirt);
        cr.paint();
        src(cr, C.stripe);
        for (let y = 82; y < 110; y += 6) {
            cr.rectangle(20, y, 60, 3);
            cr.fill();
        }
        cr.restore();
        ellipse(cr, 50, 94, 21, 14);
        src(cr, C.outline);
        cr.setLineWidth(2.2);
        cr.stroke();
        // belt
        src(cr, C.outline);
        cr.rectangle(31, 100, 38, 3.4);
        cr.fill();
        src(cr, C.gold);
        cr.rectangle(47, 99.2, 6, 5);
        cr.fill();
    }

    _arm(cr, sx, sy, angle, len) {
        const ex = sx + Math.cos(angle) * len;
        const ey = sy + Math.sin(angle) * len;
        cr.setLineCap(1); // ROUND
        src(cr, C.outline);
        cr.setLineWidth(8.4);
        cr.moveTo(sx, sy);
        cr.lineTo(ex, ey);
        cr.stroke();
        src(cr, C.shirt);
        cr.setLineWidth(5.6);
        cr.moveTo(sx, sy);
        cr.lineTo(ex, ey);
        cr.stroke();
        // hand
        ellipse(cr, ex, ey, 4.4, 4.4);
        src(cr, C.skin);
        cr.fillPreserve();
        src(cr, C.outline);
        cr.setLineWidth(1.8);
        cr.stroke();
    }

    _drawArms(cr, t, since, mood, layer) {
        // left arm rests, right arm does the talking
        if (layer === 'back') {
            const a = mood === 'happy' ? -2.2 + Math.sin(t * 5.2) * 0.25 : 2.1 + Math.sin(t * 2.4) * 0.06;
            this._arm(cr, 33, 88, a, 13);
            return;
        }
        let a;
        if (mood === 'alert')
            a = -1.05 + Math.sin(t * 9) * 0.55; // waving: over here!
        else if (mood === 'happy')
            a = -0.95 - Math.sin(t * 5.2) * 0.25;
        else if (mood === 'talk')
            a = 0.35 + Math.sin(t * 4.2) * 0.45; // gesturing
        else
            a = 1.05 + Math.sin(t * 2.4) * 0.06;
        this._arm(cr, 67, 88, a, 13);
    }

    _drawHead(cr, t, since, mood) {
        const hx = 50, hy = 58;
        // hair tufts peeking from under the hat
        src(cr, C.hair);
        for (const [x, y, r] of [[28, 54, 6], [72, 54, 6], [32, 47, 5], [68, 47, 5]]) {
            ellipse(cr, x, y, r, r * 1.2);
            cr.fill();
        }
        // face
        ellipse(cr, hx, hy, 23, 22);
        src(cr, C.skin);
        cr.fillPreserve();
        src(cr, C.outline);
        cr.setLineWidth(2.2);
        cr.stroke();
        // ears + gold hoop earring
        for (const side of [-1, 1]) {
            ellipse(cr, hx + side * 23, hy + 3, 4, 5);
            src(cr, C.skin);
            cr.fillPreserve();
            src(cr, C.outline);
            cr.setLineWidth(1.8);
            cr.stroke();
        }
        src(cr, C.gold);
        cr.setLineWidth(1.8);
        cr.arc(hx - 23, hy + 10, 3, 0, 2 * Math.PI);
        cr.stroke();
        // cheeks
        src(cr, C.cheek, mood === 'alert' ? 0.2 : 0.38);
        ellipse(cr, hx - 13, hy + 8, 4.6, 3);
        cr.fill();
        ellipse(cr, hx + 13, hy + 8, 4.6, 3);
        cr.fill();

        this._drawEyes(cr, t, since, mood, hx, hy);
        this._drawMouth(cr, t, mood, hx, hy);
        this._drawHat(cr, t, mood, hx);
    }

    _drawEyes(cr, t, since, mood, hx, hy) {
        const ey = hy - 1;
        if (mood === 'happy') {
            // ^ ^
            src(cr, C.outline);
            cr.setLineWidth(2.6);
            cr.setLineCap(1);
            for (const side of [-1, 1]) {
                const x = hx + side * 9;
                cr.moveTo(x - 5, ey + 2);
                cr.curveTo(x - 3, ey - 5, x + 3, ey - 5, x + 5, ey + 2);
                cr.stroke();
            }
            return;
        }
        // blink every few seconds (double blink now and then)
        const cycle = t % 3.7;
        const blink = cycle < 0.12 || (Math.floor(t / 3.7) % 3 === 0 && cycle > 0.24 && cycle < 0.34);
        const open = blink ? 0.12 : 1;
        const ry = (mood === 'alert' ? 6.8 : 6) * open;
        const rx = mood === 'alert' ? 5.4 : 5;
        // look around while talking, look at the notice when alert
        const lookX = mood === 'alert' ? 1.6 : Math.sin(t * 0.9) * 1.6;
        const lookY = mood === 'alert' ? -1.4 : Math.cos(t * 0.7) * 0.8;
        for (const side of [-1, 1]) {
            const x = hx + side * 9;
            ellipse(cr, x, ey, rx, Math.max(0.8, ry));
            src(cr, C.eye);
            cr.fillPreserve();
            src(cr, C.outline);
            cr.setLineWidth(1.6);
            cr.stroke();
            if (!blink) {
                src(cr, C.pupil);
                ellipse(cr, x + lookX, ey + lookY + 0.5, 3, 3.4);
                cr.fill();
                src(cr, '#ffffff');
                ellipse(cr, x + lookX + 1.1, ey + lookY - 0.9, 1.1, 1.1);
                cr.fill();
            }
        }
        if (mood === 'alert') {
            // worried brows
            src(cr, C.hair);
            cr.setLineWidth(2.4);
            cr.setLineCap(1);
            cr.moveTo(hx - 14, ey - 9);
            cr.lineTo(hx - 5, ey - 11.5);
            cr.stroke();
            cr.moveTo(hx + 14, ey - 9);
            cr.lineTo(hx + 5, ey - 11.5);
            cr.stroke();
        }
    }

    _drawMouth(cr, t, mood, hx, hy) {
        const my = hy + 11;
        src(cr, C.outline);
        cr.setLineWidth(2);
        cr.setLineCap(1);
        if (mood === 'happy') {
            // big open grin
            cr.moveTo(hx - 8, my - 2);
            cr.curveTo(hx - 6, my + 8, hx + 6, my + 8, hx + 8, my - 2);
            cr.closePath();
            src(cr, C.mouth);
            cr.fillPreserve();
            src(cr, C.outline);
            cr.stroke();
            src(cr, C.tongue);
            ellipse(cr, hx, my + 3.6, 3.6, 1.8);
            cr.fill();
            return;
        }
        if (mood === 'alert') {
            ellipse(cr, hx, my + 1, 3, 3.6 + Math.sin(t * 6) * 0.6);
            src(cr, C.mouth);
            cr.fillPreserve();
            src(cr, C.outline);
            cr.stroke();
            return;
        }
        if (mood === 'talk') {
            // chatter: syllables with little pauses
            const syl = Math.max(0, Math.sin(t * 13)) * (Math.sin(t * 2.1) > -0.4 ? 1 : 0.15);
            const open = 1 + syl * 4.4;
            ellipse(cr, hx, my + 1, 5 + syl, open);
            src(cr, C.mouth);
            cr.fillPreserve();
            src(cr, C.outline);
            cr.stroke();
            return;
        }
        cr.moveTo(hx - 6, my);
        cr.curveTo(hx - 3, my + 4, hx + 3, my + 4, hx + 6, my);
        cr.stroke();
    }

    _drawHat(cr, t, mood, hx) {
        const bob = mood === 'happy' ? -Math.abs(Math.sin(t * 5.2)) * 2.5 : 0;
        cr.save();
        cr.translate(0, bob);
        // red bandana band under the hat
        src(cr, C.bandana);
        cr.moveTo(hx - 22, 44);
        cr.curveTo(hx - 10, 49, hx + 10, 49, hx + 22, 44);
        cr.lineTo(hx + 21, 40);
        cr.curveTo(hx + 10, 44, hx - 10, 44, hx - 21, 40);
        cr.closePath();
        cr.fill();
        // tricorn
        cr.moveTo(hx - 34, 40);
        cr.curveTo(hx - 26, 22, hx - 14, 14, hx, 12);
        cr.curveTo(hx + 14, 14, hx + 26, 22, hx + 34, 40);
        cr.curveTo(hx + 18, 33, hx - 18, 33, hx - 34, 40);
        cr.closePath();
        src(cr, C.hat);
        cr.fillPreserve();
        src(cr, C.outline);
        cr.setLineWidth(2.2);
        cr.stroke();
        // brim shade
        src(cr, C.hatShade);
        cr.moveTo(hx - 30, 37);
        cr.curveTo(hx - 16, 30, hx + 16, 30, hx + 30, 37);
        cr.curveTo(hx + 16, 33.5, hx - 16, 33.5, hx - 30, 37);
        cr.fill();
        // gold trim
        src(cr, C.gold);
        cr.setLineWidth(2.2);
        cr.moveTo(hx - 32, 39);
        cr.curveTo(hx - 18, 31.5, hx + 18, 31.5, hx + 32, 39);
        cr.stroke();
        // little anchor emblem
        src(cr, C.gold);
        cr.setLineWidth(1.6);
        cr.arc(hx, 19.5, 1.8, 0, 2 * Math.PI);
        cr.stroke();
        cr.moveTo(hx, 21.3);
        cr.lineTo(hx, 28);
        cr.stroke();
        cr.moveTo(hx - 3, 23.5);
        cr.lineTo(hx + 3, 23.5);
        cr.stroke();
        cr.arc(hx, 24.5, 4, 0.2 * Math.PI, 0.8 * Math.PI);
        cr.stroke();
        cr.restore();
    }

    _drawBadge(cr, t, text, color) {
        const pop = 1 + Math.max(0, Math.sin(t * 6)) * 0.12;
        const x = 88, y = 14, r = 9 * pop;
        ellipse(cr, x, y, r, r);
        src(cr, color);
        cr.fillPreserve();
        src(cr, C.outline);
        cr.setLineWidth(1.8);
        cr.stroke();
        src(cr, '#ffffff');
        cr.setLineWidth(3);
        cr.setLineCap(1);
        cr.moveTo(x, y - 4.5 * pop);
        cr.lineTo(x, y + 0.8 * pop);
        cr.stroke();
        ellipse(cr, x, y + 4.4 * pop, 1.6, 1.6);
        cr.fill();
    }

    _drawSparkles(cr, t) {
        for (const [x, y, ph] of [[12, 22, 0], [90, 30, 1.7], [84, 8, 3.1]]) {
            const k = (Math.sin(t * 4 + ph) + 1) / 2;
            const r = 2 + k * 3.4;
            src(cr, C.gold, 0.4 + 0.6 * k);
            cr.moveTo(x, y - r);
            cr.curveTo(x, y, x, y, x + r, y);
            cr.curveTo(x, y, x, y, x, y + r);
            cr.curveTo(x, y, x, y, x - r, y);
            cr.curveTo(x, y, x, y, x, y - r);
            cr.fill();
        }
    }
});

/** A picture (SVG/PNG) that acts out the moods with motion. */
const ImageCharacter = GObject.registerClass(
class ImageCharacter extends St.Widget {
    _init(path) {
        super._init({width: SIZE_W, height: SIZE_H, layout_manager: new Clutter.BinLayout()});
        this._icon = new St.Icon({
            gicon: new Gio.FileIcon({file: Gio.File.new_for_path(path)}),
            icon_size: 72,
            x_expand: true, y_expand: true,
            x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.END,
        });
        this._icon.set_pivot_point(0.5, 1);
        this.add_child(this._icon);
        this.mood = 'talk';
        this._t = 0;
        this._moodStart = 0;
        this._tick = 0;
        this._start = GLib.get_monotonic_time();
        this.connect('notify::mapped', () => (this.mapped ? this._run() : this._stop()));
        this.connect('destroy', () => this._stop());
    }

    setMood(mood) {
        if (mood === this.mood)
            return;
        this.mood = mood;
        this._moodStart = this._t;
    }

    _run() {
        if (this._tick)
            return;
        this._tick = GLib.timeout_add(GLib.PRIORITY_DEFAULT_IDLE, 33, () => {
            this._t = (GLib.get_monotonic_time() - this._start) / 1e6;
            this._pose();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stop() {
        if (this._tick)
            GLib.source_remove(this._tick);
        this._tick = 0;
    }

    _pose() {
        const t = this._t;
        const since = t - this._moodStart;
        let rot = 0, dx = 0, dy = 0, scale = 1 + Math.sin(t * 2.4) * 0.03; // idle: breathing
        if (this.mood === 'talk') {
            rot = Math.sin(t * 4) * 4;
            dy = -Math.abs(Math.sin(t * 6)) * 2;
        } else if (this.mood === 'alert') {
            dx = Math.sin(t * (since < 0.8 ? 32 : 9)) * (since < 0.8 ? 3 : 1.5);
            rot = Math.sin(t * 9) * 2;
        } else if (this.mood === 'happy') {
            const hop = Math.abs(Math.sin(t * 5));
            dy = -hop * 10;
            scale = 1 + hop * 0.12;
        }
        const i = this._icon;
        i.rotation_angle_z = rot;
        i.translation_x = dx;
        i.translation_y = dy;
        i.set_scale(scale, scale);
    }
});

export class Mascot {
    constructor(island, settings) {
        this._island = island;
        this._settings = settings;
        this._shown = false;
        this._hideId = 0;
        this._rect = null;

        // a fixed frame that owns position, pop-in and clicks; the body inside swaps live
        this.actor = new St.Widget({
            width: SIZE_W, height: SIZE_H, reactive: true, track_hover: true,
            layout_manager: new Clutter.BinLayout(),
        });
        this.body = null;
        this._rebuildBody();
        this.actor.set_pivot_point(0.5, 1);
        this.actor.opacity = 0;
        this.actor.hide();
        this.actor.connect('button-release-event', () => {
            island.activateToast();
            return Clutter.EVENT_STOP;
        });
        Main.layoutManager.addTopChrome(this.actor, {trackFullscreen: false});
        settings.connectObject(
            'changed::enable-mascot', () => {
                if (!this.enabled)
                    this._hide(true);
            },
            'changed::character', () => this._rebuildBody(),
            'changed::character-image', () => this._rebuildBody(), this);
    }

    /** Grumete or a picture, as the settings say; anything broken falls back to Grumete. */
    _rebuildBody() {
        let manifest = [];
        try {
            const [, bytes] = CHAR_DIR.get_child('characters.json').load_contents(null);
            manifest = parseManifest(new TextDecoder().decode(bytes));
        } catch (e) {
            console.warn(`[ilha] personagens: ${e.message}`);
        }
        const choice = resolveCharacter(
            this._settings.get_string('character'), this._settings.get_string('character-image'),
            manifest, CHAR_DIR.get_path(), p => GLib.file_test(p, GLib.FileTest.EXISTS));
        const mood = this.body?.mood ?? 'talk';
        this.body?.destroy();
        this.body = choice.type === 'image' ? new ImageCharacter(choice.path) : new PirateArea();
        this.body.setMood(mood);
        this.actor.add_child(this.body);
    }

    get enabled() {
        return this._settings.get_boolean('enable-mascot');
    }

    /** Called by the island whenever the toast changes. */
    react(toast, {expanded = false} = {}) {
        const mood = expanded ? null : moodFor(toast);
        if (!mood || !this.enabled) {
            this._scheduleHide();
            return;
        }
        if (this._hideId) {
            GLib.source_remove(this._hideId);
            this._hideId = 0;
        }
        this.body.setMood(mood);
        if (!this._shown)
            this._popIn();
        else if (mood === 'alert' || mood === 'happy')
            this._hop();
    }

    /** Follow the island's frame: sit beside it, on the side with room. */
    place(x, y, w, h, mon) {
        this._rect = {x, y, w, h, mon};
        if (!this._shown)
            return;
        // left of the island unless it is against the left edge
        const onRight = x - mon.x < SIZE_W + GAP + 4;
        const ax = onRight ? x + w + GAP : x - SIZE_W - GAP;
        const top = y < mon.y + mon.height / 2;
        // stand with his feet at the island's bottom edge (top half) or top edge
        let ay = top ? y + Math.min(h, 56) - SIZE_H + 14 : y + h - SIZE_H;
        ay = Math.max(mon.y, Math.min(ay, mon.y + mon.height - SIZE_H));
        this.actor.set_position(Math.round(ax), Math.round(ay));
    }

    _popIn() {
        this._shown = true;
        if (this._rect) {
            const {x, y, w, h, mon} = this._rect;
            this.place(x, y, w, h, mon);
        }
        const a = this.actor;
        a.remove_all_transitions();
        a.show();
        a.opacity = 0;
        a.set_scale(0.2, 0.2);
        a.translation_y = 18;
        a.ease({
            opacity: 255, scale_x: 1, scale_y: 1, translation_y: 0,
            duration: 420, mode: Clutter.AnimationMode.EASE_OUT_BACK,
        });
    }

    _hop() {
        const a = this.actor;
        a.ease({
            translation_y: -8, duration: 140, mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => a.ease({translation_y: 0, duration: 260, mode: Clutter.AnimationMode.EASE_OUT_BOUNCE}),
        });
    }

    _scheduleHide() {
        if (!this._shown || this._hideId)
            return;
        this.body.setMood('idle');
        this._hideId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, LINGER_MS, () => {
            this._hideId = 0;
            this._hide();
            return GLib.SOURCE_REMOVE;
        });
    }

    _hide(now = false) {
        if (this._hideId) {
            GLib.source_remove(this._hideId);
            this._hideId = 0;
        }
        if (!this._shown)
            return;
        this._shown = false;
        const a = this.actor;
        a.remove_all_transitions();
        if (now) {
            a.hide();
            return;
        }
        a.ease({
            opacity: 0, scale_x: 0.3, scale_y: 0.3, translation_y: 14,
            duration: 260, mode: Clutter.AnimationMode.EASE_IN_BACK,
            onComplete: () => {
                if (!this._shown)
                    a.hide();
            },
        });
    }

    destroy() {
        if (this._hideId)
            GLib.source_remove(this._hideId);
        this._settings.disconnectObject(this);
        Main.layoutManager.removeChrome(this.actor);
        this.actor.destroy();
    }
}
