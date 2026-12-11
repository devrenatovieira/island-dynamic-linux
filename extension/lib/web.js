// SPDX-License-Identifier: GPL-3.0-or-later
// Media playing in a web browser: which site it is, and how "skip" should
// behave when the page offers no next/previous video.

import GLib from 'gi://GLib';

/**
 * The site behind a media URL, or null for local files and junk.
 * @param {string} url
 * @returns {{host: string, origin: string} | null}
 */
export function siteOf(url) {
    if (!url || !/^https?:\/\//i.test(url))
        return null;
    try {
        const uri = GLib.Uri.parse(url, GLib.UriFlags.NONE);
        const hostname = uri.get_host();
        if (!hostname)
            return null;
        const port = uri.get_port();
        const hostPort = port > 0 ? `${hostname}:${port}` : hostname;
        return {host: hostPort.replace(/^www\./i, ''), origin: `${uri.get_scheme()}://${hostPort}`};
    } catch {
        return null;
    }
}

/**
 * 'track' when the player knows next/previous, 'seek' (±10 s) when it only
 * has a seek bar, like most web videos, 'none' otherwise.
 * @param {{canNext: boolean, canPrevious: boolean, canSeek: boolean}} p
 * @returns {'track' | 'seek' | 'none'}
 */
export function skipMode(p, {seek = true} = {}) {
    if (p.canNext || p.canPrevious)
        return 'track';
    return seek && p.canSeek ? 'seek' : 'none';
}

/** Bigger than this a "favicon" is not worth keeping in the shell's memory. */
export const FAVICON_MAX = 256 * 1024;

/**
 * Whether a /favicon.ico download really is an image: many sites answer that
 * path with an HTML page and status 200. Checked by the file's first bytes.
 * @param {ArrayLike<number>} head the first bytes (a few dozen are enough)
 * @param {number} [size] the whole download's size
 */
export function isFaviconImage(head, size = head.length) {
    if (!size || size > FAVICON_MAX || !head.length)
        return false;
    const at = (...sig) => sig.every((v, i) => head[i] === v);
    if (at(0, 0, 1, 0) || at(0x89, 0x50, 0x4e, 0x47) || at(0x47, 0x49, 0x46) || at(0xff, 0xd8, 0xff))
        return true;
    const text = String.fromCharCode(...Array.from(head).slice(0, 64)).trimStart().toLowerCase();
    if (text.startsWith('riff') && text.slice(8, 12) === 'webp')
        return true;
    return text.startsWith('<svg') || (text.startsWith('<?xml') && text.includes('<svg'));
}
