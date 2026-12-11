// SPDX-License-Identifier: GPL-3.0-or-later
// The island takes over the top panel's jobs: the clock, the notification
// centre (clock click, Super+V), the quick settings (Super+S) and the icons in
// the right-hand corner. App tray icons are hidden in the panel and mirrored
// inside the island; their menus still open from the corner as usual.
// Everything is put back in destroy().

import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

const SYSTEM_ROLES = new Set(['quickSettings']);
// never touched: the shell needs them visible to stop a screencast or a share
const KEEP_ROLES = new Set(['dateMenu', 'activities', 'appMenu', 'screenRecording', 'screenSharing']);

export class PanelTakeover extends EventEmitter {
    constructor(island, settings) {
        super();
        this._island = island;
        this._settings = settings;
        this._hidden = new Map(); // indicator -> {opacity, reactive}
        this._patched = new Map(); // [object, name] key -> original
        this._clockHidden = false;

        settings.connectObject(
            'changed::hide-panel-clock', () => this.sync(),
            'changed::position', () => this.sync(),
            'changed::hide-system-icons', () => this.sync(),
            'changed::hide-tray-icons', () => this.sync(),
            'changed::replace-date-menu', () => this.sync(),
            this);
        island.connectObject('monitor-changed', () => this.sync(), this);
        Main.panel._rightBox.connectObject(
            'child-added', () => this._syncSoon(),
            'child-removed', () => this._syncSoon(), this);
        this.sync();
    }

    /** Indicators mirrored inside the island (app tray, keyboard, accessibility…). */
    get trayItems() {
        const items = [];
        for (const [role, indicator] of Object.entries(Main.panel.statusArea)) {
            if (this._hidden.has(indicator) && !SYSTEM_ROLES.has(role))
                items.push({role, indicator});
        }
        return items;
    }

    /** Open a mirrored indicator's menu (it pops from the panel corner). */
    activateTray({indicator}) {
        this._island.collapse();
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            if (indicator.menu?.toggle && !indicator.menu.isEmpty?.())
                indicator.menu.toggle();
            return GLib.SOURCE_REMOVE;
        });
    }

    _syncSoon() {
        if (this._soonId)
            return;
        this._soonId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._soonId = 0;
            this.sync();
            return GLib.SOURCE_REMOVE;
        });
    }

    sync() {
        this._syncClock();
        this._syncIcons();
        this._syncMenus();
    }

    _syncClock() {
        const dateMenu = Main.panel.statusArea.dateMenu;
        if (!dateMenu)
            return;
        const hide = this._settings.get_boolean('hide-panel-clock') &&
            this._settings.get_string('position') === 'panel' &&
            this._island.onPanelMonitor;
        dateMenu.container.opacity = hide ? 0 : 255;
        this._clockHidden = hide;
    }

    _syncIcons() {
        const hideSystem = this._settings.get_boolean('hide-system-icons');
        const hideTray = this._settings.get_boolean('hide-tray-icons');
        const want = new Set();
        for (const [role, indicator] of Object.entries(Main.panel.statusArea)) {
            if (KEEP_ROLES.has(role) || indicator.container?.get_parent() !== Main.panel._rightBox)
                continue;
            if (SYSTEM_ROLES.has(role) ? hideSystem : hideTray)
                want.add(indicator);
        }
        for (const indicator of [...this._hidden.keys()]) {
            if (!want.has(indicator))
                this._show(indicator);
        }
        for (const indicator of want) {
            if (!this._hidden.has(indicator))
                this._hide(indicator);
        }
        this.emit('tray-changed');
    }

    _hide(indicator) {
        // kept allocated (opacity, not hide()) so its menu still has an anchor
        this._hidden.set(indicator, {opacity: indicator.container.opacity, reactive: indicator.reactive});
        indicator.container.opacity = 0;
        indicator.reactive = false;
        indicator.connectObject('destroy', () => {
            this._hidden.delete(indicator);
            this._syncSoon();
        }, this);
    }

    _show(indicator) {
        const saved = this._hidden.get(indicator);
        this._hidden.delete(indicator);
        indicator.disconnectObject(this);
        try {
            indicator.container.opacity = saved?.opacity ?? 255;
            indicator.reactive = saved?.reactive ?? true;
        } catch {
            // already destroyed
        }
    }

    _patch(obj, name, fn) {
        if (!obj || this._patched.has(name))
            return;
        this._patched.set(name, {obj, orig: obj[name], own: Object.prototype.hasOwnProperty.call(obj, name)});
        obj[name] = fn;
    }

    _unpatch(name) {
        const p = this._patched.get(name);
        if (!p)
            return;
        this._patched.delete(name);
        if (p.own)
            p.obj[name] = p.orig;
        else
            delete p.obj[name];
    }

    _syncMenus() {
        const island = this._island;
        const dateMenu = Main.panel.statusArea.dateMenu;
        if (this._settings.get_boolean('replace-date-menu')) {
            // Super+V and a click on the panel clock open the island's notification centre
            this._patch(Main.panel, 'toggleCalendar', () => island.toggle('notifications'));
            this._patch(dateMenu?.menu, 'open', () => island.expand('notifications'));
        } else {
            this._unpatch('toggleCalendar');
            this._unpatch('open');
        }
        if (this._settings.get_boolean('hide-system-icons'))
            this._patch(Main.panel, 'toggleQuickSettings', () => island.toggle('controls'));
        else
            this._unpatch('toggleQuickSettings');
    }

    destroy() {
        if (this._soonId)
            GLib.source_remove(this._soonId);
        this._soonId = 0;
        this._settings.disconnectObject(this);
        this._island.disconnectObject(this);
        Main.panel._rightBox.disconnectObject(this);
        for (const name of [...this._patched.keys()])
            this._unpatch(name);
        for (const indicator of [...this._hidden.keys()])
            this._show(indicator);
        const dateMenu = Main.panel.statusArea.dateMenu;
        if (dateMenu && this._clockHidden)
            dateMenu.container.opacity = 255;
        this._clockHidden = false;
    }
}
