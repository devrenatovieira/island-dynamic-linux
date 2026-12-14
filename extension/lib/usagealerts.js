// SPDX-License-Identifier: GPL-3.0-or-later
// Plan-limit alerts: tell once when a usage window (5 hours, weekly; Claude,
// Codex) crosses 80% and once more at 95%, again only after it renews. Pure,
// so plain gjs can test it.

import {_, fmt} from './i18n.js';

export const ALERT_THRESHOLDS = [80, 95];

// Codex reports "resets in N seconds", so resets_at jitters between readings:
// only a jump larger than this means a new window
const NEW_PERIOD_SEC = 600;

/**
 * @param {object} limits usage.limits from helpers/ai_usage.py:
 *   {tool: {name, windows: [{id, label, percent, resets_at, renewed}]}}
 * @param {object} state what was already alerted (returned by the previous call; {} at first)
 * @param {number[]} thresholds ascending percentages
 * @returns {{alerts: object[], state: object}} at most one alert per window: the highest new threshold
 */
export function usageAlerts(limits, state = {}, thresholds = ALERT_THRESHOLDS) {
    const next = {};
    const alerts = [];
    const lowest = Math.min(...thresholds);
    for (const [tool, l] of Object.entries(limits ?? {})) {
        for (const w of l?.windows ?? []) {
            if (!w?.id)
                continue;
            const key = `${tool}:${w.id}`;
            const prev = state[key];
            const resetsAt = Number.isFinite(w.resets_at) ? w.resets_at : null;
            let fired = prev?.fired ?? 0;
            const newPeriod = prev && resetsAt !== null && prev.resetsAt !== null &&
                resetsAt - prev.resetsAt > NEW_PERIOD_SEC;
            const pct = Number.isFinite(w.percent) ? w.percent : null;
            // renewed (no percent) or far below the first threshold: the window started over
            if (newPeriod || w.renewed || (pct !== null && pct < lowest / 2))
                fired = 0;
            if (pct !== null) {
                const hit = thresholds.filter(t => pct >= t && t > fired);
                if (hit.length) {
                    fired = Math.max(...hit);
                    alerts.push({tool, name: l.name ?? tool, windowId: w.id, label: w.label ?? w.id,
                        threshold: fired, percent: pct, resetsAt});
                }
            }
            next[key] = {resetsAt: resetsAt ?? prev?.resetsAt ?? null, fired};
        }
    }
    return {alerts, state: next};
}

/** "renova em 2 h 10 min" / "renova em 3 d", or '' (resetsAt and now in epoch seconds). */
export function renewsIn(resetsAt, now) {
    if (!resetsAt || resetsAt <= now)
        return '';
    const mins = Math.max(1, Math.round((resetsAt - now) / 60));
    if (mins < 60)
        return fmt(_('renova em {m} min'), {m: mins});
    if (mins < 24 * 60) {
        const h = Math.floor(mins / 60), m = mins % 60;
        return m ? fmt(_('renova em {h} h {m} min'), {h, m}) : fmt(_('renova em {h} h'), {h});
    }
    return fmt(_('renova em {d} d'), {d: Math.round(mins / 1440)});
}

/** The usage helper's window names ("5 horas", "Semanal (Opus)"…), translated. */
export function windowLabel(label) {
    const known = {
        '5 horas': _('5 horas'), 'Semanal': _('Semanal'),
        'Semanal (Opus)': _('Semanal (Opus)'), 'Semanal (Sonnet)': _('Semanal (Sonnet)'),
    };
    return known[label] ?? label;
}

/** Toast text for one alert. */
export function alertText(alert, now) {
    const window = alert.label === '5 horas' ? _('da janela de 5 horas')
        : fmt(_('do limite {window}'), {window: windowLabel(String(alert.label)).replace(/^Semanal/, 'semanal')});
    return {
        title: `${alert.name}: ${Math.round(alert.percent)}% ${window}`,
        subtitle: renewsIn(alert.resetsAt, now) || fmt(_('Passou de {pct}%'), {pct: alert.threshold}),
    };
}
