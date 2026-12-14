import {assertEq} from './assert.js';
import {appRule, rememberApp} from '../../extension/lib/apprules.js';

export const tests = {
    'sem regra: normal': () => assertEq(appRule({}, 'Slack'), 'normal'),
    'regra conhecida vale': () => {
        assertEq(appRule({Slack: 'mute'}, 'Slack'), 'mute');
        assertEq(appRule({Slack: 'pin'}, 'Slack'), 'pin');
    },
    'valor inválido ou app vazio: normal': () => {
        assertEq(appRule({Slack: 'xyz'}, 'Slack'), 'normal');
        assertEq(appRule({'': 'mute'}, ''), 'normal');
        assertEq(appRule(null, 'Slack'), 'normal');
    },
    'apps vistos: mais recente primeiro, sem repetir, com limite': () => {
        assertEq(rememberApp(['A', 'B'], 'B'), ['B', 'A']);
        assertEq(rememberApp(['A'], ''), ['A']);
        assertEq(rememberApp(['A', 'B', 'C'], 'D', 3), ['D', 'A', 'B']);
    },
};
