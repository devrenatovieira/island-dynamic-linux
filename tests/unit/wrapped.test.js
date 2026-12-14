import {assert, assertEq} from './assert.js';
import {latestYear, summarize} from '../../extension/lib/wrapped.js';

export const tests = {
    'ano mais novo com json e html': () => {
        assertEq(latestYear(['claude-wrapped-2025.json', 'claude-wrapped-2025.html', 'claude-wrapped-2026.json', 'claude-wrapped-2026.html', 'x.txt']), 2026);
    },
    'ano incompleto não conta': () => {
        assertEq(latestYear(['claude-wrapped-2026.json', 'claude-wrapped-2025.json', 'claude-wrapped-2025.html']), 2025);
        assertEq(latestYear(['claude-wrapped-2026.json']), null);
        assertEq(latestYear([]), null);
    },
    'resumo com os números principais': () => {
        const s = summarize({
            year: 2026,
            totals: {activeHours: 66, activeDays: 21, longestStreak: 6, sessions: 56, prompts: 312, linesWritten: 121980, commits: 173, tokens: 2852520060},
            models: [{name: 'Opus 5.5'}],
            value: {usd: 992},
            clock: {peakLabel: '10h', label: 'Manhã Produtiva'},
            personality: {name: 'O Entregador', tagline: 'Se não foi commitado, não aconteceu.'},
        });
        assertEq(s.title, 'Sua retrospectiva 2026');
        assertEq(s.personality.name, 'O Entregador');
        const map = Object.fromEntries(s.rows);
        assertEq(map['Horas com o Claude'], '66 h em 21 dias');
        assertEq(map['Modelo favorito'], 'Opus 5.5');
        assertEq(map['Tokens'], '2,9 bi');
        assertEq(map['Linhas escritas'], '121.980');
        assertEq(map['Valor em preço de API'], '≈ US$ 992');
    },
    'campos ausentes somem em vez de virar zero': () => {
        const s = summarize({year: 2026, totals: {sessions: 3, prompts: 9}});
        assertEq(s.rows.map(r => r[0]), ['Sessões e prompts']);
        assert(s.personality === null);
        assertEq(summarize(null).rows, []);
    },
};
