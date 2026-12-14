// SPDX-License-Identifier: GPL-3.0-or-later
// Files the island can open: the desktop's recently used list
// (~/.local/share/recently-used.xbel, written by GTK apps) and copied files.
// Pure, so plain gjs can test it.

export const RECENT_MAX = 5;

const ENTITIES = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'"};

function unescapeXml(s) {
    return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
        if (e[0] === '#') {
            const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
            return Number.isFinite(code) ? String.fromCodePoint(code) : m;
        }
        return ENTITIES[e] ?? m;
    });
}

/** "2024-05-01T10:20:30.123456Z" → ms since the epoch (0 if unreadable). */
export function parseXbelTime(text) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?Z$/.exec(text ?? '');
    if (!m)
        return 0;
    const ms = m[7] ? Number(m[7].slice(0, 3).padEnd(3, '0')) : 0;
    return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], ms);
}

/** The file name of a URI, decoded ("file:///a/b%20c.txt" → "b c.txt"). */
export function uriName(uri) {
    const last = (uri ?? '').replace(/\/+$/, '').split('/').pop() ?? '';
    try {
        return decodeURIComponent(last);
    } catch {
        return last;
    }
}

/**
 * Local files in a recently-used.xbel, newest first (by the latest of
 * modified/visited/added), at most `limit`, skipping files that no longer
 * exist. `exists(uri)` is only asked about candidates, in order.
 * @param {string} text xbel contents
 * @returns {Array<{uri: string, name: string, time: number}>}
 */
export function parseRecentFiles(text, {limit = RECENT_MAX, exists = () => true} = {}) {
    const all = [];
    for (const [, attrs] of (text ?? '').matchAll(/<bookmark\s([^>]*)>/g)) {
        const a = {};
        for (const [, k, v] of attrs.matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g))
            a[k] = unescapeXml(v);
        if (!a.href?.startsWith('file:///'))
            continue;
        const time = Math.max(parseXbelTime(a.modified), parseXbelTime(a.visited), parseXbelTime(a.added));
        all.push({uri: a.href, name: uriName(a.href), time});
    }
    all.sort((x, y) => y.time - x.time);
    const out = [];
    const seen = new Set();
    // each check is a stat on the Shell's main loop: bounded, and never on
    // network mounts (gvfs FUSE paths can hang)
    let checks = limit * 4;
    for (const f of all) {
        if (out.length >= limit || checks <= 0)
            break;
        if (seen.has(f.uri) || /^file:\/\/\/run\/user\/\d+\/(gvfs|doc)\//.test(f.uri))
            continue;
        seen.add(f.uri);
        checks--;
        if (exists(f.uri))
            out.push(f);
    }
    return out;
}

/** The folder that holds `uri` ("file:///a/b.txt" → "file:///a"). */
export function parentUri(uri) {
    const trimmed = (uri ?? '').replace(/\/+$/, '');
    const i = trimmed.lastIndexOf('/');
    const parent = i >= 0 ? trimmed.slice(0, i) : trimmed;
    return /^[a-z]+:\/\/$/i.test(parent) ? `${parent}/` : parent; // the root keeps its slash
}

/** What "Abrir" opens for copied files: the file itself, or the folder of several. */
export function openTarget(uris) {
    if (!uris?.length)
        return null;
    return uris.length === 1 ? uris[0] : parentUri(uris[0]);
}
