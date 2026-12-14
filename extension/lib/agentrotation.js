// SPDX-License-Identifier: GPL-3.0-or-later
// Several agents at work: the pill shows one at a time and moves on every few
// seconds; whoever waits for you comes first. Pure, so plain gjs can test it.

export const ROTATE_SEC = 4;

/**
 * Agents shown in the pill, in rotation order: waiting ones, then busy ones
 * (passive ones such as a loaded Ollama model are left out), keeping the
 * given order inside each group.
 */
export function rotationOrder(sessions) {
    const waiting = sessions.filter(s => s.state === 'waiting');
    const busy = sessions.filter(s => s.state === 'busy' && !s.passive);
    return [...waiting, ...busy];
}

/**
 * Which agent to show.
 * @param {object[]} order from rotationOrder()
 * @param {?string} currentKey the one on screen now
 * @param {boolean} advance true when the rotation timer fired
 * @returns {number} index into order, or -1 when empty
 */
export function pickAgent(order, currentKey, advance) {
    if (!order.length)
        return -1;
    const i = order.findIndex(s => s.key === currentKey);
    if (advance)
        return (i + 1) % order.length; // i === -1 starts over at 0
    // someone started waiting for you: show them right away
    if (order[0].state === 'waiting' && (i < 0 || order[i].state !== 'waiting'))
        return 0;
    return Math.max(0, i);
}
