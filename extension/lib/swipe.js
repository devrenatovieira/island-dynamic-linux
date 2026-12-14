// SPDX-License-Identifier: GPL-3.0-or-later
// Two-finger horizontal swipe on the touchpad → one track change. Smooth
// scroll deltas are added up until they pass a threshold; then the gesture
// is spent (no second change until the fingers lift or pause) and a short
// cooldown follows. Pure, so plain gjs can test it.

export const SWIPE_DEFAULTS = Object.freeze({
    threshold: 3, // Clutter scroll units (about 10 px of finger travel each)
    cooldown: 600, // ms after a change before the next one may start
    gap: 250, // ms without events that ends a gesture
});

export class SwipeTracker {
    constructor(opts = {}) {
        this._opts = {...SWIPE_DEFAULTS, ...opts};
        this._cooldownUntil = -Infinity;
        this._last = -Infinity;
        this._newGesture();
    }

    _newGesture() {
        this._acc = 0;
        this._fired = false;
        this._axis = null;
    }

    /**
     * Feed one smooth scroll event.
     * @param {number} dx horizontal delta (positive: towards the right)
     * @param {number} dy vertical delta
     * @param {number} time event time in ms
     * @param {boolean} finished the fingers lifted (scroll stop)
     * @returns {{horizontal: boolean, action: 'next'|'previous'|null}}
     *   horizontal false: the gesture is vertical, the caller handles it.
     */
    feed(dx, dy, time, finished = false) {
        const o = this._opts;
        if (time - this._last > o.gap)
            this._newGesture();
        this._last = time;
        // the gesture keeps the axis it started on, so a diagonal drift never does both
        if (!this._axis && (dx || dy))
            this._axis = Math.abs(dx) > Math.abs(dy) ? 'h' : 'v';
        const horizontal = this._axis === 'h';
        let action = null;
        if (horizontal && !this._fired && time >= this._cooldownUntil) {
            this._acc += dx;
            if (Math.abs(this._acc) >= o.threshold) {
                action = this._acc > 0 ? 'next' : 'previous';
                this._fired = true;
                this._cooldownUntil = time + o.cooldown;
                this._acc = 0;
            }
        }
        if (finished)
            this._newGesture();
        return {horizontal, action};
    }
}
