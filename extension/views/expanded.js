// SPDX-License-Identifier: GPL-3.0-or-later
// The expanded island: a header with the page title and a row of tab
// buttons, and one page at a time underneath.

import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {SIGNATURE, label, makeIcon} from '../lib/utils.js';
import {Sparkle, iconButton} from '../lib/widgets.js';
import {pill} from '../tabs/common.js';
import {HomeTab} from '../tabs/home.js';
import {MediaTab} from '../tabs/media.js';
import {AppsTab} from '../tabs/apps.js';
import {ControlsTab} from '../tabs/controls.js';
import {AiTab} from '../tabs/ai.js';
import {NotificationsTab} from '../tabs/notifications.js';
import {TimerTab} from '../tabs/timer.js';

const TABS = {
    home: {cls: HomeTab, title: 'Início', icon: 'user-home-symbolic'},
    media: {cls: MediaTab, title: 'Tocando agora', icon: 'audio-x-generic-symbolic'},
    apps: {cls: AppsTab, title: 'Apps e janelas', icon: 'view-app-grid-symbolic'},
    controls: {cls: ControlsTab, title: 'Controles', icon: 'emblem-system-symbolic'},
    ai: {cls: AiTab, title: 'Inteligência artificial', icon: null},
    notifications: {cls: NotificationsTab, title: 'Notificações e agenda', icon: 'preferences-system-notifications-symbolic'},
    timer: {cls: TimerTab, title: 'Timer', icon: 'alarm-symbolic'},
};

export class ExpandedView {
    constructor(island) {
        this._island = island;
        this._pages = new Map();
        this._buttons = new Map();
        this._current = null;
        this._lastChosen = null;

        this.actor = new St.BoxLayout({vertical: true, style_class: 'dil-expanded'});
        const header = new St.BoxLayout({style_class: 'dil-expanded-header'});
        this._title = label('', 'dil-expanded-title', {xExpand: true});
        this._tabBar = new St.BoxLayout({style_class: 'dil-tabbar', y_align: Clutter.ActorAlign.CENTER});
        header.add_child(this._title);
        header.add_child(this._tabBar);
        // power actions reachable from every tab
        this._powerButton = iconButton('system-shutdown-symbolic', {
            size: 15, styleClass: 'dil-tab dil-power-toggle', accessibleName: 'Energia',
            onClick: () => this._togglePower(),
        });
        header.add_child(this._powerButton);
        const system = () => this._island.services.system;
        this._powerBar = new St.BoxLayout({style_class: 'dil-power-bar', x_align: Clutter.ActorAlign.END, visible: false});
        this._powerBar.add_child(pill('Reiniciar', {icon: 'system-reboot-symbolic', onClick: () => system().reboot()}));
        this._powerBar.add_child(pill('Suspender', {icon: 'media-playback-pause-symbolic', onClick: () => system().suspend()}));
        this._powerBar.add_child(pill('Desligar', {icon: 'system-shutdown-symbolic', styleClass: 'dil-pill-danger', onClick: () => system().powerOff()}));
        this._pageBox = new St.Widget({layout_manager: new Clutter.BinLayout(), style_class: 'dil-page-box'});
        this.actor.add_child(header);
        this.actor.add_child(this._powerBar);
        this.actor.add_child(this._pageBox);
        const signature = label(SIGNATURE, 'dil-signature dil-signature-footer', {ellipsize: false});
        signature.x_align = Clutter.ActorAlign.END;
        this.actor.add_child(signature);

        this._buildTabBar();
        island.settings.connectObject('changed::tabs', () => this._buildTabBar(), this);
    }

    _togglePower(show = !this._powerBar.visible) {
        if (show === this._powerBar.visible)
            return;
        this._powerBar.visible = show;
        if (show)
            this._powerButton.add_style_pseudo_class('checked');
        else
            this._powerButton.remove_style_pseudo_class('checked');
        this._island.relayout();
    }

    get currentTab() {
        return this._current;
    }

    _enabledTabs() {
        return this._island.settings.get_strv('tabs').filter(id => TABS[id]);
    }

