// SPDX-License-Identifier: GPL-3.0-or-later
// Toasts: a slim OSD (icon + level) or a banner (icon, title, body) that can
// carry a code snippet, action buttons and a list of choices. Banners with
// actions are how notifications with buttons and Claude's permission prompts
// and questions are answered right from the island.

import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {_} from '../lib/i18n.js';
import {LevelBar, iconButton} from '../lib/widgets.js';
import {label, rgba, toGicon} from '../lib/utils.js';

export class ToastView {
    constructor(island) {
        this._island = island;
        this._toast = null;
        this.actor = new St.BoxLayout({vertical: true, style_class: 'dil-toast', y_align: Clutter.ActorAlign.CENTER});

        this._row = new St.BoxLayout({style_class: 'dil-toast-row'});
        this._iconBin = new St.Bin({style_class: 'dil-toast-icon', y_align: Clutter.ActorAlign.CENTER});
        this._icon = new St.Icon({icon_size: 20});
        this._iconBin.set_child(this._icon);

        this._text = new St.BoxLayout({vertical: true, x_expand: true, y_align: Clutter.ActorAlign.CENTER, style_class: 'dil-toast-text'});
        this._title = label('', 'dil-toast-title');
        this._subtitle = label('', 'dil-toast-subtitle', {lines: 3});
        // the body scrolls when a previewed notification is very long
        const subBox = new St.BoxLayout({vertical: true, x_expand: true});
        subBox.add_child(this._subtitle);
        this._subScroll = new St.ScrollView({
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.NEVER,
            overlay_scrollbars: true,
            x_expand: true,
        });
        this._subScroll.set_child(subBox);
        this._preview = false;
        this._text.add_child(this._title);
        this._text.add_child(this._subScroll);

        this._bar = new LevelBar({width: 150, height: 6});
        this._value = label('', 'dil-toast-value', {ellipsize: false});
        this._accessory = new St.Bin({y_align: Clutter.ActorAlign.CENTER});
        this._close = iconButton('window-close-symbolic', {
            size: 12, styleClass: 'dil-icon-button dil-toast-close',
            onClick: () => this._dismiss(), accessibleName: _('Fechar'),
        });
        this._close.y_align = Clutter.ActorAlign.START;

        this._row.add_child(this._iconBin);
        this._row.add_child(this._text);
        this._row.add_child(this._bar);
        this._row.add_child(this._value);
        this._row.add_child(this._accessory);
        this._row.add_child(this._close);
        this.actor.add_child(this._row);

        this._detail = new St.Label({style_class: 'dil-toast-detail', x_expand: true});
        this._detail.clutter_text.line_wrap = true;
        this._detail.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        this._detail.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this.actor.add_child(this._detail);

        this._choices = new St.BoxLayout({vertical: true, style_class: 'dil-toast-choices'});
        this.actor.add_child(this._choices);
        this._actions = new St.BoxLayout({style_class: 'dil-toast-actions', x_expand: true});
        this.actor.add_child(this._actions);
    }

    _dismiss() {
        const t = this._toast;
        try {
            t?.onClose?.();
        } finally {
            this._island.dismissToast(t);
        }
    }

    _finish(t, keepOpen) {
        if (!keepOpen && this._toast === t)
            this._island.dismissToast(t);
    }

    setToast(t) {
        this._toast = t;
        const accent = t.accent ?? this._island.accent;
        const osd = t.kind === 'osd';
        const rich = Boolean(t.actions?.length || t.choices || t.detail);
        this.actor.style_class = osd ? 'dil-toast dil-toast-osd'
            : rich ? 'dil-toast dil-toast-banner dil-toast-rich' : 'dil-toast dil-toast-banner';

        if (t.image) {
            this._iconBin.set_style(`background-image: url("file://${t.image}"); background-size: cover;`);
            this._icon.hide();
        } else {
            this._iconBin.set_style(osd ? '' : `background-color: ${accent};`);
            this._icon.show();
            this._icon.gicon = toGicon(t.icon ?? 'dialog-information-symbolic');
            this._icon.icon_size = osd ? 18 : 22;
            this._icon.set_style(osd ? `color: ${accent};` : 'color: white;');
        }
        this._iconBin.style_class = osd ? 'dil-toast-icon dil-toast-icon-osd' : 'dil-toast-icon';

        const hasLevel = Number.isFinite(t.level);
        this._title.text = t.title ?? '';
        this._title.visible = Boolean(t.title) && !(osd && hasLevel);
        this._subtitle.text = t.subtitle ?? '';
        this._subtitle.visible = Boolean(t.subtitle) && !osd;
        this._subScroll.visible = this._subtitle.visible;
        this._text.visible = this._title.visible || this._subtitle.visible;

        this._bar.visible = hasLevel;
        if (hasLevel)
            this._bar.set({value: t.level, max: t.maxLevel ?? 1, color: accent});
        this._value.visible = hasLevel || Boolean(t.value);
        this._value.text = t.value ?? (hasLevel ? `${Math.round(t.level * 100)}%` : '');

        this._accessory.child?.destroy();
        const accessory = t.accessory?.() ?? null;
        this._accessory.set_child(accessory);
        this._accessory.visible = Boolean(accessory);
        this._close.visible = !osd && (t.closable ?? (t.sticky || rich));

        this._detail.text = t.detail ?? '';
        this._detail.visible = Boolean(t.detail);

        this._buildChoices(t, accent);
        this._buildActions(t, accent);
        this._applyPreview();
    }

