// SPDX-License-Identifier: GPL-3.0-or-later
// Agents at work and token usage for Claude Code, Codex and friends.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {costLine, estimateCost} from '../lib/aicost.js';
import {_, fmt, ngettext} from '../lib/i18n.js';
import {windowLabel} from '../lib/usagealerts.js';
import {formatTokens, label, timeAgo} from '../lib/utils.js';
import {BarChart, iconButton, LevelBar, PulseDot, Sparkle} from '../lib/widgets.js';
import {TOOLS} from '../services/ai.js';
import {card, emptyState, listRow, scroll, section} from './common.js';

const STATE_LABEL = {busy: _('Trabalhando'), waiting: _('Aguardando você'), idle: _('Ocioso')};
const WEEKDAY_SHORT = [_('dom'), _('seg'), _('ter'), _('qua'), _('qui'), _('sex'), _('sáb')];
const WEEKDAY = WEEKDAY_SHORT.map(d => d[0].toUpperCase()); // D S T Q Q S S

/** "renova em 2 h 14 min" / "renova sáb 09:00" (resetsAt in epoch seconds). */
export function resetText(resetsAt) {
    if (!resetsAt)
        return '';
    const secs = resetsAt - Math.floor(Date.now() / 1000);
    if (secs <= 0)
        return _('renovado');
    if (secs < 3600)
        return fmt(_('renova em {m} min'), {m: Math.max(1, Math.round(secs / 60))});
    if (secs < 86400) {
        const h = Math.floor(secs / 3600), m = Math.round((secs % 3600) / 60);
        return m ? fmt(_('renova em {h} h {m} min'), {h, m}) : fmt(_('renova em {h} h'), {h});
    }
    const d = GLib.DateTime.new_from_unix_local(resetsAt);
    return fmt(_('renova {day} {time}'), {day: WEEKDAY_SHORT[d.get_day_of_week() % 7], time: d.format('%H:%M')});
}

export function limitColor(pct) {
    return pct >= 90 ? '#ff453a' : pct >= 70 ? '#ff9f0a' : '#30d158';
}

function statePill(state, color) {
    const box = new St.BoxLayout({style_class: `dil-state dil-state-${state}`, y_align: Clutter.ActorAlign.CENTER});
    if (state === 'waiting')
        box.add_child(new PulseDot({size: 6, color: '#ff9f0a'}));
    box.add_child(label(STATE_LABEL[state] ?? state, 'dil-state-label', {ellipsize: false}));
    if (state === 'busy')
        box.set_style(`color: ${color}; background-color: ${color}26;`);
    return box;
}

export class AiTab {
    constructor(island) {
        this._island = island;
        this._ai = island.services.ai;
        this.actor = new St.BoxLayout({vertical: true, style_class: 'dil-page dil-ai'});

        this._content = new St.BoxLayout({vertical: true, style_class: 'dil-ai-content'});
        this.actor.add_child(scroll(this._content, 430));

        const footer = new St.BoxLayout({style_class: 'dil-ai-footer'});
        this._updated = label('', 'dil-dim-label', {xExpand: true});
        footer.add_child(this._updated);
        this._refresh = iconButton('view-refresh-symbolic', {size: 14, onClick: () => this._ai.refreshUsage(), accessibleName: _('Atualizar uso')});
        footer.add_child(this._refresh);
        this.actor.add_child(footer);

        this._ai.connectObject(
            'changed', () => this._syncSoon(),
            'usage', () => this._sync(),
            'usage-loading', () => {
                this._updated.text = _('Calculando uso…');
            },
            this);
    }

    _syncSoon() {
        // sessions refresh every few seconds; only rebuild when something visible changed
        const sig = this._ai.sessions.map(s => `${s.key}:${s.state}:${s.title}`).join('|');
        if (sig !== this._sig)
            this._sync();
    }

