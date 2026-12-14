// SPDX-License-Identifier: GPL-3.0-or-later
// The clipboard history page: the last 7 copies, newest first. A click (or
// the number key) pastes the item into the window that had focus.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';

import {openTarget} from '../lib/files.js';
import {_} from '../lib/i18n.js';
import {label, makeIcon, openUri} from '../lib/utils.js';
import {iconButton} from '../lib/widgets.js';
import {describe} from '../services/clipboard.js';
import {emptyState, pill, scroll, section} from './common.js';

export class ClipboardTab {
    constructor(island) {
        this._island = island;
        this._service = island.services.clipboard;
        this.actor = new St.BoxLayout({vertical: true, style_class: 'dil-page dil-clipboard'});
        const head = new St.BoxLayout({style_class: 'dil-clipboard-head'});
        const title = section(_('Copiados recentemente'));
        title.x_expand = true;
        head.add_child(title);
        this._clearButton = pill(_('Limpar tudo'), {icon: 'edit-clear-all-symbolic', onClick: () => this._service?.clear()});
        head.add_child(this._clearButton);
        this.actor.add_child(head);
        this._list = new St.BoxLayout({vertical: true, style_class: 'dil-clipboard-list', x_expand: true});
        this.actor.add_child(scroll(this._list, 380));
        this.rows = [];
        this._service?.connectObject('changed', () => this._shown && this._build(), this);
    }

    _build() {
        this._list.destroy_all_children();
        this.rows = [];
        const items = this._service?.items ?? [];
        this._clearButton.visible = items.length > 0;
        if (!this._service?.enabled) {
            this._list.add_child(emptyState('edit-paste-symbolic', _('Histórico desligado'), _('Ligue em Personalizar Ilha → Atividades')));
            return;
        }
        if (!items.length) {
            this._list.add_child(emptyState('edit-paste-symbolic', _('Nada copiado ainda'), _('Copie um texto, imagem ou arquivo e ele aparece aqui')));
            return;
        }
        items.forEach((item, i) => {
            const row = this._row(item, i + 1);
            this.rows.push(row);
            this._list.add_child(row);
        });
    }

    _row(item, n) {
        const box = new St.BoxLayout({style_class: 'dil-clip-row-content', x_expand: true});
        const num = label(String(n), 'dil-clip-num', {ellipsize: false});
        num.y_align = Clutter.ActorAlign.CENTER;
        box.add_child(num);
        if (item.kind === 'image') {
            box.add_child(new St.Icon({gicon: new Gio.BytesIcon({bytes: item.bytes}), icon_size: 56, style_class: 'dil-clip-image'}));
            box.add_child(label(_('Imagem'), 'dil-clip-text', {xExpand: true}));
        } else {
            if (item.kind === 'files')
                box.add_child(makeIcon(item.uris.length > 1 ? 'folder-documents-symbolic' : 'text-x-generic-symbolic', 18, 'dil-list-row-icon'));
            box.add_child(label(describe(item), 'dil-clip-text', {xExpand: true, lines: 2}));
        }
        if (item.kind === 'files') {
            // open instead of paste: one file with its app, several in their folder
            const open = iconButton('document-open-symbolic', {
                size: 13, styleClass: 'dil-icon-button dil-clip-open',
                accessibleName: item.uris.length > 1 ? _('Abrir pasta') : _('Abrir'),
                onClick: () => this._open(item),
            });
            open.y_align = Clutter.ActorAlign.CENTER;
            box.add_child(open);
        }
        const remove = iconButton('window-close-symbolic', {size: 12, styleClass: 'dil-icon-button dil-clip-remove', accessibleName: _('Remover do histórico'), onClick: () => this._service.remove(item)});
        remove.y_align = Clutter.ActorAlign.CENTER;
        box.add_child(remove);
        const b = new St.Button({style_class: 'dil-list-row dil-clip-row', child: box, x_expand: true, can_focus: true, accessible_name: describe(item)});
        b.connect('clicked', () => this._service.pick(item));
        return b;
    }

    _open(item) {
        if (openUri(openTarget(item.uris))) {
            this._island.collapse();
            return;
        }
        this._island.toast({kind: 'banner', icon: 'dialog-warning-symbolic', title: _('Não foi possível abrir'), subtitle: describe(item), accent: '#ff453a'});
    }

    handleKey(event) {
        const sym = event.get_key_symbol();
        if (sym >= Clutter.KEY_1 && sym <= Clutter.KEY_7) {
            const item = this._service?.items[sym - Clutter.KEY_1];
            if (item)
                this._service.pick(item);
            return true;
        }
        if ((sym === Clutter.KEY_Return || sym === Clutter.KEY_KP_Enter) && !global.stage.key_focus?.has_style_class_name?.('dil-clip-row')) {
            const item = this._service?.items[0];
            if (item)
                this._service.pick(item);
            return Boolean(item);
        }
        return false;
    }

    onShow() {
        this._shown = true;
        this._service?.rememberTarget();
        this._build();
    }

    onHide() {
        this._shown = false;
    }

    destroy() {
        this._service?.disconnectObject(this);
        this.actor.destroy();
    }
}
