import {assertEq} from './assert.js';
import {hoverPolicy} from '../../extension/lib/hover.js';

export const tests = {
    'sem toast: nada': () => assertEq(hoverPolicy(null), {preview: false, dismissOnLeave: false}),
    'banner sem source (IA, prompt do Claude): comportamento antigo': () =>
        assertEq(hoverPolicy({kind: 'banner'}), {preview: false, dismissOnLeave: false}),
    'notificação: prévia e some ao sair': () =>
        assertEq(hoverPolicy({kind: 'banner', source: 'notification'}), {preview: true, dismissOnLeave: true}),
    'notificação crítica: prévia mas fica': () =>
        assertEq(hoverPolicy({kind: 'banner', source: 'notification', sticky: true}), {preview: true, dismissOnLeave: false}),
    'prévia desligada pelo usuário: comportamento antigo': () =>
        assertEq(hoverPolicy({kind: 'banner', source: 'notification'}, {preview: false}), {preview: false, dismissOnLeave: false}),
};
