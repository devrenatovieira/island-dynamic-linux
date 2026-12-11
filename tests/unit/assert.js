// SPDX-License-Identifier: GPL-3.0-or-later
// Tiny assertion helpers for the gjs unit runner.

export function assert(cond, msg = 'assertion failed') {
    if (!cond)
        throw new Error(msg);
}

export function assertEq(actual, expected, msg = '') {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a !== e)
        throw new Error(`${msg ? `${msg}: ` : ''}expected ${e}, got ${a}`);
}
