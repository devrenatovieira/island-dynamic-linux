// SPDX-License-Identifier: GPL-3.0-or-later
// Physically based springs driven by the stage frame clock.
//
// Clutter's easing modes are time based: they cannot be retargeted mid-flight
// without a visible kink. A Dynamic Island morphs constantly (a toast arrives
// while the island is still growing for music), so every animated dimension is
// a damped harmonic oscillator that keeps its velocity when its target moves.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {shouldAnimate} from './motion.js';

export const MOTION = {
    // stiffness, damping ratio (<1 bounces)
    smooth: {stiffness: 170, dampingRatio: 0.86},
    normal: {stiffness: 290, dampingRatio: 0.74},
    snappy: {stiffness: 420, dampingRatio: 0.80},
};

const SUBSTEP = 1 / 240;
const REST_VELOCITY = 0.5;
const REST_DISTANCE = 0.25;

export class Spring {
    constructor(value = 0, {stiffness = 290, dampingRatio = 0.74, mass = 1} = {}) {
        this.value = value;
        this.target = value;
        this.velocity = 0;
        this.configure({stiffness, dampingRatio, mass});
    }

    configure({stiffness, dampingRatio, mass = 1}) {
        this.stiffness = stiffness;
        this.mass = mass;
        this.damping = 2 * dampingRatio * Math.sqrt(stiffness * mass);
    }

    get settled() {
        return Math.abs(this.velocity) < REST_VELOCITY &&
            Math.abs(this.target - this.value) < REST_DISTANCE;
    }

    jump(value) {
        this.value = this.target = value;
        this.velocity = 0;
    }

    step(dt) {
        let remaining = dt;
        while (remaining > 0) {
            const h = Math.min(SUBSTEP, remaining);
            const force = -this.stiffness * (this.value - this.target) - this.damping * this.velocity;
            this.velocity += (force / this.mass) * h; // semi-implicit Euler: stable
            this.value += this.velocity * h;
            remaining -= h;
        }
        if (this.settled) {
            this.value = this.target;
            this.velocity = 0;
        }
    }
}

/**
 * A set of named springs that share one frame-clock-bound timeline and call
 * `onFrame(values)` every frame while any of them is moving.
 */
export class SpringSystem {
    constructor(actor, initial, onFrame) {
        this._actor = actor;
        this._onFrame = onFrame;
        this._springs = new Map();
        for (const [name, value] of Object.entries(initial))
            this._springs.set(name, new Spring(value));
        this._timeline = null;
        this._last = 0;
        // honour the system's "reduce animation" (setting motion-follow-system)
        this.followSystem = true;
    }

    configure(params) {
        for (const spring of this._springs.values())
            spring.configure(params);
    }

    get(name) {
        return this._springs.get(name).value;
    }

    target(name) {
        return this._springs.get(name).target;
    }

    values() {
        const out = {};
        for (const [name, spring] of this._springs)
            out[name] = spring.value;
        return out;
    }

    /** Set targets; with immediate=true (or animations disabled) jump there. */
    setTargets(targets, {immediate = false, kick = null} = {}) {
        const animate = shouldAnimate({immediate, followSystem: this.followSystem,
            systemAnimations: St.Settings.get().enable_animations});
        for (const [name, value] of Object.entries(targets)) {
            const spring = this._springs.get(name);
            if (!spring)
                continue;
            if (animate)
                spring.target = value;
            else
                spring.jump(value);
        }
        if (kick && animate) {
            for (const [name, v] of Object.entries(kick))
                this._springs.get(name).velocity += v;
        }
        if (animate)
            this._start();
        else
            this._onFrame(this.values());
    }

    /** Jump every spring to its target now (animations were just turned off). */
    settle() {
        if (!this._timeline)
            return;
        this._stop();
        for (const spring of this._springs.values())
            spring.jump(spring.target);
        this._onFrame(this.values());
    }

    _start() {
        if (this._timeline)
            return;
        this._last = GLib.get_monotonic_time();
        this._timeline = new Clutter.Timeline({
            actor: this._actor,
            duration: 1000,
            repeat_count: -1,
        });
        this._timeline.connect('new-frame', () => this._tick());
        this._timeline.start();
    }

    _stop() {
        if (!this._timeline)
            return;
        this._timeline.stop();
        this._timeline.run_dispose?.();
        this._timeline = null;
    }

    _tick() {
        const now = GLib.get_monotonic_time();
        const dt = Math.min((now - this._last) / 1e6, 1 / 24);
        this._last = now;
        let settled = true;
        for (const spring of this._springs.values()) {
            spring.step(dt);
            settled &&= spring.settled;
        }
        this._onFrame(this.values());
        if (settled)
            this._stop();
    }

    destroy() {
        this._stop();
        this._onFrame = () => {};
        this._actor = null;
    }
}
