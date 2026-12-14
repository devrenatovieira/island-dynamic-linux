// SPDX-License-Identifier: GPL-3.0-or-later
// Battery protection: stop charging at a limit and leave the battery resting
// while the laptop runs on the charger. Pure, so plain gjs can test it.

export const HELPER = '/usr/local/libexec/island-dynamic-linux/battery-helper';

/** "Trickle [Fast] Standard Custom" → {options: [...], active: 'Fast'}. */
export function parseChargeTypes(text) {
    const words = String(text ?? '').trim().split(/\s+/).filter(Boolean);
    let active = null;
    const options = words.map(w => {
        const m = w.match(/^\[(.+)\]$/);
        if (m)
            active = m[1];
        return m ? m[1] : w;
    });
    return {options, active};
}

/**
 * What the battery's charge-control files say now.
 * @param {{start: string, end: string, types: string}} raw file contents ('' when missing)
 */
export function readControl(raw) {
    const num = s => (/^\s*\d+\s*$/.test(s ?? '') ? Number(s) : null);
    const end = num(raw.end);
    const types = parseChargeTypes(raw.types);
    return {
        supported: end !== null,
        start: num(raw.start),
        end,
        types: types.options,
        type: types.active,
    };
}

/** Does the battery need the helper to match what the user wants? */
export function needsApply(current, {start, end}) {
    if (!current.supported)
        return false;
    if (current.types.includes('Custom') && current.type !== 'Custom')
        return true;
    return current.end !== end || (current.start !== null && current.start !== start);
}

/** Is our protection what is on the battery now (so "off" has something to undo)? */
export function isProtecting(current, {start, end}) {
    return current.supported && !needsApply(current, {start, end}) &&
        (current.end < 100 || current.types.includes('Custom'));
}

// UPower device states
const CHARGING = 1, FULL = 4, PENDING_CHARGE = 5;

/**
 * How the battery is doing, for the island:
 * 'rest' on the charger without charging, 'charging', 'battery' on its own,
 * or 'off' when protection is not on.
 */
export function batteryMode({protect, upowerState}) {
    if (!protect)
        return 'off';
    if (upowerState === FULL || upowerState === PENDING_CHARGE)
        return 'rest';
    if (upowerState === CHARGING)
        return 'charging';
    return 'battery';
}

/** Start below end, both within 1..100 (firmwares refine further). */
export function cleanLimits(start, end) {
    const e = Math.min(100, Math.max(2, Math.round(end)));
    const s = Math.min(e - 1, Math.max(1, Math.round(start)));
    return {start: s, end: e};
}
