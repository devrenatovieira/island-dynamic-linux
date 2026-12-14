import {assertEq} from './assert.js';
import {queueLabel} from '../../extension/lib/promptqueue.js';

export const tests = {
    'fila: um pedido só não mostra contagem': () => assertEq(queueLabel(0, 1), ''),
    'fila: vários mostram a posição': () => {
        assertEq(queueLabel(0, 3), '1 de 3');
        assertEq(queueLabel(2, 3), '3 de 3');
    },
    'fila: posição inválida não mostra nada': () => {
        assertEq(queueLabel(3, 3), '');
        assertEq(queueLabel(-1, 2), '');
    },
};
