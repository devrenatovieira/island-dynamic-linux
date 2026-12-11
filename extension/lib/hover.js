// SPDX-License-Identifier: GPL-3.0-or-later
// What hovering a toast does. Only app notifications get the full preview;
// everything else (Claude's prompts, AI, battery, timer...) keeps the old
// behaviour. A critical notification survives the pointer leaving.

/**
 * @param {object|null} t the toast on screen
 * @returns {{preview: boolean, dismissOnLeave: boolean}}
 */
export function hoverPolicy(t, {preview: allowed = true} = {}) {
    const preview = allowed && t?.source === 'notification';
    return {preview, dismissOnLeave: preview && !t.sticky};
}
