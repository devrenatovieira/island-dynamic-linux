// SPDX-License-Identifier: GPL-3.0-or-later
// Clipboard history (like Win+V): the last copies, kept only in memory.
// The Shell tells us about every copy through the selection's owner-changed
// signal; we read the content right then. Picking an item puts it back on the
// clipboard and pastes it into the window that had focus.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import {COPIED_FILES_MIME, isSecret, isTerminal, parseCopiedFiles, previewText, pushItem} from '../lib/cliphistory.js';
import {_, fmt, ngettext} from '../lib/i18n.js';

const CLIPBOARD = St.ClipboardType.CLIPBOARD;
const IMAGE_MIME = 'image/png';
const MAX_TEXT = 1024 * 1024; // chars; bigger copies are not kept
const MAX_IMAGE = 8 * 1024 * 1024; // bytes
const PASTE_DELAY = 140; // ms for the target window to take focus back

export class ClipboardService extends EventEmitter {
    constructor(island, settings) {
        super();
        this._island = island;
        this._settings = settings;
        this._clipboard = St.Clipboard.get_default();
        this._selection = global.display.get_selection();
        this.items = [];
        this._seq = 0;
        this._selfSet = false;
        this._target = null;
        this._timers = new Set();
        this._keyboard = null;
        this._selection.connectObject('owner-changed', (_sel, type) => {
            if (type === Meta.SelectionType.SELECTION_CLIPBOARD)
                this._onChanged();
        }, this);
        settings.connectObject('changed::enable-clipboard', () => {
            if (!this.enabled)
                this.clear();
        }, this);
    }

    get enabled() {
        return this._settings.get_boolean('enable-clipboard');
    }

    _onChanged() {
        if (!this.enabled)
            return;
        const mimes = this._selection.get_mimetypes(Meta.SelectionType.SELECTION_CLIPBOARD);
        if (isSecret(mimes))
            return;
        const seq = ++this._seq; // a newer copy wins over a slow read
        const self = this._selfSet;
        this._selfSet = false;
        const done = item => {
            if (item && seq === this._seq && !this._destroyed)
                this._add(item, self);
        };
        if (mimes.includes(COPIED_FILES_MIME)) {
            this._clipboard.get_content(CLIPBOARD, COPIED_FILES_MIME, (_c, bytes) => {
                const files = parseCopiedFiles(bytes ? new TextDecoder().decode(bytes.toArray()) : '');
                done(files && {kind: 'files', key: `f:${files.uris.join('\n')}`, ...files});
            });
        } else if (mimes.includes(IMAGE_MIME)) {
            this._clipboard.get_content(CLIPBOARD, IMAGE_MIME, (_c, bytes) => {
                const size = bytes?.get_size() ?? 0;
                if (!size || size > MAX_IMAGE)
                    return;
                // St frees these bytes once the callback returns: keep our own copy,
                // or the history page later reads freed memory and the shell crashes
                const own = new GLib.Bytes(bytes.toArray());
                const sum = GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA1, own);
                done({kind: 'image', key: `i:${sum}`, bytes: own});
            });
        } else {
            this._clipboard.get_text(CLIPBOARD, (_c, text) => {
                if (!text || !text.trim() || text.length > MAX_TEXT)
                    return;
                done({kind: 'text', key: `t:${text}`, text});
            });
        }
    }

    _add(item, self) {
        this.items = pushItem(this.items, item);
        this.emit('changed');
        if (!self && this._settings.get_boolean('clipboard-copy-toast'))
            this._island.toast({id: 'clipboard', kind: 'banner', icon: 'edit-copy-symbolic', title: _('Copiado'), subtitle: describe(item), duration: 1500});
    }

    remove(item) {
        this.items = this.items.filter(i => i !== item);
        this.emit('changed');
    }

    clear() {
        this.items = [];
        this.emit('changed');
    }

    /** The window to paste into; taken before the island grabs the keyboard. */
    rememberTarget() {
        const win = global.display.focus_window;
        if (win && win.get_window_type() !== Meta.WindowType.DESKTOP)
            this._target = win;
    }

    /** Super+Alt+V: the island with only the history. */
    open() {
        if (!this.enabled)
            return;
        const island = this._island;
        if (island.expanded && island._views.expanded.currentTab === 'clipboard') {
            island.collapse();
            return;
        }
        this.rememberTarget();
        island.expand('clipboard', {solo: true});
    }

    /** Back on the clipboard and, if wanted, pasted into the previous window. */
    pick(item) {
        this._selfSet = true;
        if (item.kind === 'text')
            this._clipboard.set_text(CLIPBOARD, item.text);
        else if (item.kind === 'image')
            this._clipboard.set_content(CLIPBOARD, IMAGE_MIME, item.bytes);
        else
            this._clipboard.set_content(CLIPBOARD, COPIED_FILES_MIME, new GLib.Bytes(new TextEncoder().encode([item.action, ...item.uris].join('\n'))));
        const target = this._target;
        this._target = null;
        this._island.collapse();
        if (!target || !this._settings.get_boolean('clipboard-paste-on-select'))
            return;
        this._later(PASTE_DELAY, () => {
            if (!target.get_compositor_private()) // closed meanwhile
                return;
            Main.activateWindow(target);
            this._later(PASTE_DELAY, () => {
                if (global.display.focus_window === target)
                    this._sendPaste(isTerminal(target.get_wm_class()));
            });
        });
    }

    _sendPaste(terminal) {
        this._keyboard ??= Clutter.get_default_backend().get_default_seat()
            .create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        const keys = [Clutter.KEY_Control_L, ...(terminal ? [Clutter.KEY_Shift_L] : []), Clutter.KEY_v];
        const t = GLib.get_monotonic_time();
        keys.forEach(k => this._keyboard.notify_keyval(t, k, Clutter.KeyState.PRESSED));
        [...keys].reverse().forEach(k => this._keyboard.notify_keyval(t, k, Clutter.KeyState.RELEASED));
    }

    _later(ms, fn) {
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            this._timers.delete(id);
            fn();
            return GLib.SOURCE_REMOVE;
        });
        this._timers.add(id);
    }

    destroy() {
        this._destroyed = true;
        for (const id of this._timers)
            GLib.source_remove(id);
        this._timers.clear();
        this._selection.disconnectObject(this);
        this._settings.disconnectObject(this);
        this._keyboard?.run_dispose();
        this._keyboard = null;
        this.items = [];
        this._target = null;
    }
}

/** Short text for a toast or a list row. */
export function describe(item) {
    if (item.kind === 'text')
        return previewText(item.text, 80);
    if (item.kind === 'image')
        return _('Imagem');
    const names = item.uris.map(fileName);
    return names.length === 1 ? names[0]
        : fmt(ngettext('{n} arquivo: {names}', '{n} arquivos: {names}', names.length), {n: names.length, names: names.join(', ')});
}

function fileName(uri) {
    const last = uri.split('/').pop() || uri;
    try {
        return decodeURIComponent(last);
    } catch {
        return last; // malformed escape: show it as is
    }
}
