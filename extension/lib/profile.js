// SPDX-License-Identifier: GPL-3.0-or-later
// The user's profile: display name and mascot character. Shared by the shell
// side and the preferences app; no St/Shell/Gtk, so plain gjs can test it.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export const NAME_MAX = 24;

/** Trimmed, single line, at most NAME_MAX characters (never splits an emoji). */
export function normalizeDisplayName(s) {
    const flat = String(s ?? '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
    return [...flat].slice(0, NAME_MAX).join('').trim();
}

// ---------------------------------------------------------- characters ---

export const CUSTOM_ID = 'custom';
export const GRUMETE_ID = 'grumete';
const LICENSES = new Set(['CC0-1.0', 'CC-BY-4.0', 'CC-BY-SA-4.0', 'GPL-3.0-or-later']);
const GRUMETE = {
    id: GRUMETE_ID, name: 'Grumete', file: 'grumete.png',
    author: 'Renato Vieira', license: 'GPL-3.0-or-later', source: '(original)',
};

/**
 * Characters from characters.json: only entries with an id, a name and an
 * allowed licence; the first of a repeated id wins; Grumete always leads.
 * @param {string} text
 * @returns {Array<{id: string, name: string, file: string, author: string, license: string, source: string}>}
 */
export function parseManifest(text) {
    let raw;
    try {
        raw = JSON.parse(text);
    } catch {
        return [GRUMETE];
    }
    const seen = new Set();
    const out = [];
    for (const c of Array.isArray(raw) ? raw : []) {
        if (!c?.id || !c.name || !LICENSES.has(c.license) || seen.has(c.id))
            continue;
        seen.add(c.id);
        out.push(c);
    }
    if (!seen.has(GRUMETE_ID))
        out.unshift(GRUMETE);
    else if (out[0].id !== GRUMETE_ID)
        out.unshift(...out.splice(out.findIndex(c => c.id === GRUMETE_ID), 1));
    return out;
}

/**
 * What the mascot should look like. Anything missing falls back to Grumete.
 * @returns {{type: 'grumete'} | {type: 'image', path: string}}
 */
export function resolveCharacter(id, customPath, manifest, dir, exists) {
    if (id === CUSTOM_ID)
        return customPath && exists(customPath) ? {type: 'image', path: customPath} : {type: 'grumete'};
    const c = manifest.find(m => m.id === id);
    if (!c || c.id === GRUMETE_ID || !c.file)
        return {type: 'grumete'};
    const path = `${dir}/${c.file}`;
    return exists(path) ? {type: 'image', path} : {type: 'grumete'};
}

/**
 * Copy the user's picture into <dataDir>/island-dynamic-linux so it survives
 * the original being moved. Older copies go; a fresh name each time makes the
 * shell notice the new picture.
 * @param {Gio.File} file a PNG or SVG
 * @param {string} dataDir usually GLib.get_user_data_dir()
 * @returns {string} the copy's path
 */
export function copyCustomImage(file, dataDir) {
    const ext = /\.svg$/i.test(file.get_basename() ?? '') ? 'svg' : 'png';
    const dir = GLib.build_filenamev([dataDir, 'island-dynamic-linux']);
    GLib.mkdir_with_parents(dir, 0o755);
    const folder = Gio.File.new_for_path(dir);
    // copy first: if it fails, the current image is still there
    const dest = folder.get_child(`character-${GLib.uuid_string_random()}.${ext}`);
    file.copy(dest, Gio.FileCopyFlags.OVERWRITE, null, null);
    const old = folder.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
    for (let info; (info = old.next_file(null));) {
        const name = info.get_name();
        if (name.startsWith('character-') && name !== dest.get_basename())
            folder.get_child(name).delete(null);
    }
    return dest.get_path();
}
