// SPDX-License-Identifier: GPL-3.0-or-later
// Translations for the Shell side and for Personalizar Ilha (prefs process).
//
// The msgids are Portuguese (the source language) and po/ ships English.
// Plain gettext only translates into languages that have a catalog, so a
// German desktop would show Portuguese. English is the fallback instead,
// decided from GLib.get_language_names() in order:
//   - a 'pt' entry comes first             -> the msgid as written;
//   - an entry with a shipped catalog (en) -> gettext (GLib.dgettext);
//   - neither (de, ja, C...)               -> English, read straight from en.mo.
// The English fallback reads the .mo itself because the process locale can't
// be switched: the Shell is one process for every extension (LANGUAGE and
// setlocale are global) and gettext ignores LANGUAGE under the C locale.
// The Shell's gettext helpers (extension.js / prefs.js exports) are the same
// GLib.dgettext call on this domain, but they find the extension from the call
// stack (so they throw at module scope, before the extension object exists)
// and have a different import path in each process; this module works in both
// and in plain gjs (unit tests), where no catalog is installed: strings stay PT.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {bindtextdomain} from 'gettext';

const DOMAIN = 'island-dynamic-linux';
const EXT_DIR = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent();

function localeDirs() {
    const own = EXT_DIR.get_child('locale');
    const dirs = GLib.get_system_data_dirs().map(d => GLib.build_filenamev([d, 'locale']));
    return own.query_exists(null) ? [own.get_path(), ...dirs] : dirs;
}

function catalogPath(lang) {
    for (const dir of localeDirs()) {
        const path = GLib.build_filenamev([dir, lang, 'LC_MESSAGES', `${DOMAIN}.mo`]);
        if (GLib.file_test(path, GLib.FileTest.EXISTS))
            return path;
    }
    return null;
}

// GNU .mo: header (magic, revision, count, originals offset, translations
// offset), then two tables of (length, offset) pairs. Plural entries are
// "singular\0plural" -> "form0\0form1".
function readCatalog(path) {
    const map = new Map();
    if (!path)
        return map;
    try {
        const [, bytes] = GLib.file_get_contents(path);
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const le = view.getUint32(0, true) === 0x950412de;
        const u32 = at => view.getUint32(at, le);
        const decoder = new TextDecoder('utf-8');
        const str = (table, i) => {
            const len = u32(table + i * 8), off = u32(table + i * 8 + 4);
            return decoder.decode(bytes.subarray(off, off + len));
        };
        const n = u32(8), orig = u32(12), trans = u32(16);
        for (let i = 0; i < n; i++) {
            const id = str(orig, i);
            if (!id)
                continue; // the header
            const text = str(trans, i);
            map.set(id, text);
            // like gettext, a plural entry also answers its singular msgid
            if (id.includes('\0') && !map.has(id.split('\0')[0]))
                map.set(id.split('\0')[0], text.split('\0')[0]);
        }
    } catch (e) {
        console.warn(`[ilha] catálogo ${path} ilegível: ${e.message}`);
    }
    return map;
}

/**
 * @param {string[]} languages - as GLib.get_language_names() returns them
 * @returns {{gettext: function(string): string, ngettext: function(string, string, number): string}}
 */
export function translatorFor(languages) {
    let mode = 'english';
    for (const lang of languages) {
        if (/^pt(?:[_.@]|$)/.test(lang)) {
            mode = 'source';
            break;
        }
        if (lang !== 'C' && lang !== 'POSIX' && catalogPath(lang)) {
            mode = 'gettext';
            break;
        }
    }
    if (mode === 'source') {
        return {
            gettext: s => s,
            ngettext: (s, p, n) => n === 1 ? s : p,
        };
    }
    const own = EXT_DIR.get_child('locale');
    if (own.query_exists(null))
        bindtextdomain(DOMAIN, own.get_path());
    let english = null;
    const en = () => (english ??= readCatalog(catalogPath('en')));
    const enGettext = s => en().get(s) || s;
    const enNgettext = (s, p, n) => {
        const forms = en().get(`${s}\0${p}`)?.split('\0');
        return forms?.[n === 1 ? 0 : 1] || (n === 1 ? s : p);
    };
    if (mode === 'english')
        return {gettext: enGettext, ngettext: enNgettext};
    // a catalog for the user's language: gettext; what it leaves untranslated
    // (or all of it, under LANG=C with LANGUAGE=en) still gets English
    return {
        gettext: s => {
            const t = GLib.dgettext(DOMAIN, s);
            return t !== s ? t : enGettext(s);
        },
        ngettext: (s, p, n) => {
            const t = GLib.dngettext(DOMAIN, s, p, n);
            return t !== (n === 1 ? s : p) ? t : enNgettext(s, p, n);
        },
    };
}

let current = null;
const tr = () => (current ??= translatorFor(GLib.get_language_names()));

/** @param {string} s - Portuguese msgid */
export function _(s) {
    return tr().gettext(s);
}

/**
 * @param {string} s - Portuguese singular msgid
 * @param {string} p - Portuguese plural msgid
 * @param {number} n
 */
export function ngettext(s, p, n) {
    return tr().ngettext(s, p, n);
}

/**
 * Fills named placeholders, so a translation may reorder them:
 * fmt(_('{n} de {total}'), {n: 1, total: 3}) -> '1 de 3'.
 *
 * @param {string} template
 * @param {Object<string, *>} values
 */
export function fmt(template, values) {
    return template.replace(/\{(\w+)\}/g, (m, k) => k in values ? String(values[k]) : m);
}
