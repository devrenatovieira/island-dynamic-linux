// SPDX-License-Identifier: GPL-3.0-or-later
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import Soup from 'gi://Soup?version=3.0';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {_} from './i18n.js';
import {FAVICON_MAX, isFaviconImage} from './web.js';

Gio._promisify(Gio.File.prototype, 'load_contents_async');
Gio._promisify(Gio.File.prototype, 'replace_contents_async');
Gio._promisify(Gio.File.prototype, 'enumerate_children_async');
Gio._promisify(Gio.File.prototype, 'query_filesystem_info_async');
Gio._promisify(Gio.FileEnumerator.prototype, 'next_files_async');
Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async');
Gio._promisify(Soup.Session.prototype, 'send_and_read_async');
Gio._promisify(Gio.DBusConnection.prototype, 'call');
Gio._promisify(Gio.DBusProxy, 'new_for_bus', 'new_for_bus_finish');

export const CACHE_DIR = GLib.build_filenamev([GLib.get_user_cache_dir(), 'island-dynamic-linux']);

const decoder = new TextDecoder();

export function toGicon(icon) {
    if (!icon)
        return null;
    if (icon instanceof Gio.Icon)
        return icon;
    if (typeof icon === 'string') {
        if (icon.startsWith('/') || icon.startsWith('file://'))
            return Gio.FileIcon.new(icon.startsWith('/') ? Gio.File.new_for_path(icon) : Gio.File.new_for_uri(icon));
        return Gio.ThemedIcon.new_with_default_fallbacks(icon);
    }
    return null;
}

export function iconName(icon) {
    if (!icon)
        return '';
    if (typeof icon === 'string')
        return icon;
    try {
        return icon.to_string() ?? '';
    } catch {
        return '';
    }
}

export function makeIcon(icon, size = 16, styleClass = '') {
    return new St.Icon({gicon: toGicon(icon), icon_size: size, style_class: styleClass});
}

export function label(text = '', styleClass = '', {ellipsize = true, xExpand = false, lines = 1} = {}) {
    const l = new St.Label({text, style_class: styleClass, x_expand: xExpand, y_align: 2 /* CENTER */});
    if (ellipsize)
        l.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    if (lines > 1) {
        l.clutter_text.line_wrap = true;
        l.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        l.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    }
    return l;
}

export function formatClock(seconds) {
    seconds = Math.max(0, Math.round(seconds));
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    const mm = h ? String(m).padStart(2, '0') : String(m);
    return `${h ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`;
}

export function formatTokens(n) {
    if (!Number.isFinite(n))
        return '—';
    if (n >= 1e9)
        return `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)}B`;
    if (n >= 1e6)
        return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
    if (n >= 1e3)
        return `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k`;
    return String(Math.round(n));
}

export function formatBytesRate(bps) {
    if (bps >= 1e6)
        return `${(bps / 1e6).toFixed(1)} MB/s`;
    if (bps >= 1e3)
        return `${Math.round(bps / 1e3)} kB/s`;
    return `${Math.round(bps)} B/s`;
}

export function timeAgo(ms) {
    const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (s < 45)
        return _('agora');
    if (s < 3600)
        return `${Math.round(s / 60)} min`;
    if (s < 86400)
        return `${Math.round(s / 3600)} h`;
    return `${Math.round(s / 86400)} d`;
}

export function hexToRgb(hex) {
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex ?? '');
    return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [10, 132, 255];
}

export function rgba(hex, alpha) {
    const [r, g, b] = hexToRgb(hex);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
}

export async function readText(path, cancellable = null) {
    const [bytes] = await Gio.File.new_for_path(path).load_contents_async(cancellable);
    return decoder.decode(bytes);
}

export function readTextSync(path) {
    try {
        const [ok, bytes] = GLib.file_get_contents(path);
        return ok ? decoder.decode(bytes) : '';
    } catch {
        return '';
    }
}

