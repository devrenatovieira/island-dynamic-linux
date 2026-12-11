// SPDX-License-Identifier: GPL-3.0-or-later
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';
import * as Volume from 'resource:///org/gnome/shell/ui/status/volume.js';

import {micSource} from '../lib/devices.js';

export class AudioService extends EventEmitter {
    constructor(island) {
        super();
        this._island = island;
        this._control = Volume.getMixerControl();
        this._sink = null;
        this._source = null;
        this._control.connectObject(
            'default-sink-changed', () => this._bindSink(),
            'default-source-changed', () => this._bindSource(),
            'stream-added', () => this.emit('devices-changed'),
            'stream-removed', () => this.emit('devices-changed'),
            'state-changed', () => {
                this._bindSink();
                this._bindSource();
            },
            this);
        this._bindSink();
        this._bindSource();
    }

    _bindSource() {
        this._source?.disconnectObject(this);
        this._source = micSource(this._control.get_default_source());
        this._source?.connectObject('notify::is-muted', () => this.emit('changed'), this);
        this.emit('changed');
        this.emit('devices-changed');
    }

    _bindSink() {
        this._sink?.disconnectObject(this);
        this._sink = this._control.get_default_sink();
        this._sink?.connectObject(
            'notify::volume', () => this.emit('changed'),
            'notify::is-muted', () => this.emit('changed'),
            this);
        this.emit('changed');
        this.emit('devices-changed');
    }

    get maxNorm() {
        return this._control.get_vol_max_norm();
    }

    get volume() {
        return this._sink ? this._sink.volume / this.maxNorm : 0;
    }

    get muted() {
        return this._sink?.is_muted ?? false;
    }

    get icon() {
        if (!this._sink || this.muted || this.volume <= 0)
            return 'audio-volume-muted-symbolic';
        if (this.volume < 0.34)
            return 'audio-volume-low-symbolic';
        if (this.volume < 0.67)
            return 'audio-volume-medium-symbolic';
        return 'audio-volume-high-symbolic';
    }

    setVolume(v) {
        if (!this._sink)
            return;
        v = Math.max(0, Math.min(1, v));
        this._sink.volume = Math.round(v * this.maxNorm);
        this._sink.push_volume();
        if (this.muted && v > 0)
            this._sink.change_is_muted(false);
    }

    nudgeVolume(delta) {
        this.setVolume(this.volume + delta);
        this._island.toast({id: 'osd-volume', kind: 'osd', icon: this.icon, level: this.volume, duration: 1200});
    }

    toggleMute() {
        this._sink?.change_is_muted(!this.muted);
    }

    /** Output devices with a human name. */
    get outputs() {
        return this._control.get_sinks().map(sink => ({
            sink,
            name: sink.get_description() || sink.get_name(),
            icon: sink.get_icon_name() || 'audio-speakers-symbolic',
            active: sink === this._sink,
        }));
    }

    setOutput(sink) {
        this._control.set_default_sink(sink);
    }

    /** Name of the current output device ('' when there is none). */
    get outputName() {
        return this._sink ? this._sink.get_description() || this._sink.get_name() : '';
    }

    // ------------------------------------------------------ microphone ---

    get hasInput() {
        return Boolean(this._source);
    }

    get inputName() {
        return this._source ? this._source.get_description() || this._source.get_name() : '';
    }

    get micMuted() {
        return this._source?.is_muted ?? true;
    }

    toggleMicMute() {
        this._source?.change_is_muted(!this.micMuted);
    }

    /** Microphones (the "monitor" sources that echo an output are left out). */
    get inputs() {
        return this._control.get_sources()
            .filter(src => !(src.get_name() ?? '').endsWith('.monitor'))
            .map(src => ({
                source: src,
                name: src.get_description() || src.get_name(),
                icon: src.get_icon_name() || 'audio-input-microphone-symbolic',
                active: src === this._source,
            }));
    }

    setInput(source) {
        this._control.set_default_source(source);
    }

    destroy() {
        this._sink?.disconnectObject(this);
        this._source?.disconnectObject(this);
        this._control.disconnectObject(this);
        this._sink = this._source = null;
    }
}
