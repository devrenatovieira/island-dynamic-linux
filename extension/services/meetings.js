// SPDX-License-Identifier: GPL-3.0-or-later
// Next meeting: from `meeting-lead-minutes` before a calendar event the
// island shows "Daily em 5 min"; one minute before, a toast with "Entrar"
// (when the event carries a Meet/Teams/Zoom link) or "Abrir agenda".
// Events come from the calendar the Shell already syncs: the clock menu's
// event source, read only (calling requestRange on it, or on a second source
// in the same process, would change the range the clock menu asked for).
// Links are looked up in Evolution Data Server when its typelibs exist.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {_, fmt} from '../lib/i18n.js';
import {findMeetingLink, meetingText, minutesUntil, parseEventId, upcomingEvent} from '../lib/meetings.js';
import {launchDesktop, makeIcon} from '../lib/utils.js';

const ID = 'meeting';
const BLUE = '#0a84ff';
const TICK_MS = 15000;
const MAX_SLEEP_MS = 15 * 60e3;

let _eds; // undefined: not tried; null: unavailable

async function loadEds() {
    if (_eds !== undefined)
        return _eds;
    try {
        const {default: ECal} = await import('gi://ECal?version=2.0');
        const {default: EDataServer} = await import('gi://EDataServer?version=1.2');
        _eds = {ECal, EDataServer};
    } catch {
        _eds = null; // no evolution-data-server typelibs: "Abrir agenda" only
    }
    return _eds;
}

function call(obj, method, ...args) {
    return new Promise((resolve, reject) => {
        obj[method](...args, (o, res) => {
            try {
                resolve(obj[`${method}_finish`](res));
            } catch (e) {
                reject(e);
            }
        });
    });
}

export class MeetingsService {
    constructor(island, settings) {
        this._island = island;
        this._settings = settings;
        this._source = null;
        this._timerId = 0;
        this._shownKey = '';
        this._links = new Map(); // event id → link | null | Promise
        this._toasted = new Set();
        this._cancel = new Gio.Cancellable();
        this.current = null; // {event, link}
        settings.connectObject(
            'changed::enable-meetings', () => this._sync(),
            'changed::meeting-lead-minutes', () => this._sync(),
            this);
        this._sync();
    }

    /** Tests can feed their own source: {getEvents(begin, end)} + 'changed'. */
    setSource(source) {
        this._testSource = source;
        this._sync();
    }

    _bindSource() {
        const src = this._testSource ?? Main.panel.statusArea.dateMenu?._eventSource ?? null;
        if (src === this._source)
            return src;
        this._source?.disconnectObject?.(this);
        this._source = src;
        src?.connectObject?.('changed', () => this._sync(), this);
        return src;
    }

