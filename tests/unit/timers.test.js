import {assert, assertEq} from './assert.js';
import {addSeconds, isDone, makeTimer, pause, progress, reset, soonest, start, value} from '../../extension/lib/timers.js';

export const tests = {
    'timer conta para baixo e pausa': () => {
        const t = makeTimer({duration: 60});
        assertEq(value(t, 100), 60);
        start(t, 100);
        assertEq(value(t, 110), 50);
        pause(t, 110);
        assertEq(value(t, 500), 50);
        assert(!t.running && t.active);
        start(t, 500);
        assertEq(value(t, 520), 30);
        assertEq(progress(t, 520), 0.5);
    },
    'timer termina em zero e recomeça cheio': () => {
        const t = makeTimer({duration: 10});
        start(t, 0);
        assert(!isDone(t, 9));
        assert(isDone(t, 10));
        assertEq(value(t, 99), 0);
        reset(t);
        assertEq(value(t, 99), 10);
        assert(!t.active);
    },
    'somar e tirar tempo': () => {
        const t = makeTimer({duration: 60});
        start(t, 0);
        addSeconds(t, 60, 30);
        assertEq(value(t, 30), 90);
        assertEq(t.duration, 120);
        addSeconds(t, -200, 30);
        assertEq(value(t, 30), 0);
    },
    'cronômetro conta para cima': () => {
        const s = makeTimer({kind: 'stopwatch'});
        start(s, 10);
        assertEq(value(s, 15), 5);
        pause(s, 15);
        start(s, 100);
        assertEq(value(s, 102), 7);
        assert(!isDone(s, 1e9));
        reset(s);
        assertEq(value(s, 200), 0);
    },
    'o que acaba primeiro': () => {
        const a = makeTimer({duration: 300, label: 'a'});
        const b = makeTimer({duration: 60, label: 'b'});
        const c = makeTimer({duration: 10, label: 'c'});
        assertEq(soonest([a, b, c], 0), null);
        start(a, 0);
        start(b, 0);
        start(c, 0);
        pause(c, 1); // paused ones come after running ones
        assertEq(soonest([a, b, c], 2).label, 'b');
        pause(b, 2);
        pause(a, 2);
        assertEq(soonest([a, b, c], 2).label, 'c');
    },
};
