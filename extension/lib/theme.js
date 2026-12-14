// SPDX-License-Identifier: GPL-3.0-or-later
// Ready-made looks for the island. Each theme adjusts the inline background
// style the island computes every frame (opacity, shadow, border); its CSS
// class (dil-theme-<id>) carries the rest. Pure, so plain gjs can test it.

export const THEMES = ['classic', 'glass', 'glow', 'minimal'];

const GLASS_ALPHA = 0.62;

function rgba(hex, alpha) {
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex ?? '');
    const [r, g, b] = m ? m.slice(1).map(x => parseInt(x, 16)) : [10, 132, 255];
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function normalizeTheme(theme) {
    return THEMES.includes(theme) ? theme : 'classic';
}

/**
 * @param {string} theme
 * @param {{glow: number, glowColor: string, accent: string}} o glow 0..1 (activity halo)
 * @returns {{alphaScale: number, css: string}} css: box-shadow and border declarations
 */
export function islandDecor(theme, {glow = 0, glowColor = null, accent = '#0a84ff'} = {}) {
    const g = Math.max(0, Math.min(1, glow));
    const halo = g > 0.02
        ? `box-shadow: 0 2px ${Math.round(10 + 14 * g)}px ${Math.round(2 * g)}px ${rgba(glowColor ?? accent, (0.55 * g).toFixed(3))};`
        : null;
    switch (normalizeTheme(theme)) {
    case 'glass':
        return {
            alphaScale: GLASS_ALPHA,
            css: `${halo ?? 'box-shadow: 0 6px 22px rgba(0,0,0,0.28);'} border: 1px solid rgba(255,255,255,0.14);`,
        };
    case 'glow':
        return {
            alphaScale: 1,
            css: `${halo ?? `box-shadow: 0 0 10px 1px ${rgba(accent, 0.30)};`} border: 1px solid ${rgba(glowColor ?? accent, 0.55)};`,
        };
    case 'minimal':
        return {alphaScale: 1, css: 'box-shadow: none;'};
    default:
        return {alphaScale: 1, css: halo ?? 'box-shadow: 0 4px 16px rgba(0,0,0,0.35);'};
    }
}
