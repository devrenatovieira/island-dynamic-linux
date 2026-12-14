// SPDX-License-Identifier: GPL-3.0-or-later
// Text size chosen in Personalizar Ilha. The stylesheet keeps its sizes in px;
// this builds a copy of it, loaded in its place, with every font-size
// multiplied by the chosen factor (and the open island widened along with
// bigger text, so rows of buttons still fit). Pure, so plain gjs can test it.

export const FONT_SCALES = {small: 0.9, normal: 1, large: 1.15, larger: 1.3};

// widths that hold text: grown with it (never shrunk below the design)
const WIDENED = ['.dil-expanded'];

export function fontScale(id) {
    return FONT_SCALES[id] ?? 1;
}

const round = n => Math.round(n * 10) / 10;

/**
 * css: the extension's stylesheet; factor: from fontScale().
 * Returns the same stylesheet with every font-size (and, when bigger, the
 * open island's width) scaled, or '' when nothing changes. It replaces the
 * original rather than overriding it: St does not let a later stylesheet win
 * over an earlier one with the same selector.
 */
export function scaledCss(css, factor) {
    if (!(factor > 0) || factor === 1)
        return '';
    return (css ?? '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/([^{}]+)\{([^{}]*)\}/g, (_rule, rawSel, body) => {
        const sel = rawSel.trim().replace(/\s+/g, ' ');
        let out = body.replace(/((?:^|;)\s*font-size\s*:\s*)([\d.]+)px/g,
            (_m, head, n) => `${head}${round(Number(n) * factor)}px`);
        if (factor > 1 && WIDENED.includes(sel)) {
            out = out.replace(/((?:^|;)\s*width\s*:\s*)([\d.]+)px/,
                (_m, head, n) => `${head}${Math.round(Number(n) * factor)}px`);
        }
        return `${rawSel}{${out}}`;
    });
}
