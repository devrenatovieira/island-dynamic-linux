// SPDX-License-Identifier: GPL-3.0-or-later
// The expanded island: a header with the page title and a row of tab
// buttons, and one page at a time underneath.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {_} from '../lib/i18n.js';
import {normalizeDisplayName} from '../lib/profile.js';
import {label, makeIcon} from '../lib/utils.js';
import {Sparkle, iconButton} from '../lib/widgets.js';
import {pill} from '../tabs/common.js';
import {HomeTab} from '../tabs/home.js';
import {MediaTab} from '../tabs/media.js';
import {AppsTab} from '../tabs/apps.js';
import {ControlsTab} from '../tabs/controls.js';
import {AiTab} from '../tabs/ai.js';
import {NotificationsTab} from '../tabs/notifications.js';
import {TimerTab} from '../tabs/timer.js';
import {ClipboardTab} from '../tabs/clipboard.js';

const TABS = {
    home: {cls: HomeTab, title: _('Início'), icon: 'user-home-symbolic'},
    media: {cls: MediaTab, title: _('Tocando agora'), icon: 'audio-x-generic-symbolic'},
    apps: {cls: AppsTab, title: _('Apps e janelas'), icon: 'view-app-grid-symbolic'},
    controls: {cls: ControlsTab, title: _('Controles'), icon: 'emblem-system-symbolic'},
    ai: {cls: AiTab, title: _('Inteligência artificial'), icon: null},
    notifications: {cls: NotificationsTab, title: _('Notificações e agenda'), icon: 'preferences-system-notifications-symbolic'},
    timer: {cls: TimerTab, title: _('Timer'), icon: 'alarm-symbolic'},
    clipboard: {cls: ClipboardTab, title: _('Área de transferência'), icon: 'edit-paste-symbolic'},
};

// Hovering a tab opens it. "Safe triangle" (menu aim): while the pointer is
// heading from the tab bar towards the open page it may cross other tabs, so
// a tab entered inside the triangle pointer→page corners waits instead of
// switching; it opens once the pointer rests on it.
const AIM_DELAY = 280; // ms to wait when the pointer is aiming at the page
const AIM_SAMPLES = 4; // pointer history used as the triangle's apex

/** True when (px, py) lies inside triangle a-b-c (edges included). */
function inTriangle(px, py, [ax, ay], [bx, by], [cx, cy]) {
    const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
    const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
    const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
    const neg = d1 < 0 || d2 < 0 || d3 < 0;
    const pos = d1 > 0 || d2 > 0 || d3 > 0;
    return !(neg && pos);
}

