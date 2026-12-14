// SPDX-License-Identifier: GPL-3.0-or-later
// Settings export/import file format (pure, unit tested). Values are kept in
// GVariant text form so every key type round-trips; the caller parses and
// range-checks each one against the schema before applying it.

import {_} from './i18n.js';

export const BACKUP_FORMAT = 'island-dynamic-linux/settings';
export const BACKUP_VERSION = 1;

// Machine-specific or one-off state: never exported nor imported.
// quick-actions are shell commands: a backup from someone else must never install them.
const SKIP = new Set(['onboarded', 'notification-seen-apps', 'free-x', 'free-y', 'monitor', 'character-image', 'quick-actions', 'timer-dnd-held']);

export function exportable(key) {
    return !SKIP.has(key);
}

/** keys: string[]; text(key) → GVariant text. Returns the JSON string. */
export function buildBackup(keys, text) {
    const values = {};
    for (const k of [...keys].sort()) {
        if (exportable(k))
            values[k] = text(k);
    }
    return `${JSON.stringify({format: BACKUP_FORMAT, version: BACKUP_VERSION, values}, null, 2)}\n`;
}

/**
 * Validates the file and returns [[key, text]] for keys the schema knows.
 * Throws an Error with a user-facing message when the file is not a backup.
 */
export function parseBackup(json, knownKeys) {
    let data;
    try {
        data = JSON.parse(json);
    } catch {
        throw new Error(_('O arquivo não é um JSON válido'));
    }
    if (data?.format !== BACKUP_FORMAT || typeof data.values !== 'object' || data.values === null)
        throw new Error(_('O arquivo não é um backup da Ilha'));
    if (data.version > BACKUP_VERSION)
        throw new Error(_('Backup de uma versão mais nova da Ilha'));
    const known = new Set(knownKeys);
    return Object.entries(data.values)
        .filter(([k, v]) => known.has(k) && exportable(k) && typeof v === 'string');
}
