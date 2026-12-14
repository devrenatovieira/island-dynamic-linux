// SPDX-License-Identifier: GPL-3.0-or-later
import Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as Calendar from 'resource:///org/gnome/shell/ui/calendar.js';

import {_, fmt, ngettext} from '../lib/i18n.js';
import {label, makeIcon, timeAgo, toGicon} from '../lib/utils.js';
import {iconButton} from '../lib/widgets.js';
import {emptyState, pill, scroll} from './common.js';

export class NotificationsTab {
    constructor(island) {
        this._island = island;
        this._svc = island.services.notifications;
        this.actor = new St.BoxLayout({vertical: true, style_class: 'dil-page dil-notifications'});

        // the GNOME calendar, so the island fully replaces the clock's drop-down
        this._calendar = null;
        try {
            this._calendar = new Calendar.Calendar();
            this._calendar.add_style_class_name('dil-calendar');
            this._calendar.x_align = Clutter.ActorAlign.CENTER;
            // Its own event source: sharing the clock menu's one makes the two
            // calendars fight over the requested month (requestRange emits
            // 'changed' synchronously), an endless recursion that freezes the shell.
            try {
                this._events = new Calendar.DBusEventSource();
            } catch {
                this._events = new Calendar.EmptyEventSource();
            }
            this._calendar.setEventSource(this._events);
            this.actor.add_child(this._calendar);
        } catch (e) {
            console.warn(`[ilha] calendário: ${e.message}`);
            this._calendar = null;
        }

        const head = new St.BoxLayout({style_class: 'dil-notif-head'});
        this._count = label('', 'dil-dim-label', {xExpand: true});
        head.add_child(this._count);
        if (this._calendar) {
            this._calToggle = pill('', {icon: 'x-office-calendar-symbolic', onClick: () => {
                this._calendar.visible = !this._calendar.visible;
                this._syncCalToggle();
                this._island.relayout();
            }});
            this._calToggle.accessible_name = _('Calendário');
            head.add_child(this._calToggle);
            this._syncCalToggle();
        }
        this._dnd = pill(_('Não perturbe'), {icon: 'notifications-disabled-symbolic', onClick: () => {
            island.services.system.dnd = !island.services.system.dnd;
        }});
        head.add_child(this._dnd);
        this._clear = pill(_('Limpar'), {icon: 'edit-clear-all-symbolic', onClick: () => this._svc.clearAll()});
        head.add_child(this._clear);
        this.actor.add_child(head);

        this._list = new St.BoxLayout({vertical: true, style_class: 'dil-list'});
        this.actor.add_child(scroll(this._list, 300));

        this._svc?.connectObject('changed', () => this._sync(), this);
        island.services.system.connectObject('toggles-changed', () => this._syncDnd(), this);
    }

    _syncDnd() {
        if (this._island.services.system.dnd)
            this._dnd.add_style_pseudo_class('checked');
        else
            this._dnd.remove_style_pseudo_class('checked');
    }

    _sync() {
        if (!this._shown || !this._svc)
            return;
        this._svc.markRead();
        this._syncDnd();
        const items = this._svc.items;
        this._count.text = items.length ? fmt(ngettext('{n} notificação', '{n} notificações', items.length), {n: items.length}) : '';
        this._clear.visible = items.length > 0;
        this._list.destroy_all_children();
        if (!items.length)
            this._list.add_child(emptyState('preferences-system-notifications-symbolic', _('Tudo em dia'), _('Nenhuma notificação.')));
        for (const item of items.slice(0, 20)) {
            const box = new St.BoxLayout({style_class: 'dil-notif'});
            const icon = new St.Icon({gicon: toGicon(item.gicon) ?? makeIcon('dialog-information-symbolic').gicon, icon_size: 26, style_class: 'dil-notif-icon', y_align: Clutter.ActorAlign.START});
            box.add_child(icon);
            const text = new St.BoxLayout({vertical: true, x_expand: true});
            const meta = new St.BoxLayout();
            meta.add_child(label(item.app, 'dil-notif-app', {xExpand: true}));
            meta.add_child(label(timeAgo(item.time), 'dil-notif-time', {ellipsize: false}));
            text.add_child(meta);
            text.add_child(label(item.title, 'dil-notif-title'));
            if (item.body)
                text.add_child(label(item.body, 'dil-notif-body', {lines: 2}));
            const actions = item.notification.actions ?? [];
            if (actions.length) {
                const row = new St.BoxLayout({style_class: 'dil-notif-actions'});
                for (const a of actions.slice(0, 3))
                    row.add_child(pill(a.label, {onClick: () => a.activate()}));
                text.add_child(row);
            }
            box.add_child(text);
            const close = iconButton('window-close-symbolic', {size: 12, styleClass: 'dil-icon-button dil-notif-close', onClick: () => this._svc.dismiss(item), accessibleName: _('Dispensar')});
            close.y_align = Clutter.ActorAlign.START;
            box.add_child(close);
            const b = new St.Button({style_class: 'dil-notif-button', child: box, x_expand: true, can_focus: true});
            b.connect('clicked', () => {
                this._island.collapse();
                this._svc.activate(item);
            });
            this._list.add_child(b);
        }
        this._island.relayout();
    }

    _syncCalToggle() {
        if (this._calendar.visible)
            this._calToggle.add_style_pseudo_class('checked');
        else
            this._calToggle.remove_style_pseudo_class('checked');
    }

    onShow() {
        this._shown = true;
        this._calendar?.setDate(new Date());
        this._sync();
    }

    onHide() {
        this._shown = false;
    }

    destroy() {
        this.actor.destroy(); // the calendar goes first: it listens to the source
        this._events?.destroy();
        this._events = null;
        this._svc?.disconnectObject(this);
        this._island.services.system.disconnectObject(this);
    }
}