    _buildTabBar() {
        this._tabBar.destroy_all_children();
        this._buttons.clear();
        for (const id of this._enabledTabs()) {
            const meta = TABS[id];
            const child = meta.icon ? makeIcon(meta.icon, 16) : new Sparkle({size: 15, color: 'currentColor', animate: false});
            const button = new St.Button({
                style_class: 'dil-tab',
                child,
                can_focus: true,
                toggle_mode: false,
                accessible_name: meta.title,
            });
            const badge = new St.Widget({style_class: 'dil-tab-badge', visible: false, x_expand: true, y_expand: true});
            button.connect('clicked', () => this.selectTab(id, {user: true}));
            this._buttons.set(id, {button, badge});
            const holder = new St.Widget({layout_manager: new Clutter.BinLayout()});
            holder.add_child(button);
            badge.x_align = Clutter.ActorAlign.END;
            badge.y_align = Clutter.ActorAlign.START;
            holder.add_child(badge);
            this._tabBar.add_child(holder);
        }
        if (this._current && !this._buttons.has(this._current))
            this.selectTab(null);
        else
            this._syncButtons();
    }

    setBadge(id, count) {
        const entry = this._buttons.get(id);
        if (!entry)
            return;
        entry.badge.visible = count > 0;
    }

    _defaultTab() {
        const enabled = this._enabledTabs();
        const media = this._island.services.media;
        if (enabled.includes('media') && media?.active?.status === 'Playing')
            return 'media';
        if (this._lastChosen && enabled.includes(this._lastChosen))
            return this._lastChosen;
        return enabled[0] ?? 'home';
    }

    _page(id) {
        let page = this._pages.get(id);
        if (!page) {
            page = new TABS[id].cls(this._island);
            page.actor.hide();
            page.actor.opacity = 0;
            page.actor.x_align = Clutter.ActorAlign.FILL;
            page.actor.y_align = Clutter.ActorAlign.START;
            this._pageBox.add_child(page.actor);
            this._pages.set(id, page);
        }
        return page;
    }

    selectTab(id, {user = false} = {}) {
        const enabled = this._enabledTabs();
        if (!id || !enabled.includes(id))
            id = this._defaultTab();
        if (user)
            this._lastChosen = id;
        if (id === this._current && this._island.expanded) {
            this._page(id).onShow?.();
            return;
        }
        const prev = this._current ? this._pages.get(this._current) : null;
        this._current = id;
        const page = this._page(id);
        if (prev && prev !== page) {
            prev.onHide?.();
            prev.actor.remove_all_transitions();
            prev.actor.opacity = 0;
            prev.actor.hide();
        }
        page.actor.show();
        page.onShow?.();
        page.actor.remove_all_transitions();
        page.actor.opacity = 0;
        page.actor.translation_y = 6;
        page.actor.ease({opacity: 255, translation_y: 0, duration: 220, mode: Clutter.AnimationMode.EASE_OUT_CUBIC});
        this._title.text = TABS[id].title;
        this._syncButtons();
        this._island.relayout();
    }

    _syncButtons() {
        for (const [id, {button}] of this._buttons) {
            if (id === this._current)
                button.add_style_pseudo_class('checked');
            else
                button.remove_style_pseudo_class('checked');
        }
    }

    _cycle(step) {
        const ids = this._enabledTabs();
        const i = ids.indexOf(this._current);
        this.selectTab(ids[(i + step + ids.length) % ids.length], {user: true});
    }

    handleKey(event) {
        const page = this._pages.get(this._current);
        if (page?.handleKey?.(event))
            return true;
        const sym = event.get_key_symbol();
        if (sym === Clutter.KEY_Right || sym === Clutter.KEY_Tab) {
            this._cycle(1);
            return true;
        }
        if (sym === Clutter.KEY_Left || sym === Clutter.KEY_ISO_Left_Tab) {
            this._cycle(-1);
            return true;
        }
        return false;
    }

    onShow() {
        if (this._current)
            this._pages.get(this._current)?.onShow?.();
    }

    onHide() {
        this._togglePower(false);
        if (this._current)
            this._pages.get(this._current)?.onHide?.();
    }

    destroy() {
        this._island.settings.disconnectObject(this);
        for (const page of this._pages.values())
            page.destroy?.();
        this._pages.clear();
        this.actor.destroy();
    }
}
