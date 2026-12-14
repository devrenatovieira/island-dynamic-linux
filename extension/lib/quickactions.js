// SPDX-License-Identifier: GPL-3.0-or-later
// The user's quick actions (setting `quick-actions`, a(sss): name, command,
// icon name). Pure, so plain gjs can test it.

export const DEFAULT_ACTION_ICON = 'system-run-symbolic';

/** Usable actions: trimmed, without a name or command they are dropped. */
export function normalizeActions(tuples) {
    const out = [];
    for (const t of tuples ?? []) {
        if (!Array.isArray(t))
            continue;
        const [name, command, icon] = t.map(v => (typeof v === 'string' ? v.trim() : ''));
        if (name && command)
            out.push({name, command, icon: icon || DEFAULT_ACTION_ICON});
    }
    return out;
}

/** A new tuple list with the action appended, or null when name/command are empty. */
export function addAction(tuples, {name = '', command = '', icon = ''} = {}) {
    name = name.trim();
    command = command.trim();
    if (!name || !command)
        return null;
    return [...(tuples ?? []), [name, command, icon.trim()]];
}

/** A new tuple list without the action at `index`. */
export function removeAction(tuples, index) {
    return (tuples ?? []).filter((_t, i) => i !== index);
}
