import {assertEq} from './assert.js';
import {pickAgent, rotationOrder} from '../../extension/lib/agentrotation.js';

const s = (key, state, passive = false) => ({key, state, passive});

export const tests = {
    'rodízio: quem espera vem antes, ociosos e passivos ficam de fora': () =>
        assertEq(rotationOrder([s('a', 'busy'), s('b', 'idle'), s('c', 'waiting'), s('d', 'busy', true), s('e', 'busy')]).map(x => x.key), ['c', 'a', 'e']),
    'rodízio: avança e volta ao começo': () => {
        const o = rotationOrder([s('a', 'busy'), s('b', 'busy'), s('c', 'busy')]);
        assertEq(pickAgent(o, 'a', true), 1);
        assertEq(pickAgent(o, 'c', true), 0);
    },
    'rodízio: sem avançar mantém o mesmo agente': () => {
        const o = rotationOrder([s('a', 'busy'), s('b', 'busy')]);
        assertEq(pickAgent(o, 'b', false), 1);
    },
    'rodízio: agente que sumiu dá lugar ao primeiro': () => {
        const o = rotationOrder([s('a', 'busy'), s('b', 'busy')]);
        assertEq(pickAgent(o, 'z', false), 0);
        assertEq(pickAgent(o, 'z', true), 0);
        assertEq(pickAgent(o, null, false), 0);
    },
    'rodízio: alguém começou a esperar e aparece na hora': () => {
        const o = rotationOrder([s('a', 'busy'), s('b', 'waiting')]);
        assertEq(pickAgent(o, 'a', false), 0);
        assertEq(o[0].key, 'b');
    },
    'rodízio: com vários esperando, o atual que espera continua': () => {
        const o = rotationOrder([s('a', 'waiting'), s('b', 'waiting'), s('c', 'busy')]);
        assertEq(pickAgent(o, 'b', false), 1);
        assertEq(pickAgent(o, 'b', true), 2);
    },
    'rodízio: lista vazia': () => assertEq(pickAgent([], 'a', true), -1),
};
