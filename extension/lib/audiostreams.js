// SPDX-License-Identifier: GPL-3.0-or-later
// Sound from any app, not only MPRIS players: the PipeWire/PulseAudio
// playback streams ("sink inputs"), which of them really make sound, and
// which ones an MPRIS player already shows. Pure, so plain gjs can test it.

// stream names that say nothing about what plays: the app's name is shown instead
const GENERIC_TITLES = new Set([
    '', 'playback', 'audio stream', 'audiostream', 'audio', 'output', 'sound', 'stream',
    'simple dsp', 'alsa playback', 'pcm playback', 'speech-dispatcher', 'outputstream',
    'audio-volume-change', 'webrtc voiceengine', 'sdl audio', 'openal', 'fmod',
]);

// system sounds and accessibility voices: short, and never "something playing"
const SKIPPED_ROLES = new Set(['event', 'notification', 'a11y', 'accessibility', 'alarm', 'test']);
const SKIPPED_BINARIES = new Set(['gnome-shell', 'canberra-gtk-play', 'paplay', 'pw-play', 'pw-cat', 'parec', 'pw-record']);

/** Lowercase letters and digits only: "Mozilla Firefox" → "mozillafirefox". */
export function normalize(s) {
    return String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * `pactl -f json list sink-inputs` → plain stream objects.
 * @param {string|object[]} json
 * @returns {{index: number, app: string, title: string, pid: number, binary: string,
 *   appId: string, iconName: string, corked: boolean, muted: boolean, role: string}[]}
 */
export function parseSinkInputs(json) {
    let list;
    try {
        list = typeof json === 'string' ? JSON.parse(json) : json;
    } catch {
        return [];
    }
    if (!Array.isArray(list))
        return [];
    return list.filter(s => Number.isInteger(s?.index)).map(s => {
        const p = s.properties ?? {};
        return {
            index: s.index,
            app: String(p['application.name'] ?? '').trim(),
            title: String(p['media.name'] ?? '').trim(),
            pid: Number(p['application.process.id']) || 0,
            binary: String(p['application.process.binary'] ?? '').trim(),
            // sandboxed apps say who they are; others may set application.id
            appId: String(p['pipewire.access.portal.app_id'] ?? p['application.id'] ?? p['pipewire.snap.id'] ?? '').trim(),
            iconName: String(p['application.icon_name'] ?? p['application.icon-name'] ?? '').trim(),
            corked: s.corked === true || p['pulse.corked'] === 'true',
            muted: s.mute === true,
            role: String(p['media.role'] ?? '').trim().toLowerCase(),
        };
    });
}

/** Streams worth listening to: not paused, not muted, not a system beep. */
export function candidateStreams(streams) {
    return streams.filter(s => !s.corked && !s.muted &&
        !SKIPPED_ROLES.has(s.role) && !SKIPPED_BINARIES.has(s.binary));
}

/** The app's name as people know it ("Firefox"), never empty. */
export function streamApp(s) {
    return s.app || s.binary || s.appId || '?';
}

/** What plays: the stream's own name, unless it is generic ("Playback"). */
export function streamTitle(s) {
    const t = (s.title ?? '').trim();
    if (GENERIC_TITLES.has(t.toLowerCase()) || normalize(t) === normalize(streamApp(s)))
        return '';
    return t;
}

/** One line for the pill: "Title · App", or just the app. */
export function streamLabel(s) {
    const title = streamTitle(s);
    return title ? `${title} · ${streamApp(s)}` : streamApp(s);
}

function namesOfStream(s) {
    return [s.app, s.binary, s.appId, s.appId.split('.').pop()].map(normalize).filter(n => n.length >= 3);
}

function namesOfPlayer(p) {
    // org.mpris.MediaPlayer2.firefox.instance_1_7 → "firefox"
    const bus = (p.busName ?? '').replace(/^org\.mpris\.MediaPlayer2\./, '').split('.')[0];
    const entry = p.desktopEntry ?? '';
    return [p.identity, entry, entry.split('.').pop(), bus].map(normalize).filter(n => n.length >= 3);
}

/** Same app on both sides: same process or a name in common. */
export function sameApp(stream, player) {
    if (stream.pid && player.pid && stream.pid === player.pid)
        return true;
    const a = namesOfStream(stream);
    const b = namesOfPlayer(player);
    return a.some(x => b.some(y => x === y || (x.length >= 4 && y.length >= 4 && (x.includes(y) || y.includes(x)))));
}

/**
 * Is this stream the sound of a playing MPRIS player (already on the island)?
 * Yes when the app matches and either the names match ("Song - YouTube" vs
 * "Song") or it is that app's only audible stream.
 * @param {object} stream
 * @param {object[]} audibleOfApp every audible stream, to count the app's own
 * @param {{busName, identity, desktopEntry, pid, title, playing}[]} players
 */
export function coveredByPlayer(stream, audibleOfApp, players) {
    for (const p of players) {
        if (!p.playing || !sameApp(stream, p))
            continue;
        const st = normalize(stream.title);
        const pt = normalize(p.title);
        if (pt && st && (st.includes(pt) || pt.includes(st)))
            return true;
        const siblings = audibleOfApp.filter(o => sameApp(o, p));
        if (siblings.length <= 1)
            return true;
    }
    return false;
}

/** Peak of unsigned 8-bit samples, 0..1 (128 is silence). */
export function peakU8(bytes) {
    let max = 0;
    for (let i = 0; i < bytes.length; i++) {
        const d = Math.abs(bytes[i] - 128);
        if (d > max)
            max = d;
    }
    return max / 128;
}

export const LOUD = 0.02; // below this a stream is silent (dither, room tone)
export const START_WINDOWS = 2; // loud windows in the last three to count as playing
export const STOP_WINDOWS = 6; // quiet windows in a row to count as stopped

/**
 * Debounced "is it playing", fed one window peak at a time, so a click or a
 * beep does not pop the island open and a short pause does not close it.
 * @param {{playing: boolean, recent: boolean[], quiet: number}} state
 * @param {number} peak 0..1
 * @returns the next state
 */
export function feedPeak(state, peak) {
    const loud = peak >= LOUD;
    const recent = [...(state?.recent ?? []), loud].slice(-3);
    const quiet = loud ? 0 : (state?.quiet ?? 0) + 1;
    let playing = state?.playing ?? false;
    if (!playing && recent.filter(Boolean).length >= START_WINDOWS)
        playing = true;
    else if (playing && quiet >= STOP_WINDOWS)
        playing = false;
    return {playing, recent, quiet};
}
