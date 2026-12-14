// SPDX-License-Identifier: GPL-3.0-or-later
// App switcher: favourite/running apps on top, live window thumbnails below.
// Keys: 1-9 jump to a window, Enter opens the first.

import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {_} from '../lib/i18n.js';
import {label} from '../lib/utils.js';
import {emptyState} from './common.js';

const THUMB_W = 128;
const THUMB_H = 80;
const MAX_WINDOWS = 9;
const COLUMNS = 3;

export class AppsTab {
    constructor(island) {
        this._island = island;
        this._windows = [];
        this.actor = new St.BoxLayout({vertical: true, style_class: 'dil-page dil-apps'});

        this._dock = new St.BoxLayout({style_class: 'dil-apps-dock', x_align: Clutter.ActorAlign.CENTER});
        this.actor.add_child(this._dock);

        this._grid = new St.Widget({
            style_class: 'dil-apps-grid',
            layout_manager: new Clutter.GridLayout({column_spacing: 10, row_spacing: 10, column_homogeneous: true}),
            x_expand: true,
        });
        this.actor.add_child(this._grid);
        this._empty = emptyState('focus-windows-symbolic', _('Nenhuma janela aberta'));
        this.actor.add_child(this._empty);
    }

    _buildDock() {
        this._dock.destroy_all_children();
        const appSys = Shell.AppSystem.get_default();
        const favs = AppFavorites.getAppFavorites().getFavorites();
        const running = appSys.get_running();
        const apps = [...favs];
        for (const app of running) {
            if (!apps.includes(app))
                apps.push(app);
        }
        for (const app of apps.slice(0, 11)) {
            const box = new St.BoxLayout({vertical: true, style_class: 'dil-dock-item'});
            box.add_child(app.create_icon_texture(30));
            const dot = new St.Widget({style_class: 'dil-dock-dot', x_align: Clutter.ActorAlign.CENTER});
            dot.opacity = app.state === Shell.AppState.RUNNING ? 255 : 0;
            box.add_child(dot);
            const b = new St.Button({style_class: 'dil-dock-button', child: box, can_focus: true, accessible_name: app.get_name()});
            b.connect('clicked', () => {
                this._island.collapse();
                app.activate();
            });
            b.connect('notify::hover', () => {
                this._hint(b.hover ? app.get_name() : null);
            });
            this._dock.add_child(b);
        }
    }

    _hint(text) {
        this._island._views.expanded._title.text = text ?? _('Apps e janelas');
    }

    _thumb(win) {
        const holder = new St.Widget({width: THUMB_W, height: THUMB_H, clip_to_allocation: true, style_class: 'dil-thumb'});
        const actor = win.get_compositor_private();
        if (actor) {
            const frame = win.get_frame_rect();
            const buffer = win.get_buffer_rect();
            const s = Math.min(THUMB_W / Math.max(1, frame.width), THUMB_H / Math.max(1, frame.height));
            const clone = new Clutter.Clone({source: actor, reactive: false});
            clone.set_scale(s, s);
            clone.set_position(
                Math.round((buffer.x - frame.x) * s + (THUMB_W - frame.width * s) / 2),
                Math.round((buffer.y - frame.y) * s + (THUMB_H - frame.height * s) / 2));
            holder.add_child(clone);
        }
        return holder;
    }

    _buildWindows() {
        this._grid.destroy_all_children();
        for (const w of this._windows)
            w.disconnectObject(this);
        const ws = global.workspace_manager.get_active_workspace();
        const all = global.display.get_tab_list(Meta.TabList.NORMAL_ALL, null);
        // current workspace first, keep MRU order inside each group
        const windows = [...all.filter(w => w.get_workspace() === ws), ...all.filter(w => w.get_workspace() !== ws)]
            .slice(0, MAX_WINDOWS);
        this._windows = windows;
        const tracker = Shell.WindowTracker.get_default();
        const layout = this._grid.layout_manager;

        windows.forEach((win, i) => {
            const app = tracker.get_window_app(win);
            const tile = new St.BoxLayout({vertical: true, style_class: 'dil-window-tile'});
            const stack = new St.Widget({layout_manager: new Clutter.BinLayout()});
            stack.add_child(this._thumb(win));
            const badge = app?.create_icon_texture(22) ?? new St.Widget();
            badge.x_expand = badge.y_expand = true;
            badge.x_align = Clutter.ActorAlign.START;
            badge.y_align = Clutter.ActorAlign.END;
            badge.add_style_class_name?.('dil-window-badge');
            stack.add_child(badge);
            const num = label(String(i + 1), 'dil-window-num', {ellipsize: false});
            num.x_expand = num.y_expand = true;
            num.x_align = Clutter.ActorAlign.END;
            num.y_align = Clutter.ActorAlign.START;
            stack.add_child(num);
            tile.add_child(stack);
            const title = label(win.get_title() || app?.get_name() || '', 'dil-window-title');
            title.set_width(THUMB_W);
            tile.add_child(title);
            if (win.get_workspace() !== ws) {
                tile.add_style_class_name('other-workspace');
            }
            if (win.minimized)
                tile.add_style_class_name('minimized');

            const button = new St.Button({style_class: 'dil-window-button', child: tile, can_focus: true, accessible_name: win.get_title() ?? ''});
            button.connect('clicked', () => this._activate(win));
            button.connect('button-release-event', (b, event) => {
                if (event.get_button() === 2) {
                    win.delete(global.get_current_time());
                    return Clutter.EVENT_STOP;
                }
                return Clutter.EVENT_PROPAGATE;
            });
            layout.attach(button, i % COLUMNS, Math.floor(i / COLUMNS), 1, 1);
            win.connectObject('unmanaged', () => this._rebuildSoon(), this);
        });
        this._empty.visible = windows.length === 0;
        this._grid.visible = windows.length > 0;
    }

    _activate(win) {
        this._island.collapse();
        Main.activateWindow(win);
    }

    _rebuildSoon() {
        if (!this._shown)
            return;
        this._buildWindows();
        this._island.relayout();
    }

    handleKey(event) {
        const sym = event.get_key_symbol();
        if (sym >= Clutter.KEY_1 && sym <= Clutter.KEY_9) {
            const win = this._windows[sym - Clutter.KEY_1];
            if (win)
                this._activate(win);
            return true;
        }
        if ((sym === Clutter.KEY_Return || sym === Clutter.KEY_KP_Enter) && this._windows.length) {
            // the first entry is the focused window; Enter means "the previous one"
            this._activate(this._windows[Math.min(1, this._windows.length - 1)]);
            return true;
        }
        return false;
    }

    onShow() {
        this._shown = true;
        this._buildDock();
        this._buildWindows();
        global.display.connectObject('window-created', () => this._rebuildSoon(), this);
    }

    onHide() {
        this._shown = false;
        global.display.disconnectObject(this);
        for (const w of this._windows)
            w.disconnectObject(this);
        this._windows = [];
        // clones keep window textures alive: drop them while hidden
        this._grid.destroy_all_children();
    }

    destroy() {
        this.onHide();
        this.actor.destroy();
    }
}
