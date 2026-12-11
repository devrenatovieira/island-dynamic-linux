import {assertEq} from './assert.js';
import {usageBadge} from '../../extension/lib/countdown.js';

const NOW = 1_800_000_000;
export const tests = {
    'selo: horas e minutos até renovar': () => assertEq(usageBadge(30, NOW + 3 * 3600 + 15 * 60, NOW), '3h15 30%'),
    'selo: minutos com zero à esquerda': () => assertEq(usageBadge(30, NOW + 2 * 3600 + 5 * 60 + 40, NOW), '2h05 30%'),
    'selo: menos de uma hora': () => assertEq(usageBadge(88, NOW + 45 * 60, NOW), '45m 88%'),
    'selo: último minuto conta como 1m': () => assertEq(usageBadge(99, NOW + 20, NOW), '1m 99%'),
    'selo: sem horário de renovação volta ao 5h': () => assertEq(usageBadge(30, null, NOW), '5h 30%'),
    'selo: horário já passou volta ao 5h': () => assertEq(usageBadge(30, NOW - 10, NOW), '5h 30%'),
};
