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
