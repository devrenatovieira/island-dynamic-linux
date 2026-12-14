// SPDX-License-Identifier: GPL-3.0-or-later
import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

import {label, makeIcon} from '../lib/utils.js';
import {Marquee} from '../lib/widgets.js';

export function card(styleClass = '', vertical = true) {
    return new St.BoxLayout({vertical, style_class: `dil-card ${styleClass}`.trim(), x_expand: true});
}

export function row(styleClass = '') {
    return new St.BoxLayout({style_class: `dil-row ${styleClass}`.trim(), x_expand: true});
}

export function section(text) {
    return label(text, 'dil-section-title');
}

export function emptyState(icon, title, subtitle = '') {
    const box = new St.BoxLayout({vertical: true, style_class: 'dil-empty', x_expand: true, x_align: Clutter.ActorAlign.CENTER});
    const i = makeIcon(icon, 30, 'dil-empty-icon');
    i.x_align = Clutter.ActorAlign.CENTER;
    box.add_child(i);
    const t = label(title, 'dil-empty-title');
    t.x_align = Clutter.ActorAlign.CENTER;
    box.add_child(t);
    if (subtitle) {
        const s = label(subtitle, 'dil-empty-subtitle', {lines: 2});
        s.x_align = Clutter.ActorAlign.CENTER;
        box.add_child(s);
    }
    return box;
}

/** A pill button with an optional icon. */
export function pill(text, {icon = null, onClick = null, styleClass = ''} = {}) {
    const box = new St.BoxLayout({style_class: 'dil-pill-content'});
    if (icon)
        box.add_child(makeIcon(icon, 14));
    if (text)
        box.add_child(label(text, 'dil-pill-label', {ellipsize: false}));
    const b = new St.Button({style_class: `dil-pill ${styleClass}`.trim(), child: box, can_focus: true});
    if (onClick)
        b.connect('clicked', () => onClick(b));
    return b;
}

/** A clickable list row: icon, title/subtitle, trailing widget. */
export function listRow({icon = null, iconActor = null, title = '', subtitle = '', trailing = null, onClick = null, styleClass = '', marquee = false} = {}) {
    const box = new St.BoxLayout({style_class: 'dil-list-row-content', x_expand: true});
    if (iconActor)
        box.add_child(iconActor);
    else if (icon)
        box.add_child(makeIcon(icon, 18, 'dil-list-row-icon'));
    const text = new St.BoxLayout({vertical: true, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
    text.add_child(marquee ? new Marquee({text: title, styleClass: 'dil-list-row-title'}) : label(title, 'dil-list-row-title'));
    if (subtitle)
        text.add_child(label(subtitle, 'dil-list-row-subtitle'));
    box.add_child(text);
    if (trailing)
        box.add_child(trailing);
    const b = new St.Button({style_class: `dil-list-row ${styleClass}`.trim(), child: box, x_expand: true, can_focus: true});
    if (onClick)
        b.connect('clicked', () => onClick(b));
    return b;
}

/** Shell slider that keeps the island open while dragging. */
export function slider(island, value, onChange, accent = null) {
    const s = new Slider(value);
    s.x_expand = true;
    s.add_style_class_name('dil-slider');
    if (accent)
        s.set_style(`-barlevel-active-background-color: ${accent};`);
    s.connect('drag-begin', () => island.hold(true));
    s.connect('drag-end', () => island.hold(false));
    s.connect('notify::value', () => {
        if (!s._dilSyncing)
            onChange(s.value);
    });
    // a value set off stage waits for the slider to show (see setSliderValue)
    s.connect('notify::mapped', () => {
        if (s.mapped && s._dilPending !== undefined) {
            const v = s._dilPending;
            s._dilPending = undefined;
            setSliderValue(s, v);
        }
    });
    return s;
}

export function setSliderValue(s, v) {
    // the shell's BarLevel repaints right away and reads colours that exist only
    // once it has a style: hidden or off stage (shutdown) that throws in the paint
    if (!s.mapped) {
        s._dilPending = v;
        return;
    }
    s._dilPending = undefined;
    s._dilSyncing = true;
    s.value = v;
    s._dilSyncing = false;
}

export function scroll(child, maxHeight = 360) {
    const sv = new St.ScrollView({
        style_class: 'dil-scroll',
        hscrollbar_policy: St.PolicyType.NEVER,
        vscrollbar_policy: St.PolicyType.AUTOMATIC,
        overlay_scrollbars: true,
        x_expand: true,
    });
    sv.set_style(`max-height: ${maxHeight}px;`);
    sv.set_child(child);
    return sv;
}