export async function listDir(path, cancellable = null) {
    const dir = Gio.File.new_for_path(path);
    const out = [];
    let enumerator;
    try {
        enumerator = await dir.enumerate_children_async('standard::name,standard::type,time::modified',
            Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_LOW, cancellable);
    } catch {
        return out;
    }
    for (;;) {
        // eslint-disable-next-line no-await-in-loop
        const infos = await enumerator.next_files_async(64, GLib.PRIORITY_LOW, cancellable);
        if (!infos.length)
            break;
        for (const info of infos)
            out.push({name: info.get_name(), path: GLib.build_filenamev([path, info.get_name()]), mtime: info.get_modification_date_time()?.to_unix() ?? 0});
    }
    enumerator.close(null);
    return out;
}

/** Run argv and return stdout; kills the child after `timeoutSec`. */
export async function spawnCapture(argv, {timeoutSec = 30, cancellable = null, cwd = null} = {}) {
    const launcher = new Gio.SubprocessLauncher({
        flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE,
    });
    if (cwd)
        launcher.set_cwd(cwd);
    const proc = launcher.spawnv(argv);
    const readCancel = new Gio.Cancellable();
    const parentId = cancellable ? cancellable.connect(() => readCancel.cancel()) : 0;
    let timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, timeoutSec, () => {
        timeoutId = 0;
        proc.force_exit();
        readCancel.cancel();
        return GLib.SOURCE_REMOVE;
    });
    try {
        const [stdout] = await proc.communicate_utf8_async(null, readCancel);
        return stdout ?? '';
    } finally {
        if (timeoutId)
            GLib.source_remove(timeoutId);
        if (parentId)
            cancellable.disconnect(parentId);
    }
}

export function spawnDetached(argv) {
    try {
        Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
        return true;
    } catch (e) {
        console.warn(`[ilha] não foi possível executar ${argv[0]}: ${e.message}`);
        return false;
    }
}

export function launchDesktop(id, fallbackArgv = null) {
    const app = Shell.AppSystem.get_default().lookup_app(id);
    if (app) {
        app.activate();
        return;
    }
    if (fallbackArgv)
        spawnDetached(fallbackArgv);
}

/** Open a file or folder URI with its default app; false when nothing could open it. */
export function openUri(uri) {
    try {
        return Gio.AppInfo.launch_default_for_uri(uri, global.create_app_launch_context(0, -1));
    } catch (e) {
        console.warn(`[ilha] não foi possível abrir ${uri}: ${e.message}`);
        return false;
    }
}

// ---------------------------------------------------------------- covers ---

let _soup = null;
const _colorCache = new Map();

function soup() {
    if (!_soup)
        _soup = new Soup.Session({timeout: 10, user_agent: 'island-dynamic-linux'});
    return _soup;
}

export function disposeNetwork() {
    _soup?.abort();
    _soup = null;
    _colorCache.clear();
    _faviconMisses.clear();
}

/** Resolve an MPRIS art URL to a local path, downloading remote art once. */
export async function resolveCover(url, cancellable = null) {
    if (!url)
        return null;
    if (url.startsWith('file://'))
        return Gio.File.new_for_uri(url).get_path();
    if (url.startsWith('/'))
        return url;
    if (!/^https?:\/\//.test(url))
        return null;
    const name = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA1, url, -1);
    const dir = GLib.build_filenamev([CACHE_DIR, 'covers']);
    const path = GLib.build_filenamev([dir, `${name}.img`]);
    if (GLib.file_test(path, GLib.FileTest.EXISTS))
        return path;
    GLib.mkdir_with_parents(dir, 0o700);
    const msg = Soup.Message.new('GET', url);
    if (!msg)
        return null;
    const bytes = await soup().send_and_read_async(msg, GLib.PRIORITY_LOW, cancellable);
    if (msg.get_status() !== Soup.Status.OK)
        return null;
    await Gio.File.new_for_path(path).replace_contents_async(bytes.toArray(), null, false,
        Gio.FileCreateFlags.REPLACE_DESTINATION, cancellable);
    return path;
}

const _faviconMisses = new Set();

/**
 * The site's own /favicon.ico, fetched once from the site that is already
 * playing (no third-party favicon service) and cached per host.
 * @returns {Promise<string|null>} local path
 */
