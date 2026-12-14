import {assertEq} from './assert.js';
import {alertText, renewsIn, usageAlerts} from '../../extension/lib/usagealerts.js';

const NOW = 1_800_000_000;
const lim = (percent, resets_at = NOW + 3600, extra = {}) =>
    ({claude: {name: 'Claude', windows: [{id: 'five_hour', label: '5 horas', percent, resets_at, ...extra}]}});

export const tests = {
    'alerta: abaixo de 80% não avisa': () => assertEq(usageAlerts(lim(79)).alerts, []),
    'alerta: passou de 80% avisa uma vez': () => {
        const a = usageAlerts(lim(81));
        assertEq(a.alerts.map(x => x.threshold), [80]);
        assertEq(usageAlerts(lim(85), a.state).alerts, []);
    },
    'alerta: 95% avisa de novo, só uma vez': () => {
        let s = usageAlerts(lim(81)).state;
        const b = usageAlerts(lim(96), s);
        assertEq(b.alerts.map(x => x.threshold), [95]);
        s = b.state;
        assertEq(usageAlerts(lim(99), s).alerts, []);
    },
    'alerta: pulo direto para 96% avisa só o maior': () =>
        assertEq(usageAlerts(lim(96)).alerts.map(x => x.threshold), [95]),
    'alerta: janela nova (resets_at mudou) avisa outra vez': () => {
        const s = usageAlerts(lim(90)).state;
        assertEq(usageAlerts(lim(82, NOW + 5 * 3600 + 3600), s).alerts.map(x => x.threshold), [80]);
    },
    'alerta: tremida do resets_at (Codex) não conta como janela nova': () => {
        const s = usageAlerts(lim(90)).state;
        assertEq(usageAlerts(lim(90, NOW + 3600 + 40), s).alerts, []);
    },
    'alerta: janela renovada sem porcentagem zera': () => {
        let s = usageAlerts(lim(90)).state;
        s = usageAlerts(lim(null, NOW - 10, {renewed: true}), s).state;
        assertEq(usageAlerts(lim(85, null), s).alerts.map(x => x.threshold), [80]);
    },
    'alerta: cada janela e cada IA contam separado': () => {
        const limits = {
            claude: {name: 'Claude', windows: [{id: 'five_hour', label: '5 horas', percent: 85, resets_at: NOW}, {id: 'seven_day', label: 'Semanal', percent: 96, resets_at: NOW + 86400}]},
            codex: {name: 'Codex', windows: [{id: 'five_hour', label: '5 horas', percent: 50, resets_at: NOW}]},
        };
        assertEq(usageAlerts(limits).alerts.map(a => `${a.tool}:${a.windowId}:${a.threshold}`), ['claude:five_hour:80', 'claude:seven_day:95']);
    },
    'alerta: texto do aviso': () => {
        assertEq(alertText({name: 'Claude', label: '5 horas', percent: 81.4, threshold: 80, resetsAt: NOW + 2 * 3600 + 600}, NOW),
            {title: 'Claude: 81% da janela de 5 horas', subtitle: 'renova em 2 h 10 min'});
        assertEq(alertText({name: 'Codex', label: 'Semanal', percent: 95, threshold: 95, resetsAt: null}, NOW),
            {title: 'Codex: 95% do limite semanal', subtitle: 'Passou de 95%'});
    },
    'alerta: tempo até renovar': () => {
        assertEq(renewsIn(NOW + 59, NOW), 'renova em 1 min');
        assertEq(renewsIn(NOW + 3 * 86400, NOW), 'renova em 3 d');
        assertEq(renewsIn(NOW - 1, NOW), '');
    },
};
