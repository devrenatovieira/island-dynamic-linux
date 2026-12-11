// SPDX-License-Identifier: GPL-3.0-or-later
// The island's background while music leads: the cover's colour, darkened so
// white text stays readable. Pure, so plain gjs can test it.

const STRENGTH = 0.35; // 255 * 0.35 ≈ 89: even a white cover gives a dark grey

/**
 * @param {?string} hex the cover's colour (#rrggbb), or null for plain black
 * @param {number} alpha the island's opacity, 0..1
 * @returns {string} a CSS rgba() colour
 */
export function islandTint(hex, alpha) {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex ?? '');
    const [r, g, b] = m ? m.slice(1).map(x => Math.round(parseInt(x, 16) * STRENGTH)) : [0, 0, 0];
    return `rgba(${r},${g},${b},${alpha})`;
}