    _sync() {
        if (!this._shown)
            return;
        this._sig = this._ai.sessions.map(s => `${s.key}:${s.state}:${s.title}`).join('|');
        this._content.destroy_all_children();

        // ---- plan limits (5 h and weekly)
        // Claude always (its card says how to refresh); others only with a number to show
        const limits = Object.entries(this._ai.usage?.limits ?? {})
            .filter(([id, l]) => l.windows?.length && (id === 'claude' || l.windows.some(w => w.percent !== null)));
        if (limits.length) {
            this._content.add_child(section(_('Limites do plano')));
            for (const [id, l] of limits)
                this._content.add_child(this._limitsCard(id, l));
        }

        // ---- live agents
        const sessions = this._ai.sessions;
        const head = new St.BoxLayout({style_class: 'dil-ai-section-head'});
        head.add_child(section(_('Agentes')));
        const busy = this._ai.busyCount, waiting = this._ai.waitingCount;
        const active = fmt(ngettext('{n} ativo', '{n} ativos', sessions.length), {n: sessions.length});
        const busyText = busy ? ` · ${fmt(ngettext('{n} trabalhando', '{n} trabalhando', busy), {n: busy})}` : '';
        const waitingText = waiting ? ` · ${fmt(ngettext('{n} aguardando', '{n} aguardando', waiting), {n: waiting})}` : '';
        head.add_child(label(sessions.length ? `${active}${busyText}${waitingText}` : '', 'dil-dim-label', {xExpand: true}));
        this._content.add_child(head);

        if (!sessions.length) {
            this._content.add_child(emptyState('system-run-symbolic', _('Nenhum agente rodando'),
                _('Claude Code aparece sozinho. Para outras IAs use a CLI island-agent.')));
        }
        for (const s of sessions.slice(0, 8)) {
            const tool = TOOLS[s.tool] ?? TOOLS.other;
            const name = s.toolName ?? tool.name;
            const sub = [name, s.project && s.project !== s.title ? s.project : null, s.state !== 'idle' ? timeAgo(s.since) : null]
                .filter(Boolean).join(' · ');
            this._content.add_child(listRow({
                iconActor: new Sparkle({size: 18, color: tool.color, animate: s.state === 'busy'}),
                title: s.title,
                marquee: this._island.settings.get_boolean('marquee-names'),
                subtitle: s.detail && s.state === 'waiting' ? s.detail : sub,
                trailing: statePill(s.state, tool.color),
                onClick: () => this._ai.focus(s),
                styleClass: `dil-agent-row ${s.state}`,
            }));
        }

        // ---- usage
        const usage = this._ai.usage;
        const tools = (usage?.tools ?? []).filter(t => t.week.total > 0 || t.today.total > 0);
        if (tools.length)
            this._content.add_child(section(_('Uso de tokens')));
        for (const t of tools)
            this._content.add_child(this._usageCard(t));
        if (!usage && this._ai.usageError) {
            this._content.add_child(emptyState('dialog-warning-symbolic', _('Não foi possível ler o uso'), this._ai.usageError));
        } else if (usage && !tools.length) {
            this._content.add_child(emptyState('document-open-recent-symbolic', _('Sem uso nos últimos 7 dias')));
        }

        this._updated.text = this._ai.usageAt
            ? fmt(_('Uso atualizado {when} · local, nada sai do PC'), {when: timeAgo(this._ai.usageAt) === _('agora') ? _('agora') : fmt(_('há {time}'), {time: timeAgo(this._ai.usageAt)})})
            : _('Calculando uso…');
        this._island.relayout();
    }

    _limitsCard(id, l) {
        const color = TOOLS[id]?.color ?? TOOLS.other.color;
        const c = card('dil-limits');
        const top = new St.BoxLayout({style_class: 'dil-usage-top'});
        top.add_child(new Sparkle({size: 16, color, animate: false}));
        top.add_child(label(l.name, 'dil-usage-name', {xExpand: true}));
        const age = l.fetched ? timeAgo(l.fetched * 1000) : null;
        top.add_child(label(age ? (age === _('agora') ? _('atualizado agora') : fmt(_('atualizado há {time}'), {time: age})) : '', 'dil-dim-label', {ellipsize: false}));
        c.add_child(top);
        for (const w of l.windows) {
            const row = new St.BoxLayout({style_class: 'dil-limit-row'});
            row.add_child(label(windowLabel(w.label), 'dil-limit-label', {ellipsize: false}));
            const pct = w.percent;
            const bar = new LevelBar({width: 150, height: 7, color: pct === null ? '#ffffff' : limitColor(pct), value: pct === null ? 0 : pct / 100});
            row.add_child(bar);
            const value = label(pct === null ? '—' : `${Math.round(pct)}%`, 'dil-limit-value', {ellipsize: false});
            if (pct !== null)
                value.set_style(`color: ${limitColor(pct)};`);
            row.add_child(value);
            c.add_child(row);
            const sub = w.blocked
                ? fmt(_('Limite atingido · {renews}'), {renews: resetText(w.resets_at)})
                : w.renewed ? _('Janela renovada desde a última leitura') : resetText(w.resets_at);
            if (sub)
                c.add_child(label(sub, 'dil-limit-sub'));
        }
        // stale data says so, with how to refresh it
        const stale = l.fetched && Date.now() / 1000 - l.fetched > 3 * 3600;
        if (stale && l.hint)
            c.add_child(label(fmt(_('Dados de {source}: {hint}'), {source: l.source, hint: l.hint}), 'dil-dim-label', {lines: 2}));
        return c;
    }

