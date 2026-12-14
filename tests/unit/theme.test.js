import {assert, assertEq} from './assert.js';
import {islandDecor, normalizeTheme} from '../../extension/lib/theme.js';
import {shouldAnimate} from '../../extension/lib/motion.js';

export const tests = {
    'tema: clássico mantém a sombra de sempre': () => {
        assertEq(islandDecor('classic', {glow: 0}), {alphaScale: 1, css: 'box-shadow: 0 4px 16px rgba(0,0,0,0.35);'});
        assert(islandDecor('classic', {glow: 1, glowColor: '#ff0000'}).css.includes('rgba(255, 0, 0, 0.550)'));
    },
    'tema: vidro é translúcido e tem borda clara': () => {
        const d = islandDecor('glass');
        assert(d.alphaScale < 1, 'translúcido');
        assert(d.css.includes('border: 1px solid rgba(255,255,255'), d.css);
    },
    'tema: contorno usa a cor de destaque': () =>
        assert(islandDecor('glow', {accent: '#00ff00'}).css.includes('border: 1px solid rgba(0, 255, 0, 0.55)')),
    'tema: minimalista sem sombra nem halo': () =>
        assertEq(islandDecor('minimal', {glow: 1, glowColor: '#ff0000'}), {alphaScale: 1, css: 'box-shadow: none;'}),
    'tema: valor desconhecido vira clássico': () => assertEq(normalizeTheme('neon'), 'classic'),
    'movimento: sistema sem animações deixa as molas instantâneas': () => {
        assertEq(shouldAnimate({systemAnimations: false}), false);
        assertEq(shouldAnimate({systemAnimations: true}), true);
        assertEq(shouldAnimate({immediate: true}), false);
    },
    'movimento: sem seguir o sistema, sempre anima': () =>
        assertEq(shouldAnimate({followSystem: false, systemAnimations: false}), true),
};