export async function resolveFavicon(site, cancellable = null) {
    if (!site?.host || _faviconMisses.has(site.host))
        return null;
    const dir = GLib.build_filenamev([CACHE_DIR, 'favicons']);
    // hashed: the cache folder is not a readable list of every site that played
    const name = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, site.host, -1).slice(0, 32);
    const path = GLib.build_filenamev([dir, `${name}.ico`]);
    if (GLib.file_test(path, GLib.FileTest.EXISTS))
        return path;
    const msg = Soup.Message.new('GET', `${site.origin}/favicon.ico`);
    if (!msg)
        return null;
    try {
        const bytes = await soup().send_and_read_async(msg, GLib.PRIORITY_LOW, cancellable);
        const size = bytes.get_size();
        const data = size && size <= FAVICON_MAX ? bytes.toArray() : null;
        // many sites answer /favicon.ico with an HTML page and status 200
        if (msg.get_status() !== Soup.Status.OK || !data || !isFaviconImage(data.subarray(0, 64), size)) {
            _faviconMisses.add(site.host); // don't ask again this session
            return null;
        }
        GLib.mkdir_with_parents(dir, 0o700);
        await Gio.File.new_for_path(path).replace_contents_async(data, null, false,
            Gio.FileCreateFlags.REPLACE_DESTINATION, cancellable);
        return path;
    } catch (e) {
        if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
            _faviconMisses.add(site.host); // offline or refused: not again this session
        return null;
    }
}

/** A vivid representative colour of an image, as #rrggbb (null if unreadable). */
export function dominantColor(path) {
    if (!path)
        return null;
    if (_colorCache.has(path))
        return _colorCache.get(path);
    let color = null;
    try {
        const pixbuf = GdkPixbuf.Pixbuf.new_from_file_at_scale(path, 24, 24, false);
        const data = pixbuf.read_pixel_bytes().toArray();
        const n = pixbuf.get_n_channels();
        const stride = pixbuf.get_rowstride();
        let r = 0, g = 0, b = 0, wsum = 0;
        for (let y = 0; y < pixbuf.get_height(); y++) {
            for (let x = 0; x < pixbuf.get_width(); x++) {
                const i = y * stride + x * n;
                const pr = data[i], pg = data[i + 1], pb = data[i + 2];
                const max = Math.max(pr, pg, pb), min = Math.min(pr, pg, pb);
                const sat = max ? (max - min) / max : 0;
                const lum = max / 255;
                // favour saturated, mid-bright pixels: that is what the eye calls "the colour"
                const w = 0.05 + sat * sat * (lum > 0.15 ? 1 : 0.2) * (lum < 0.97 ? 1 : 0.3);
                r += pr * w; g += pg * w; b += pb * w; wsum += w;
            }
        }
        if (wsum > 0) {
            let [cr, cg, cb] = [r / wsum, g / wsum, b / wsum];
            // lift dark colours so they read on a black island
            const max = Math.max(cr, cg, cb);
            if (max < 150) {
                const k = 150 / Math.max(max, 1);
                cr *= k; cg *= k; cb *= k;
            }
            const hex = v => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0');
            color = `#${hex(cr)}${hex(cg)}${hex(cb)}`;
        }
    } catch {
        color = null;
    }
    _colorCache.set(path, color);
    if (_colorCache.size > 64)
        _colorCache.delete(_colorCache.keys().next().value);
    return color;
}

// --------------------------------------------------------------- windows ---

function parentPid(pid) {
    const stat = readTextSync(`/proc/${pid}/stat`);
    const close = stat.lastIndexOf(')');
    if (close < 0)
        return 0;
    return Number(stat.slice(close + 2).split(' ')[1]) || 0;
}

/** Focus the window that owns `pid` or one of its ancestors (a terminal). */
export function focusProcessWindow(pid) {
    const windows = global.display.get_tab_list(0 /* Meta.TabList.NORMAL */, null);
    const byPid = new Map();
    for (const w of windows) {
        const p = w.get_pid();
        if (p > 0 && !byPid.has(p))
            byPid.set(p, w);
    }
    let current = pid;
    for (let i = 0; i < 24 && current > 1; i++) {
        const win = byPid.get(current);
        if (win) {
            Main.activateWindow(win);
            return true;
        }
        current = parentPid(current);
    }
    return false;
}
