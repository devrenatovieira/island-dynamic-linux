// SPDX-License-Identifier: GPL-3.0-or-later
// What today's tokens would cost at API list prices. Subscriptions are billed
// differently: this is an estimate, shown as such. Pure, so plain gjs can test it.
//
// US$ per million tokens: [input, output, cache write, cache read].
// Anthropic: first-party API list prices (Claude API reference, cached
// 2026-11-03); cache writes at the 5-minute rate (1.25x input), cache reads
// per model. Haiku 5.5 at its <=100K-prompt tier. OpenAI: only models whose
// list price is certain; Codex reports no cache writes, so that column is the
// input price. A model not listed here has no estimate.

import {_, fmt} from './i18n.js';

export const PRICES = {
    'claude-fable-5-2': [8, 40, 10, 0.20],
    'claude-mythos-5-2': [8, 40, 10, 0.20],
    'claude-fable-5-1': [10, 50, 12.5, 0.25],
    'claude-mythos-5-1': [10, 50, 12.5, 0.25],
    'claude-fable-5': [10, 50, 12.5, 1],
    'claude-mythos-5': [10, 50, 12.5, 1],
    'claude-opus-5-5': [4, 20, 5, 0.20],
    'claude-opus-5': [5, 25, 6.25, 0.50],
    'claude-opus-4-8': [5, 25, 6.25, 0.50],
    'claude-opus-4-7': [5, 25, 6.25, 0.50],
    'claude-opus-4-6': [5, 25, 6.25, 0.50],
    'claude-opus-4-5': [5, 25, 6.25, 0.50],
    'claude-opus-4-1': [15, 75, 18.75, 1.50],
    'claude-opus-4': [15, 75, 18.75, 1.50],
    'claude-sonnet-5-5': [2, 10, 2.5, 0.10],
    'claude-sonnet-5': [2, 10, 2.5, 0.20],
    'claude-sonnet-4-6': [3, 15, 3.75, 0.30],
    'claude-sonnet-4-5': [3, 15, 3.75, 0.30],
    'claude-sonnet-4': [3, 15, 3.75, 0.30],
    'claude-haiku-5-5': [0.10, 0.50, 0.125, 0.01],
    'claude-haiku-4-5': [1, 5, 1.25, 0.10],
    'gpt-5': [1.25, 10, 1.25, 0.125],
    'gpt-5-codex': [1.25, 10, 1.25, 0.125],
    'gpt-5.1': [1.25, 10, 1.25, 0.125],
    'gpt-5.1-codex': [1.25, 10, 1.25, 0.125],
    'gpt-5-mini': [0.25, 2, 0.25, 0.025],
};

/**
 * Model id as written in transcripts -> key of PRICES, or null.
 * Drops provider prefixes (us.anthropic.), date snapshots (-20251101, @20251101),
 * Bedrock versions (-v1:0) and context tags ([1m]).
 */
export function priceKey(model) {
    let id = String(model ?? '').trim().toLowerCase();
    id = id.replace(/\[[^\]]*\]$/, '');
    id = id.replace(/^(?:[a-z]{2,6}\.)?anthropic\./, '');
    id = id.replace(/-v\d+(?::\d+)?$/, '');
    id = id.replace(/[-@]\d{8}$/, '');
    return Object.hasOwn(PRICES, id) ? id : null;
}

/**
 * @param {{name: string, input: number, output: number, cache_write: number, cache_read: number}[]} rows
 *   today's tokens per model
 * @returns {{usd: ?number, unknown: string[]}} usd is null when no model with tokens has a price
 */
export function estimateCost(rows) {
    let usd = 0, priced = false;
    const unknown = [];
    for (const r of rows ?? []) {
        const tokens = [r.input, r.output, r.cache_write, r.cache_read].map(n => Number(n) || 0);
        if (!tokens.some(n => n > 0))
            continue;
        const key = priceKey(r.name);
        if (!key) {
            unknown.push(String(r.name ?? '?'));
            continue;
        }
        priced = true;
        PRICES[key].forEach((price, i) => {
            usd += tokens[i] * price / 1e6;
        });
    }
    return {usd: priced ? usd : null, unknown};
}

/** "≈ US$ 12,34 hoje (preço de API)"; "—" without an estimate. */
export function costLine(estimate) {
    if (estimate?.usd === null || estimate?.usd === undefined)
        return '—';
    const v = estimate.usd;
    const amount = v > 0 && v < 0.01 ? '< US$ 0,01' : `US$ ${v.toFixed(2).replace('.', ',')}`;
    return fmt(_('≈ {amount} hoje (preço de API)'), {amount});
}
