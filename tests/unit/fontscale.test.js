import {assertEq} from './assert.js';
import {FONT_SCALES, fontScale, scaledCss} from '../../extension/lib/fontscale.js';

const CSS = `/* .dil-x { font-size: 99px; } */
.dil-a { font-size: 13px; font-weight: 700; }
.dil-b,
.dil-c { color: red; font-size: 10.5px; }
.dil-d { color: blue; }
.dil-expanded { width: 452px; padding: 14px; }
.dil-e { min-width: 62px; max-width: 120px; font-size: 12px; }`;

export const tests = {
    'fator por tamanho, desconhecido é normal': () => {
        assertEq(fontScale('large'), 1.15);
        assertEq(fontScale('???'), 1);
        assertEq(Object.keys(FONT_SCALES), ['small', 'normal', 'large', 'larger']);
    },
    'normal não gera nada': () => {
        assertEq(scaledCss(CSS, 1), '');
        assertEq(scaledCss(CSS, 0), '');
    },
    'maior: letras e largura da ilha aberta crescem, o resto fica igual': () => {
        const out = scaledCss(CSS, 1.3);
        assertEq(out.includes('font-size: 99px'), false); // comentário sai
        assertEq(/\.dil-a \{ font-size: 16\.9px; font-weight: 700; \}/.test(out), true);
        assertEq(/\.dil-c \{ color: red; font-size: 13\.7px; \}/.test(out), true);
        assertEq(out.includes('.dil-d { color: blue; }'), true);
        assertEq(out.includes('.dil-expanded { width: 588px; padding: 14px; }'), true);
        assertEq(out.includes('.dil-e { min-width: 62px; max-width: 120px; font-size: 15.6px; }'), true);
    },
    'menor: só as letras, a largura fica': () => {
        const out = scaledCss(CSS, 0.9);
        assertEq(out.includes('.dil-a { font-size: 11.7px;'), true);
        assertEq(out.includes('.dil-c { color: red; font-size: 9.5px; }'), true);
        assertEq(out.includes('.dil-expanded { width: 452px;'), true);
    },
};