    _sync() {
        if (this._destroyed)
            return;
        this._unschedule();
        const src = this._bindSource();
        if (!this._settings.get_boolean('enable-meetings') || !src) {
            this._show(null);
            return;
        }
        const now = GLib.get_real_time() / 1000;
        const lead = this._settings.get_int('meeting-lead-minutes');
        let events = [];
        try {
            events = src.getEvents(new Date(now - 2 * 60e3), new Date(now + 24 * 3600e3)) ?? [];
        } catch (e) {
            console.warn(`[ilha] agenda: ${e.message}`);
        }
        const event = upcomingEvent(events, now, lead);
        this._prune(events);
        this._show(event, now);

        // wake up again: often while a meeting is near, else when the next one enters the lead
        let sleep = MAX_SLEEP_MS;
        if (event) {
            sleep = TICK_MS;
        } else {
            for (const e of events) {
                const t = e.date.getTime() - lead * 60e3 - now;
                if (t > 0)
                    sleep = Math.min(sleep, t);
            }
        }
        this._timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, Math.max(1000, Math.round(sleep)), () => {
            this._timerId = 0;
            this._sync();
            return GLib.SOURCE_REMOVE;
        });
    }

    /** Forget links and toasts of events that left the calendar window. */
    _prune(events) {
        const ids = new Set(events.map(e => e.id));
        for (const id of this._links.keys()) {
            if (!ids.has(id) && typeof this._links.get(id)?.then !== 'function')
                this._links.delete(id);
        }
        for (const key of this._toasted) {
            if (!ids.has(key.slice(0, key.lastIndexOf('@'))))
                this._toasted.delete(key);
        }
    }

    _unschedule() {
        if (this._timerId)
            GLib.source_remove(this._timerId);
        this._timerId = 0;
    }

    _show(event, now) {
        if (!event) {
            this.current = null;
            this._shownKey = '';
            this._island.removeActivity(ID);
            return;
        }
        const start = event.date.getTime();
        const minutes = minutesUntil(start, now);
        const link = this._linkFor(event);
        this.current = {event, link, minutes};
        const text = meetingText(event.summary, minutes);
        const shownKey = `${event.id}|${text}|${link}`;
        if (shownKey !== this._shownKey) { // rebuilt only when something on it changes
            this._shownKey = shownKey;
            this._setActivity(text, minutes, link);
        }
        const key = `${event.id}@${start}`;
        if (minutes <= 1 && !this._toasted.has(key)) {
            this._toasted.add(key);
            this._toast(event, text, link);
        }
    }

    _setActivity(text, minutes, link) {
        this._island.setActivity(ID, {
            priority: minutes <= 1 ? 75 : 50,
            accent: BLUE,
            left: () => makeIcon('x-office-calendar-symbolic', 16, 'dil-meeting-icon'),
            center: text,
            marquee: true,
            right: () => link ? makeIcon('camera-web-symbolic', 14, 'dil-meeting-icon') : null,
            bubble: () => makeIcon('x-office-calendar-symbolic', 14, 'dil-meeting-icon'),
            tab: 'notifications', // the calendar lives there
            onClick: () => this.join(),
        });
    }

    _toast(event, text, link) {
        const at = GLib.DateTime.new_from_unix_local(Math.floor(event.date.getTime() / 1000));
        this._island.toast({
            id: `meeting-${event.id}`,
            kind: 'banner',
            icon: 'x-office-calendar-symbolic',
            title: text,
            subtitle: at ? fmt(_('Começa às {time}'), {time: at.format('%H:%M')}) : '',
            accent: BLUE,
            duration: 20000,
            tab: 'notifications',
            actions: link
                ? [{label: _('Entrar'), style: 'primary', onClick: () => this._open(link)}]
                : [{label: _('Abrir agenda'), onClick: () => openCalendar()}],
        });
    }

    /** The link once known; starts the lookup the first time. */
    _linkFor(event) {
        const known = this._links.get(event.id);
        if (typeof known === 'string' || known === null)
            return known;
        // a link in the title is known at once: the 1-minute toast must carry it
        const inSummary = findMeetingLink(event.summary);
        if (inSummary) {
            this._links.set(event.id, inSummary);
            return inSummary;
        }
        if (!known) {
            const p = this._lookup(event).catch(() => null).then(link => {
                if (this._destroyed)
                    return;
                this._links.set(event.id, link);
                if (!link)
                    return;
                // the toast already went out without it: update it in place if still there
                const toastId = `meeting-${event.id}`;
                if (this._island.hasToast?.(toastId))
                    this._toast(event, meetingText(event.summary, minutesUntil(event.date.getTime(), GLib.get_real_time() / 1000)), link);
                if (this.current?.event.id === event.id)
                    this._sync();
            });
            this._links.set(event.id, p);
        }
        return null;
    }

    async _lookup(event) {
        const inSummary = findMeetingLink(event.summary);
        if (inSummary)
            return inSummary;
        const ids = parseEventId(event.id);
        const eds = ids && await loadEds();
        if (!eds)
            return null;
        const {ECal, EDataServer} = eds;
        this._registry ??= await call(EDataServer.SourceRegistry, 'new', this._cancel);
        const source = this._registry.ref_source(ids.source);
        if (!source)
            return null;
        // one client per calendar, reused (each connect opens a D-Bus session with EDS)
        this._clients ??= new Map();
        let client = this._clients.get(ids.source);
        if (!client) {
            client = call(ECal.Client, 'connect', source, ECal.ClientSourceType.EVENTS, 10, this._cancel);
            this._clients.set(ids.source, client);
            client.catch(() => this._clients?.delete(ids.source));
        }
        client = await client;
        const res = await call(client, 'get_object', ids.uid, ids.rid || null, this._cancel);
        const comp = Array.isArray(res) ? res[res.length - 1] : res;
        if (!comp)
            return null;
        const ical = (comp.as_ical_string?.() ?? '').replace(/\r?\n[ \t]/g, '');
        return findMeetingLink(comp.get_location?.(), comp.get_description?.(), ical);
    }

    /** Click on the pill: into the call when there is a link, else the calendar. */
    join() {
        const link = this.current?.link;
        if (link)
            this._open(link);
        else
            openCalendar();
    }

    _open(uri) {
        try {
            Gio.AppInfo.launch_default_for_uri(uri, global.create_app_launch_context(0, -1));
        } catch (e) {
            console.warn(`[ilha] abrir reunião: ${e.message}`);
        }
    }

    destroy() {
        this._destroyed = true;
        this._cancel.cancel();
        this._clients?.clear();
        this._clients = null;
        this._unschedule();
        this._source?.disconnectObject?.(this);
        this._source = null;
        this._testSource = null;
        this._settings.disconnectObject(this);
        this._island.removeActivity(ID);
        this._island.removeToast?.(`meeting-${this.current?.event.id}`);
        this._links.clear();
        this._toasted.clear();
        this._registry = null;
        this.current = null;
    }
}

function openCalendar() {
    launchDesktop('org.gnome.Calendar.desktop', ['gnome-calendar']);
}
