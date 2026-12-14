// SPDX-License-Identifier: GPL-3.0-or-later
// Per-app notification rules (pure, unit tested).

export const RULES = ['normal', 'mute', 'pin'];
export const MAX_SEEN_APPS = 30;

/** 'normal' | 'mute' (history only, no banner) | 'pin' (stays until answered). */
export function appRule(rules, app) {
    const r = app ? rules?.[app] : undefined;
    return RULES.includes(r) ? r : 'normal';
}

/** Apps that ever notified, newest first, for the preferences list. */
export function rememberApp(seen, app, max = MAX_SEEN_APPS) {
    if (!app)
        return seen;
    return [app, ...seen.filter(a => a !== app)].slice(0, max);
}