    _usageCard(t) {
        const color = TOOLS[t.id]?.color ?? TOOLS.other.color;
        const c = card('dil-usage');

        const top = new St.BoxLayout({style_class: 'dil-usage-top'});
        top.add_child(new Sparkle({size: 16, color, animate: false}));
        top.add_child(label(t.name, 'dil-usage-name', {xExpand: true}));
        top.add_child(label(fmt(ngettext('{n} sessão hoje', '{n} sessões hoje', t.sessions_today), {n: t.sessions_today}), 'dil-dim-label', {ellipsize: false}));
        c.add_child(top);

        const nums = new St.BoxLayout({style_class: 'dil-usage-nums'});
        const big = new St.BoxLayout({vertical: true, x_expand: true});
        big.add_child(label(formatTokens(t.today.total), 'dil-usage-big', {ellipsize: false}));
        big.add_child(label(_('tokens hoje'), 'dil-dim-label'));
        nums.add_child(big);
        const side = new St.BoxLayout({vertical: true, style_class: 'dil-usage-side'});
        const kv = (k, v) => {
            const r = new St.BoxLayout();
            r.add_child(label(k, 'dil-usage-k', {xExpand: true}));
            r.add_child(label(v, 'dil-usage-v', {ellipsize: false}));
            side.add_child(r);
        };
        kv(_('Últimas 5 h'), formatTokens(t.window5h.total));
        kv(_('7 dias'), formatTokens(t.week.total));
        kv(_('Mensagens hoje'), String(t.today.messages));
        nums.add_child(side);
        c.add_child(nums);

        const split = label(fmt(_('entrada {input} · saída {output} · cache {cache}'), {input: formatTokens(t.today.input), output: formatTokens(t.today.output), cache: formatTokens(t.today.cache_read + t.today.cache_write)}), 'dil-usage-split');
        c.add_child(split);

        // what today would cost at API list prices (an estimate; plans bill differently)
        if (this._island.settings.get_boolean('ai-cost') && t.today?.total > 0 && Array.isArray(t.today_models)) {
            const est = estimateCost(t.today_models);
            const names = est.unknown.slice(0, 2).join(', ');
            const text = est.usd === null
                ? fmt(_('Custo estimado: — (sem preço de API para {models})'), {models: names || _('estes modelos')})
                : `${costLine(est)}${names ? ` · ${fmt(_('sem preço: {models}'), {models: names})}` : ''}`;
            c.add_child(label(text, 'dil-usage-cost'));
        }

        const chart = new BarChart({width: 380, height: 40, color, values: t.days.map(d => d.total)});
        c.add_child(chart);
        const days = new St.BoxLayout({style_class: 'dil-usage-days'});
        for (const d of t.days) {
            const dt = GLib.DateTime.new_local(Number(d.date.slice(0, 4)), Number(d.date.slice(5, 7)), Number(d.date.slice(8, 10)), 12, 0, 0);
            const l = label(WEEKDAY[dt.get_day_of_week() % 7], 'dil-usage-day', {xExpand: true, ellipsize: false});
            days.add_child(l);
        }
        c.add_child(days);

        const extra = [];
        if (t.models?.length)
            extra.push(t.models.slice(0, 2).map(m => `${m.name.replace(/^claude-/, '')} ${formatTokens(m.total)}`).join(', '));
        if (t.projects?.length)
            extra.push(fmt(_('hoje: {projects}'), {projects: t.projects.slice(0, 2).map(p => p.name).join(', ')}));
        if (extra.length)
            c.add_child(label(extra.join('  ·  '), 'dil-dim-label'));
        return c;
    }

    onShow() {
        this._shown = true;
        this._sync();
        this._ai.refreshUsage(60);
    }

    onHide() {
        this._shown = false;
    }

    destroy() {
        this._ai.disconnectObject(this);
        this.actor.destroy();
    }
}
