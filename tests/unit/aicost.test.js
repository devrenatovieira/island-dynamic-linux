import {assert, assertEq} from './assert.js';
import {costLine, estimateCost, priceKey} from '../../extension/lib/aicost.js';

const M = 1e6;
const close = (a, b) => assert(Math.abs(a - b) < 1e-9, `expected ${b}, got ${a}`);

export const tests = {
    'custo: ids com data, prefixo e contexto viram a chave da tabela': () => {
        assertEq(priceKey('claude-opus-4-5-20251101'), 'claude-opus-4-5');
        assertEq(priceKey('us.anthropic.claude-sonnet-4-5-20250929-v1:0'), 'claude-sonnet-4-5');
        assertEq(priceKey('claude-opus-5-5[1m]'), 'claude-opus-5-5');
        assertEq(priceKey('claude-haiku-4-5@20251001'), 'claude-haiku-4-5');
        assertEq(priceKey('gpt-5-codex'), 'gpt-5-codex');
    },
    'custo: modelo desconhecido não é adivinhado': () => {
        assertEq(priceKey('claude-opus-9'), null);
        assertEq(priceKey('<synthetic>'), null);
        assertEq(priceKey('gpt-4o'), null);
    },
    'custo: entrada, saída e cache com o preço de cada um': () => {
        const e = estimateCost([{name: 'claude-opus-5-5', input: M, output: M, cache_write: M, cache_read: M}]);
        close(e.usd, 4 + 20 + 5 + 0.20);
        assertEq(e.unknown, []);
    },
    'custo: soma modelos e lista os sem preço': () => {
        const e = estimateCost([
            {name: 'claude-sonnet-4-5-20250929', input: 2 * M, output: 0, cache_write: 0, cache_read: 10 * M},
            {name: 'modelo-x', input: 5, output: 5, cache_write: 0, cache_read: 0},
            {name: '<synthetic>', input: 0, output: 0, cache_write: 0, cache_read: 0},
        ]);
        close(e.usd, 6 + 3);
        assertEq(e.unknown, ['modelo-x']);
    },
    'custo: nenhum modelo com preço fica sem estimativa': () => {
        assertEq(estimateCost([{name: 'modelo-x', input: 1, output: 1, cache_write: 0, cache_read: 0}]).usd, null);
        assertEq(costLine({usd: null}), '—');
    },
    'custo: texto em reais-estilo com vírgula e rótulo claro': () => {
        assertEq(costLine({usd: 12.345}), '≈ US$ 12,35 hoje (preço de API)');
        assertEq(costLine({usd: 0.004}), '≈ < US$ 0,01 hoje (preço de API)');
        assertEq(costLine({usd: 0}), '≈ US$ 0,00 hoje (preço de API)');
    },
};
