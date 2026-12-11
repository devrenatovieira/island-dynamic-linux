import {assert, assertEq} from './assert.js';
import {NAME_MAX, normalizeDisplayName} from '../../extension/lib/profile.js';

export const tests = {
    'nome: tira espaços das pontas': () => assertEq(normalizeDisplayName('  Ana  '), 'Ana'),
    'nome: quebra de linha vira espaço': () => assertEq(normalizeDisplayName('a\nb'), 'a b'),
    'nome: limite de 24': () => {
        assertEq(NAME_MAX, 24);
        assertEq(normalizeDisplayName('x'.repeat(30)), 'x'.repeat(24));
    },
    'nome: emoji não é cortado no meio': () => {
        const r = normalizeDisplayName('🦊'.repeat(30));
        assertEq([...r].length, 24);
        assert(!/[\uD800-\uDBFF]$/.test(r), 'surrogate solto no fim');
    },
    'nome: vazio continua vazio': () => assertEq(normalizeDisplayName(''), ''),
};
