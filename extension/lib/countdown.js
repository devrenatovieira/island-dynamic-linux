// SPDX-License-Identifier: GPL-3.0-or-later
// The usage badge next to the AI activity: time left until the 5-hour window
// renews, then the share used ("3h15 30%"). Pure, so plain gjs can test it.

/**
 * @param {number} percent share of the 5-hour window used
 * @param {?number} resetsAt when the window renews, epoch seconds
 * @param {number} now epoch seconds
 * @returns {string}
 */
export function usageBadge(percent, resetsAt, now) {
    const secs = resetsAt ? resetsAt - now : 0;
    if (secs <= 0)
        return `5h ${percent}%`;
    const mins = Math.max(1, Math.floor(secs / 60));
    const h = Math.floor(mins / 60), m = mins % 60;
    const left = h ? `${h}h${String(m).padStart(2, '0')}` : `${m}m`;
    return `${left} ${percent}%`;
}
