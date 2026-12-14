// SPDX-License-Identifier: GPL-3.0-or-later
// Next meeting: which calendar event to announce and its video-call link.
// Pure functions so they can be unit tested without the Shell.

import {_, fmt} from './i18n.js';

// Meet, Teams, Zoom (also Zoom's vanity sub-domains), Jitsi and Webex
const LINK_RE = new RegExp([
    'https://meet\\.google\\.com/[a-z0-9-]+',
    'https://teams\\.microsoft\\.com/l/meetup-join/[^\\s<>"\']+',
    'https://teams\\.live\\.com/meet/[^\\s<>"\']+',
    'https://(?:[a-z0-9-]+\\.)?zoom\\.us/(?:j|my|w)/[^\\s<>"\']+',
    'https://meet\\.jit\\.si/[^\\s<>"\']+',
    'https://[a-z0-9-]+\\.webex\\.com/[^\\s<>"\']+',
].join('|'), 'i');

/** The first video-call link in any of the texts, or null. */
export function findMeetingLink(...texts) {
    for (const text of texts) {
        if (typeof text !== 'string' || !text)
            continue;
        const m = text.match(LINK_RE);
        if (m)
            return m[0].replace(/[).,;>\]]+$/, '');
    }
    return null;
}

/**
 * The event to show now: started less than a minute ago or starting within
 * `leadMin` minutes; all-day events (24 h or longer) are skipped.
 * events: [{id, summary, date: Date, end: Date}]; now: ms since epoch.
 */
export function upcomingEvent(events, now, leadMin) {
    let best = null;
    for (const e of events ?? []) {
        const start = e.date?.getTime?.();
        const end = e.end?.getTime?.() ?? start;
        if (!Number.isFinite(start))
            continue;
        if (end - start >= 24 * 3600e3)
            continue;
        if (start - now > leadMin * 60e3 || now - start > 60e3)
            continue;
        if (!best || start < best.date.getTime())
            best = e;
    }
    return best;
}

/** Whole minutes until `start` (ceil), 0 once it began. */
export function minutesUntil(start, now) {
    return Math.max(0, Math.ceil((start - now) / 60e3));
}

/** "Daily em 5 min", "Daily agora". */
export function meetingText(summary, minutes) {
    const name = (summary ?? '').trim() || _('Reunião');
    return minutes > 0 ? fmt(_('{meeting} em {m} min'), {meeting: name, m: minutes}) : fmt(_('{meeting} agora'), {meeting: name});
}

/** Calendar server ids are "<source uid>\n<event uid>\n<recurrence id>". */
export function parseEventId(id) {
    const [source = '', uid = '', rid = ''] = String(id ?? '').split('\n');
    return source && uid ? {source, uid, rid} : null;
}
