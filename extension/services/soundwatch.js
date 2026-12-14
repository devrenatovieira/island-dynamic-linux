// SPDX-License-Identifier: GPL-3.0-or-later
// Which apps are making sound right now, MPRIS or not (a game, a call, a
// video player without MPRIS, a web page). `pactl subscribe` says when the
// playback streams change; one tiny `parec` per open stream measures its
// level, because an open stream is often silent (a browser tab that once
// played something keeps its stream).

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import {candidateStreams, feedPeak, parseSinkInputs, peakU8} from '../lib/audiostreams.js';

const RATE = 4000; // samples a second: enough for a level meter, almost free
const WINDOW = RATE / 2; // one level reading every half second
const LIST_DEBOUNCE_MS = 250;
const RESTART_SEC = 5;

function launcher() {
    const l = new Gio.SubprocessLauncher({
        flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE,
    });
    // pactl prints JSON names as UTF-8 only in a UTF-8 locale
    l.setenv('LC_ALL', 'C.UTF-8', true);
    return l;
}

export class SoundWatcher extends EventEmitter {
    constructor(settings) {
        super();
        this._settings = settings;
        this._streams = new Map(); // sink-input index → parsed stream
        this._monitors = new Map(); // index → {proc, cancellable, state, max, count, lastWindow}
        this._running = false;
        this._audibleKey = '';
        this.available = Boolean(GLib.find_program_in_path('pactl') && GLib.find_program_in_path('parec'));
        settings.connectObject(
            'changed::media-any-audio', () => this._syncEnabled(),
            'changed::enable-media', () => this._syncEnabled(),
            this);
        this._syncEnabled();
    }

    /** Streams making sound now, oldest first (stable for the rotation). */
    get audible() {
        const out = [];
        for (const [index, mon] of this._monitors) {
            const s = this._streams.get(index);
            if (s && mon.state?.playing)
                out.push(s);
        }
        return out.sort((a, b) => a.index - b.index);
    }

    _syncEnabled() {
        const on = this.available && this._settings.get_boolean('enable-media') &&
            this._settings.get_boolean('media-any-audio');
        if (on && !this._running)
            this._start();
        else if (!on && this._running)
            this._stop();
    }

