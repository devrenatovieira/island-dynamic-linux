// SPDX-License-Identifier: GPL-3.0-or-later
// Ticker-tape text: when it doesn't fit, the whole text slides by and starts
// over, like a shop sign. Pure plan here; the widget lives in widgets.js.

/**
 * @param {number} textWidth natural width of the text
 * @param {number} boxWidth width it gets on screen
 * @param {{speed?: number, gap?: number}} opts px per second, space before the repeat
 * @returns {{scroll: boolean, distance: number, durationMs: number}}
 */
export function marqueePlan(textWidth, boxWidth, {speed = 30, gap = 32} = {}) {
    if (boxWidth <= 0 || textWidth <= boxWidth)
        return {scroll: false, distance: 0, durationMs: 0};
    const distance = Math.round(textWidth + gap);
    return {scroll: true, distance, durationMs: Math.round(distance / speed * 1000)};
}
