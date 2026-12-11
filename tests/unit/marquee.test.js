import {assertEq} from './assert.js';
import {marqueePlan} from '../../extension/lib/marquee.js';

export const tests = {
    'letreiro: texto que cabe fica parado': () =>
        assertEq(marqueePlan(80, 120), {scroll: false, distance: 0, durationMs: 0}),
    'letreiro: largura exata também fica parado': () =>
        assertEq(marqueePlan(120, 120).scroll, false),
    'letreiro: texto maior rola o texto inteiro mais o respiro': () =>
        assertEq(marqueePlan(300, 120, {speed: 30, gap: 30}), {scroll: true, distance: 330, durationMs: 11000}),
    'letreiro: caixa sem largura ainda não rola': () =>
        assertEq(marqueePlan(300, 0).scroll, false),
};