    _start() {
        this._running = true;
        this._cancellable = new Gio.Cancellable();
        this._subscribe();
        this._list();
        // a stream that stops sending data (paused without corking) reads as silence
        this._tickId = GLib.timeout_add(GLib.PRIORITY_LOW, 500, () => {
            const now = GLib.get_monotonic_time();
            for (const mon of this._monitors.values()) {
                if (now - mon.lastWindow > 700_000) {
                    mon.lastWindow = now;
                    this._feed(mon, 0);
                }
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stop() {
        this._running = false;
        this._cancellable?.cancel();
        this._cancellable = null;
        if (this._tickId)
            GLib.source_remove(this._tickId);
        this._tickId = 0;
        if (this._listId)
            GLib.source_remove(this._listId);
        this._listId = 0;
        if (this._restartId)
            GLib.source_remove(this._restartId);
        this._restartId = 0;
        this._subscriber?.force_exit();
        this._subscriber = null;
        for (const index of [...this._monitors.keys()])
            this._unmonitor(index);
        this._streams.clear();
        this._emitIfChanged();
    }

    _subscribe() {
        let proc;
        try {
            proc = launcher().spawnv(['pactl', 'subscribe']);
        } catch (e) {
            console.debug(`[ilha] pactl subscribe: ${e.message}`);
            return;
        }
        this._subscriber = proc;
        const cancellable = this._cancellable;
        const input = new Gio.DataInputStream({base_stream: proc.get_stdout_pipe()});
        const readLine = () => input.read_line_async(GLib.PRIORITY_LOW, cancellable, (s, res) => {
            let line;
            try {
                [line] = s.read_line_finish_utf8(res);
            } catch {
                return; // cancelled
            }
            if (line === null) { // pactl ended (the sound server restarted)
                if (this._running && this._subscriber === proc) {
                    this._subscriber = null;
                    this._restartId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, RESTART_SEC, () => {
                        this._restartId = 0;
                        if (this._running) {
                            this._subscribe();
                            this._list();
                        }
                        return GLib.SOURCE_REMOVE;
                    });
                }
                return;
            }
            if (line.includes('sink-input'))
                this._scheduleList();
            readLine();
        });
        readLine();
    }

    _scheduleList() {
        if (this._listId)
            return;
        this._listId = GLib.timeout_add(GLib.PRIORITY_LOW, LIST_DEBOUNCE_MS, () => {
            this._listId = 0;
            this._list();
            return GLib.SOURCE_REMOVE;
        });
    }

    _list() {
        if (this._listing) {
            this._listAgain = true;
            return;
        }
        let proc;
        try {
            proc = launcher().spawnv(['pactl', '-f', 'json', 'list', 'sink-inputs']);
        } catch (e) {
            console.debug(`[ilha] pactl list: ${e.message}`);
            return;
        }
        this._listing = true;
        proc.communicate_utf8_async(null, this._cancellable, (p, res) => {
            this._listing = false;
            let out = '';
            try {
                [, out] = p.communicate_utf8_finish(res);
            } catch {
                return; // cancelled
            }
            if (!this._running)
                return;
            this._apply(parseSinkInputs(out ?? ''));
            if (this._listAgain) {
                this._listAgain = false;
                this._list();
            }
        });
    }

    /** New list of streams: watch the new ones, drop the gone or paused ones. */
    _apply(streams) {
        this._streams = new Map(streams.map(s => [s.index, s]));
        const wanted = new Set(candidateStreams(streams).map(s => s.index));
        for (const index of [...this._monitors.keys()]) {
            if (!wanted.has(index))
                this._unmonitor(index);
        }
        for (const index of wanted) {
            if (!this._monitors.has(index))
                this._monitor(index);
        }
        this._emitIfChanged();
    }

    _monitor(index) {
        let proc;
        try {
            proc = launcher().spawnv(['parec', `--monitor-stream=${index}`, '--raw', '--format=u8',
                '--channels=1', `--rate=${RATE}`, '--latency-msec=100',
                '--client-name=Ilha Dinâmica', '--stream-name=nível de áudio',
                // a level meter, not a recording: GNOME Shell's mic indicator
                // (and the island's own) skip this id, as they do for Settings
                '--property=application.id=org.gnome.VolumeControl']);
        } catch (e) {
            console.debug(`[ilha] parec: ${e.message}`);
            return;
        }
        const mon = {proc, cancellable: new Gio.Cancellable(), state: null, max: 0, count: 0,
            lastWindow: GLib.get_monotonic_time()};
        this._monitors.set(index, mon);
        const input = proc.get_stdout_pipe();
        const read = () => input.read_bytes_async(WINDOW, GLib.PRIORITY_LOW, mon.cancellable, (s, res) => {
            let bytes;
            try {
                bytes = s.read_bytes_finish(res);
            } catch {
                return; // cancelled
            }
            if (!bytes || bytes.get_size() === 0) { // the stream went away
                if (this._monitors.get(index) === mon)
                    this._unmonitor(index);
                this._emitIfChanged();
                return;
            }
            const data = bytes.toArray();
            mon.max = Math.max(mon.max, peakU8(data));
            mon.count += data.length;
            if (mon.count >= WINDOW) {
                const peak = mon.max;
                mon.max = 0;
                mon.count = 0;
                mon.lastWindow = GLib.get_monotonic_time();
                this._feed(mon, peak);
            }
            read();
        });
        read();
    }

    _feed(mon, peak) {
        const was = mon.state?.playing ?? false;
        mon.state = feedPeak(mon.state, peak);
        if (mon.state.playing !== was)
            this._emitIfChanged();
    }

    _unmonitor(index) {
        const mon = this._monitors.get(index);
        if (!mon)
            return;
        this._monitors.delete(index);
        mon.cancellable.cancel();
        mon.proc.force_exit();
    }

    /** 'changed' only when who is audible, or what they play, changes. */
    _emitIfChanged() {
        const key = this.audible.map(s => `${s.index}:${s.app}:${s.title}`).join('|');
        if (key === this._audibleKey)
            return;
        this._audibleKey = key;
        this.emit('changed');
    }

    destroy() {
        this._settings.disconnectObject(this);
        if (this._running)
            this._stop();
    }
}
