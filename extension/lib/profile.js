// SPDX-License-Identifier: GPL-3.0-or-later
// The user's profile: display name and mascot character. Pure logic, shared by
// the shell side and the preferences app (and unit-tested with plain gjs).

export const NAME_MAX = 24;

/** Trimmed, single line, at most NAME_MAX characters (never splits an emoji). */
export function normalizeDisplayName(s) {
    const flat = String(s ?? '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
    return [...flat].slice(0, NAME_MAX).join('').trim();
}
