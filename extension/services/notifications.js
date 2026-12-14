// SPDX-License-Identifier: GPL-3.0-or-later
// Mirrors message-tray notifications into the island and (optionally) takes
// over the banner, so notifications appear where the eye already is.

import Gio from 'gi://Gio';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import {appRule, rememberApp} from '../lib/apprules.js';
import {_} from '../lib/i18n.js';

const MAX_ITEMS = 40;

export class NotificationsService extends EventEmitter {
    constructor(island, settings) {
        super();
        this._island = island;
        this._settings = settings;
        this.items = [];
        this.unread = 0;
        this._sources = new Set();
        this._seq = 0;
        this._origShowNotification = null;
        this._desktop = new Gio.Settings({schema_id: 'org.gnome.desktop.notifications'});

        Main.messageTray.connectObject('source-added', (t, source) => this._bindSource(source), this);
        for (const source of Main.messageTray.getSources())
            this._bindSource(source);
        this._importExisting();

        settings.connectObject(
            'changed::enable-notifications', () => this._syncBanners(),
            'changed::replace-notification-banners', () => this._syncBanners(),
            this);
        island.connectObject('expanded-changed', () => this._syncBanners(), this);
        this._syncBanners();
    }

    get dnd() {
        return !this._desktop.get_boolean('show-banners');
    }

    _bindSource(source) {
        if (this._sources.has(source))
            return;
        this._sources.add(source);
        source.connectObject(
            'notification-added', (s, n) => this._onNotification(s, n),
            'destroy', () => {
                this._sources.delete(source);
                source.disconnectObject(this);
            }, this);
    }

    /**
     * The shell keeps notifications across extension restarts (screen lock,
     * reload): put the ones already in the tray back into the history, oldest
     * last, without popping them up again.
     */
    _importExisting() {
        const existing = [];
        for (const source of this._sources) {
            for (const notification of source.notifications ?? [])
                existing.push(this._makeItem(source, notification));
        }
        existing.sort((a, b) => b.time - a.time);
        for (const dropped of existing.splice(MAX_ITEMS))
            dropped.notification.disconnectObject(this);
        this.items = existing;
        this.unread = this.items.filter(i => !i.notification.acknowledged).length;
        if (this.items.length)
            this.emit('changed');
    }

    _makeItem(source, notification) {
        const item = {
            notification,
            source,
            title: notification.title || source.title || _('Notificação'),
            body: (notification.body || '').replace(/\s*\n+\s*/g, ' '),
            app: source.title || '',
            gicon: notification.gicon || source.icon || null,
            time: notification.datetime ? notification.datetime.to_unix() * 1000 : Date.now(),
        };
        item.toastId = `notif-${++this._seq}`;
        notification.connectObject('destroy', () => {
            this._island.removeToast(item.toastId); // withdrawn by the app: take it off the island too
            this._removeItem(item);
        }, this);
        return item;
    }

    _onNotification(source, notification) {
        const item = this._makeItem(source, notification);
        this.items.unshift(item);
        if (this.items.length > MAX_ITEMS)
            this.items.length = MAX_ITEMS;
        this.unread++;
        this.emit('changed');

        this._rememberApp(item.app);
        if (!this._settings.get_boolean('enable-notifications'))
            return;
        const critical = notification.urgency === MessageTray.Urgency.CRITICAL;
        if (this.dnd && !critical)
            return;
        const limit = this._settings.get_int('notification-timeout');
        const rule = appRule(this._settings.get_value('notification-app-rules').deepUnpack(), item.app);
        if (rule === 'mute' && !critical)
            return; // still in the notification centre, just no banner
        const actions = (notification.actions ?? []).slice(0, 3).map((a, i) => ({
            label: a.label,
            style: i === 0 ? 'primary' : undefined,
            onClick: () => a.activate(),
        }));
        let image = null;
        if (item.gicon instanceof Gio.FileIcon)
            image = item.gicon.get_file().get_path(); // avatars and photos
        this._island.toast({
            id: item.toastId,
            kind: 'banner',
            icon: item.gicon ?? 'preferences-system-notifications-symbolic',
            image,
            title: item.title,
            source: 'notification',
            subtitle: item.body ? `${item.app && item.app !== item.title ? `${item.app} · ` : ''}${item.body}` : item.app,
            accent: critical ? '#ff453a' : undefined,
            duration: Math.min(actions.length ? 9000 : notification.forFeedback ? 2500 : 5000, limit || Infinity),
            // a hard limit beats hover, preview and urgency; only a per-app "Fixar" keeps it
            forceAfter: rule === 'pin' ? 0 : limit,
            sticky: critical || rule === 'pin',
            actions,
            closable: true,
            onActivate: () => this.activate(item),
            tab: 'notifications',
        });
    }

    _rememberApp(app) {
        // written only for a new app: a busy chat must not hit dconf on every message
        const seen = this._settings.get_strv('notification-seen-apps');
        if (app && !seen.includes(app))
            this._settings.set_strv('notification-seen-apps', rememberApp(seen, app));
    }

    _removeItem(item) {
        const i = this.items.indexOf(item);
        if (i < 0)
            return;
        this.items.splice(i, 1);
        item.notification.disconnectObject(this);
        this.unread = Math.min(this.unread, this.items.length);
        this.emit('changed');
    }

    markRead() {
        if (this.unread) {
            this.unread = 0;
            this.emit('changed');
        }
    }

    activate(item) {
        try {
            item.notification.activate();
        } catch {
            // already gone
        }
    }

    dismiss(item) {
        try {
            item.notification.destroy(MessageTray.NotificationDestroyedReason.DISMISSED);
        } catch {
            this._removeItem(item);
        }
    }

    clearAll() {
        for (const item of [...this.items])
            this.dismiss(item);
        this.items = [];
        this.unread = 0;
        this.emit('changed');
    }

    /** Take over the stock banner while the island can show notifications. */
    _syncBanners() {
        const tray = Main.messageTray;
        const want = this._settings.get_boolean('enable-notifications') &&
            this._settings.get_boolean('replace-notification-banners');
        if (want && !this._origShowNotification) {
            const orig = tray._showNotification;
            this._origShowNotification = orig;
            const island = this._island;
            tray._showNotification = function () {
                // Every banner goes to the island (it peeks in over fullscreen
                // apps too); the stock banner only if the island is gone.
                if (!island.onScreen)
                    return orig.call(this);
                const n = this._notificationQueue.shift();
                this.emit('queue-changed');
                if (n) {
                    n.acknowledged = true;
                    n.playSound();
                }
                return undefined;
            };
        } else if (!want && this._origShowNotification) {
            delete tray._showNotification;
            if (tray._showNotification !== this._origShowNotification)
                tray._showNotification = this._origShowNotification;
            this._origShowNotification = null;
        }
    }

    destroy() {
        this._settings.disconnectObject(this);
        this._island.disconnectObject(this);
        Main.messageTray.disconnectObject(this);
        for (const s of this._sources)
            s.disconnectObject(this);
        for (const item of this.items)
            item.notification.disconnectObject(this);
        this._sources.clear();
        this.items = [];
        if (this._origShowNotification) {
            delete Main.messageTray._showNotification;
            if (Main.messageTray._showNotification !== this._origShowNotification)
                Main.messageTray._showNotification = this._origShowNotification;
            this._origShowNotification = null;
        }
    }
}