    /** Full preview of a notification: whole title and body, bigger picture. */
    setPreview(on) {
        this._preview = Boolean(on);
        this._applyPreview();
    }

    _applyPreview() {
        const on = this._preview && Boolean(this._toast) && this._toast.kind !== 'osd';
        if (on)
            this.actor.add_style_class_name('dil-toast-preview');
        else
            this.actor.remove_style_class_name('dil-toast-preview');
        const title = this._title.clutter_text;
        title.line_wrap = on;
        title.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        title.ellipsize = on ? Pango.EllipsizeMode.NONE : Pango.EllipsizeMode.END;
        this._subtitle.clutter_text.ellipsize = on ? Pango.EllipsizeMode.NONE : Pango.EllipsizeMode.END;
        this._subScroll.vscrollbar_policy = on ? St.PolicyType.AUTOMATIC : St.PolicyType.NEVER;
        this._subScroll.set_style(on ? 'max-height: 260px;' : '');
        if (on)
            this._iconBin.add_style_class_name('dil-toast-icon-preview');
        else
            this._iconBin.remove_style_class_name('dil-toast-icon-preview');
        if (!this._toast?.image && this._toast?.kind !== 'osd')
            this._icon.icon_size = on ? 30 : 22;
    }

    /** A vertical list of options (single or multiple selection). */
    _buildChoices(t, accent) {
        this._choices.destroy_all_children();
        const c = t.choices;
        this._choices.visible = Boolean(c?.options?.length);
        if (!this._choices.visible)
            return;
        const selected = new Set();
        c.options.forEach((opt, i) => {
            const box = new St.BoxLayout({style_class: 'dil-choice-content', x_expand: true});
            box.add_child(label(`${i + 1}`, 'dil-choice-key', {ellipsize: false}));
            const text = new St.BoxLayout({vertical: true, x_expand: true});
            text.add_child(label(opt.label, 'dil-choice-label'));
            if (opt.description)
                text.add_child(label(opt.description, 'dil-choice-desc', {lines: 2}));
            box.add_child(text);
            const check = new St.Icon({icon_name: 'object-select-symbolic', icon_size: 14, opacity: 0, y_align: Clutter.ActorAlign.CENTER});
            if (c.multi)
                box.add_child(check);
            const b = new St.Button({style_class: 'dil-choice', child: box, x_expand: true, can_focus: true, toggle_mode: Boolean(c.multi)});
            b.connect('clicked', () => {
                if (c.multi) {
                    if (selected.has(opt.label))
                        selected.delete(opt.label);
                    else
                        selected.add(opt.label);
                    const on = selected.has(opt.label);
                    b.set_style(on ? `background-color: ${rgba(accent, 0.28)};` : '');
                    check.opacity = on ? 255 : 0;
                    return;
                }
                const keep = c.onSubmit?.([opt.label]);
                this._finish(t, keep);
            });
            this._choices.add_child(b);
        });
        if (c.multi) {
            t._submitMulti = () => {
                const keep = c.onSubmit?.([...selected]);
                this._finish(t, keep);
            };
        }
    }

    _buildActions(t, accent) {
        this._actions.destroy_all_children();
        const actions = [...(t.actions ?? [])];
        if (t.choices?.multi)
            actions.unshift({label: _('Enviar'), style: 'primary', onClick: () => t._submitMulti?.()});
        this._actions.visible = actions.length > 0;
        for (const a of actions) {
            const b = new St.Button({
                style_class: `dil-toast-action ${a.style ? `dil-toast-action-${a.style}` : ''}`.trim(),
                label: a.label,
                x_expand: true,
                can_focus: true,
            });
            if (a.style === 'primary')
                b.set_style(`background-color: ${accent};`);
            b.connect('clicked', () => {
                let keep = false;
                try {
                    keep = a.onClick?.() === true;
                } catch (e) {
                    console.warn(`[ilha] ação: ${e.message}`);
                }
                if (!t.choices?.multi || a.label !== _('Enviar'))
                    this._finish(t, keep);
            });
            this._actions.add_child(b);
        }
    }

    /** Keyboard: digits pick a choice, Enter the first action. */
    handleKey(event) {
        const t = this._toast;
        if (!t)
            return false;
        const sym = event.get_key_symbol();
        if (sym >= Clutter.KEY_1 && sym <= Clutter.KEY_9) {
            const b = this._choices.get_child_at_index(sym - Clutter.KEY_1);
            if (b) {
                b.emit('clicked', 1);
                return true;
            }
        }
        if (sym === Clutter.KEY_Return || sym === Clutter.KEY_KP_Enter) {
            this._actions.get_first_child()?.emit('clicked', 1);
            return true;
        }
        return false;
    }

    destroy() {
        this.actor.destroy();
    }
}
