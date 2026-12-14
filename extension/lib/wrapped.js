// SPDX-License-Identifier: GPL-3.0-or-later
// "Retrospectiva do Claude": picks the newest generated recap and turns its
// JSON into the rows shown in Personalizar Ilha (pure, unit tested). The
// recap itself is built by the bundled MIT generator in extension/wrapped/.

import {_, fmt} from './i18n.js';

const FILE_RE = /^claude-wrapped-(\d{4})\.(json|html)$/;

/** Newest year that has both the .json and the .html, or null. */
export function latestYear(fileNames) {
    const have = new Map();
    for (const name of fileNames) {
        const m = FILE_RE.exec(name);
        if (m)
            have.set(m[1], new Set([...(have.get(m[1]) ?? []), m[2]]));
    }
    const years = [...have].filter(([, kinds]) => kinds.has('json') && kinds.has('html')).map(([y]) => Number(y));
    return years.length ? Math.max(...years) : null;
}

const int = n => Math.round(Number(n) || 0).toLocaleString('pt-BR');

function compact(n) {
    n = Number(n) || 0;
    if (n >= 1e9)
        return `${(n / 1e9).toLocaleString('pt-BR', {maximumFractionDigits: 1})} bi`;
    if (n >= 1e6)
        return `${(n / 1e6).toLocaleString('pt-BR', {maximumFractionDigits: 1})} mi`;
    if (n >= 1e3)
        return `${(n / 1e3).toLocaleString('pt-BR', {maximumFractionDigits: 1})} mil`;
    return int(n);
}

/**
 * The recap's headline numbers: {title, personality, rows: [[label, value]]}.
 * Missing fields are skipped, never shown as zero.
 */
export function summarize(data) {
    const t = data?.totals ?? {};
    const rows = [];
    const add = (label, value, ok = true) => {
        if (ok)
            rows.push([label, value]);
    };
    add(_('Horas com o Claude'), fmt(_('{hours} h em {days} dias'), {hours: int(t.activeHours), days: int(t.activeDays)}), t.activeHours > 0);
    add(_('Maior sequência'), fmt(_('{days} dias seguidos'), {days: int(t.longestStreak)}), t.longestStreak > 0);
    add(_('Sessões e prompts'), fmt(_('{sessions} sessões · {prompts} prompts'), {sessions: int(t.sessions), prompts: int(t.prompts)}), t.sessions > 0);
    add(_('Modelo favorito'), data?.models?.[0]?.name ?? '', Boolean(data?.models?.[0]?.name));
    add(_('Linhas escritas'), int(t.linesWritten), t.linesWritten > 0);
    add(_('Commits'), int(t.commits), t.commits > 0);
    add(_('Tokens'), compact(t.tokens), t.tokens > 0);
    add(_('Valor em preço de API'), `≈ US$ ${int(data?.value?.usd)}`, data?.value?.usd > 0);
    add(_('Horário de pico'), `${data?.clock?.peakLabel} · ${data?.clock?.label}`, Boolean(data?.clock?.peakLabel && data?.clock?.label));
    const p = data?.personality;
    return {
        title: data?.year ? fmt(_('Sua retrospectiva {year}'), {year: data.year}) : _('Sua retrospectiva'),
        personality: p?.name ? {name: p.name, tagline: p.tagline ?? ''} : null,
        rows,
    };
}
