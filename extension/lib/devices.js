// SPDX-License-Identifier: GPL-3.0-or-later
// Audio device rules. Pure, so plain gjs can test them.

/**
 * The default source only if it is a real microphone: with no capture device
 * PulseAudio/PipeWire fall back to an output's "monitor", which only echoes
 * what plays (muting it would silence nothing the user expects).
 * @param {?{get_name(): ?string}} source
 */
export function micSource(source) {
    return source && !(source.get_name() ?? '').endsWith('.monitor') ? source : null;
}
