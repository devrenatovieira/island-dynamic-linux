// SPDX-License-Identifier: GPL-3.0-or-later
// Pure logic of the clipboard history (no Shell imports, unit tested).

export const MAX_ITEMS = 7;

// Password managers (KeePassXC, Bitwarden, 1Password…) mark secrets with this
// target so clipboard histories skip them.
const SECRET_MIMES = ['x-kde-passwordManagerHint', 'application/x-kde-passwordManagerHint'];

export const COPIED_FILES_MIME = 'x-special/gnome-copied-files';

/** True when the clipboard offer is a secret that must never be stored. */
export function isSecret(mimetypes) {
    return (mimetypes ?? []).some(m => SECRET_MIMES.includes(m));
}

/**
 * Newest first, at most `max` items. An item already in the list (same key)
 * moves to the top instead of being duplicated. Returns a new array.
 */
export function pushItem(items, item, max = MAX_ITEMS) {
    return [item, ...items.filter(i => i.key !== item.key)].slice(0, max);
}

/** Nautilus' "x-special/gnome-copied-files": "copy|cut\nuri\nuri…". */
export function parseCopiedFiles(text) {
    const [action, ...rest] = (text ?? '').split('\n');
    if (action !== 'copy' && action !== 'cut')
        return null;
    const uris = rest.map(s => s.trim()).filter(Boolean);
    return uris.length ? {action, uris} : null;
}

/** One line for the list: whitespace collapsed, cut at `max` chars. */
export function previewText(text, max = 200) {
    const flat = (text ?? '').replace(/\s+/g, ' ').trim();
    return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

// whole words of the wm_class ("app.drey.Warp" is a file sender, not a terminal)
const TERMINALS = /(^|[.\-_ ])(gnome-terminal(-server)?|terminal|console|kgx|ptyxis|kitty|alacritty|wezterm(-gui)?|ghostty|konsole|xterm|uxterm|foot(client)?|tilix|terminator|blackbox|rio|warpterminal|dev\.warp\.Warp)($|[.\-_ ])/i;

/** Terminals paste with Ctrl+Shift+V (Ctrl+V is a control character there). */
export function isTerminal(wmClass) {
    return Boolean(wmClass) && TERMINALS.test(wmClass);
}
