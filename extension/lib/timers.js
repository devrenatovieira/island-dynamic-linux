// SPDX-License-Identifier: GPL-3.0-or-later
// Timer and stopwatch math, free of the Shell so it can be unit tested.
// Times are in seconds on a monotonic clock passed in as `now`.

import {_} from './i18n.js';

/** A countdown (`kind: 'timer'`) or a stopwatch (`kind: 'stopwatch'`). */
export function makeTimer({duration = 0, label = _('Timer'), kind = 'timer'} = {}) {
    return {
        kind,
        label,
        duration: kind === 'timer' ? Math.max(0, duration) : 0,
        // seconds left (timer) or counted (stopwatch) when last paused
        base: kind === 'timer' ? Math.max(0, duration) : 0,
        since: 0,
        running: false,
        active: false, // started and not reset or finished
    };
}

/** Seconds left on a countdown, or counted on a stopwatch. */
export function value(t, now) {
    const ran = t.running ? Math.max(0, now - t.since) : 0;
    return t.kind === 'timer' ? Math.max(0, t.base - ran) : t.base + ran;
}

export function progress(t, now) {
    if (t.kind !== 'timer' || !t.duration)
        return 0;
    return Math.min(1, Math.max(0, 1 - value(t, now) / t.duration));
}

export function start(t, now) {
    if (t.running)
        return;
    if (t.kind === 'timer' && t.base <= 0)
        t.base = t.duration;
    t.since = now;
    t.running = true;
    t.active = true;
}

export function pause(t, now) {
    if (!t.running)
        return;
    t.base = value(t, now);
    t.running = false;
}

export function reset(t) {
    t.running = false;
    t.active = false;
    t.base = t.kind === 'timer' ? t.duration : 0;
}

/** +/- seconds on a countdown; the total grows when needed, never below 0 left. */
export function addSeconds(t, secs, now) {
    if (t.kind !== 'timer')
        return;
    const left = Math.max(0, value(t, now) + secs);
    t.duration = Math.max(t.duration + secs, left);
    t.base = left;
    t.since = now;
}

/** A running countdown that reached zero. */
export function isDone(t, now) {
    return t.kind === 'timer' && t.running && value(t, now) <= 0;
}

/** The active countdown that ends first (running ones before paused ones). */
export function soonest(timers, now) {
    let best = null;
    for (const t of timers) {
        if (t.kind !== 'timer' || !t.active)
            continue;
        if (!best || (t.running && !best.running) ||
            (t.running === best.running && value(t, now) < value(best, now)))
            best = t;
    }
    return best;
}