export class ExpandedView {
    constructor(island) {
        this._island = island;
        this._pages = new Map();
        this._buttons = new Map();
        this._current = null;
        this._lastChosen = null;
        this._trail = []; // recent pointer positions, newest last
        this._aimTimer = 0;
        this._aimTarget = null;

        // reactive so pointer motion over the tabs bubbles up to the aim tracker
        this.actor = new St.BoxLayout({vertical: true, style_class: 'dil-expanded', reactive: true});
        this.actor.connect('motion-event', (_a, event) => {
            this._trail.push(event.get_coords());
            if (this._trail.length > AIM_SAMPLES)
                this._trail.shift();
            return Clutter.EVENT_PROPAGATE;
        });
        const header = new St.BoxLayout({style_class: 'dil-expanded-header'});
        this._title = label('', 'dil-expanded-title', {xExpand: true});
        this._tabBar = new St.BoxLayout({style_class: 'dil-tabbar', y_align: Clutter.ActorAlign.CENTER});
        header.add_child(this._title);
        header.add_child(this._tabBar);
        // power actions reachable from every tab
        this._powerButton = iconButton('system-shutdown-symbolic', {
            size: 15, styleClass: 'dil-tab dil-power-toggle', accessibleName: _('Energia'),
            onClick: () => this._togglePower(),
        });
        header.add_child(this._powerButton);
        const system = () => this._island.services.system;
        this._powerBar = new St.BoxLayout({style_class: 'dil-power-bar', x_align: Clutter.ActorAlign.END, visible: false});
        this._powerBar.add_child(pill(_('Reiniciar'), {icon: 'system-reboot-symbolic', onClick: () => system().reboot()}));
        this._powerBar.add_child(pill(_('Suspender'), {icon: 'weather-clear-night-symbolic', onClick: () => system().suspend()}));
        const logOut = pill(_('Sair'), {icon: 'system-log-out-symbolic', onClick: () => system().logOut()});
        island.settings.bind('show-logout', logOut, 'visible', Gio.SettingsBindFlags.GET);
        this._powerBar.add_child(logOut);
        this._powerBar.add_child(pill(_('Desligar'), {icon: 'system-shutdown-symbolic', styleClass: 'dil-pill-danger', onClick: () => system().powerOff()}));
        this._pageBox = new St.Widget({layout_manager: new Clutter.BinLayout(), style_class: 'dil-page-box'});
        this.actor.add_child(header);
        this.actor.add_child(this._powerBar);
        this.actor.add_child(this._pageBox);
        this._signature = label('', 'dil-signature dil-signature-footer', {ellipsize: false});
        this._signature.x_align = Clutter.ActorAlign.END;
        this.actor.add_child(this._signature);
        const syncName = () => {
            const name = normalizeDisplayName(island.settings.get_string('display-name'));
            this._signature.text = name;
            this._signature.visible = name !== '';
        };
        syncName();
        island.settings.connectObject('changed::display-name', syncName, this);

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

    /** Show one page alone (no tab bar, no power menu), e.g. music from its icon. */
    setSolo(on) {
        this._solo = Boolean(on);
        this._tabBar.visible = !this._solo;
        this._powerButton.visible = !this._solo;
        if (this._solo)
            this._togglePower(false);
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
            button.connect('notify::hover', () => {
                if (button.hover)
                    this._onTabHover(id);
                else if (this._aimTarget === id)
                    this._cancelAim();
            });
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

    _cancelAim() {
        if (this._aimTimer)
            GLib.source_remove(this._aimTimer);
        this._aimTimer = 0;
        this._aimTarget = null;
    }

    /** Pointer moving from the tab bar towards the open page (safe triangle). */
    _aimingAtPage() {
        if (this._trail.length < 2 || !this._pageBox.mapped)
            return false;
        const [x, y] = this._trail[this._trail.length - 1];
        const apex = this._trail[0];
        const [px, py] = this._pageBox.get_transformed_position();
        const [pw] = this._pageBox.get_transformed_size();
        if (y <= apex[1]) // not moving down, towards the page
            return false;
        return inTriangle(x, y, apex, [px, py], [px + pw, py]);
    }

    _onTabHover(id) {
        this._cancelAim();
        // only a real pointer move: the island opening under a resting pointer does not switch tabs
        if (!this._island.expanded || id === this._current || this._trail.length < 2)
            return;
        if (!this._island.settings.get_boolean('tab-switch-on-hover'))
            return;
        if (!this._aimingAtPage()) {
            this.selectTab(id, {user: true});
            return;
        }
        this._aimTarget = id;
        const last = this._trail[this._trail.length - 1];
        this._aimTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, AIM_DELAY, () => {
            this._aimTimer = 0;
            const target = this._aimTarget;
            this._aimTarget = null;
            if (!target || !this._buttons.get(target)?.button.hover)
                return GLib.SOURCE_REMOVE;
            if (this._trail[this._trail.length - 1] === last)
                this.selectTab(target, {user: true}); // pointer rested on the tab
            else
                this._onTabHover(target); // still moving: judge the new heading
            return GLib.SOURCE_REMOVE;
        });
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
        // a solo page (music from its icon, the clipboard from its shortcut) opens even with its tab off
        if (!id || !(enabled.includes(id) || (this._solo && TABS[id])))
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
        this._cancelAim();
        this._trail = [];
        this._togglePower(false);
        if (this._current)
            this._pages.get(this._current)?.onHide?.();
    }

    destroy() {
        this._cancelAim();
        this._island.settings.disconnectObject(this);
        for (const page of this._pages.values())
            page.destroy?.();
        this._pages.clear();
        this.actor.destroy();
    }
}
