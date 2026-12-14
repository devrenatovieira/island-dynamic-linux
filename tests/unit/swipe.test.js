import {assertEq} from './assert.js';
import {SWIPE_DEFAULTS, SwipeTracker} from '../../extension/lib/swipe.js';

/** Feed a run of events 10 ms apart; returns the actions that fired. */
function swipe(tracker, deltas, start = 0, {finish = true} = {}) {
    const fired = [];
    deltas.forEach(([dx, dy], i) => {
        const r = tracker.feed(dx, dy, start + i * 10, finish && i === deltas.length - 1);
        if (r.action)
            fired.push(r.action);
    });
    return fired;
}

const many = (n, d) => Array.from({length: n}, () => d);

export const tests = {
    'um deslize = uma faixa, mesmo longo': () => {
        const t = new SwipeTracker();
        assertEq(swipe(t, many(40, [0.8, 0.05])), ['next']);
    },
    'para a esquerda volta a faixa': () => {
        assertEq(swipe(new SwipeTracker(), many(10, [-0.8, 0])), ['previous']);
    },
    'deslize curto não passa do limite': () => {
        const t = new SwipeTracker();
        assertEq(swipe(t, many(3, [0.5, 0])), []);
        assertEq(SWIPE_DEFAULTS.threshold > 1.5, true);
    },
    'rolagem vertical não é deslize': () => {
        const t = new SwipeTracker();
        const r = t.feed(0.1, 1, 0);
        assertEq(r, {horizontal: false, action: null});
        // the gesture keeps its axis even if it drifts sideways
        assertEq(t.feed(5, 0.2, 10), {horizontal: false, action: null});
    },
    'espera esfriar antes do próximo deslize': () => {
        const t = new SwipeTracker({cooldown: 600});
        assertEq(swipe(t, many(5, [1, 0]), 0), ['next']);
        assertEq(swipe(t, many(5, [1, 0]), 300), []); // too soon
        assertEq(swipe(t, many(5, [1, 0]), 1000), ['next']);
    },
    'pausa entre eventos encerra o gesto': () => {
        const t = new SwipeTracker({cooldown: 0, gap: 250});
        assertEq(swipe(t, many(5, [1, 0]), 0, {finish: false}), ['next']);
        assertEq(swipe(t, many(5, [1, 0]), 2000, {finish: false}), ['next']);
    },
    'acumulado de um gesto não vaza para o próximo': () => {
        const t = new SwipeTracker();
        assertEq(swipe(t, many(2, [1, 0]), 0), []);
        assertEq(swipe(t, many(2, [1, 0]), 50), []);
    },
};
