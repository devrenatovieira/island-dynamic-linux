// SPDX-License-Identifier: GPL-3.0-or-later
// Privacy indicator: a quiet live activity with a coloured dot for each
// thing in use — microphone (orange), camera (green), screen shared (purple) —
// and the name of the app recording audio. Same sources as GNOME Shell's own
// indicators: the mixer's recording streams, Shell.CameraMonitor (Shell 47+;
// skipped where it does not exist) and the remote-access controller.
// While the microphone or the camera is in use (a call), the time since it
// started ticks next to the app name.

import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Volume from 'resource:///org/gnome/shell/ui/status/volume.js';

import {COLORS, activeKinds, callClock, inCall, micUsers, privacyText} from '../lib/privacy.js';
import {formatClock, label} from '../lib/utils.js';
import {PulseDot} from '../lib/widgets.js';

const ID = 'privacy';

export class PrivacyService {
    constructor(island, settings) {
        this._island = island;
        this._settings = settings;
        this._state = {mic: [], camera: false, screen: false};
        this._key = '';
        this._handles = new Set();
        this._call = {start: 0, endedAt: 0};
        this._timerLabels = new Set();
        this._tickId = 0;

        this._control = Volume.getMixerControl();
        this._control.connectObject(
            'stream-added', () => this._sync(),
            'stream-removed', () => this._sync(),
            'state-changed', () => this._sync(),
            this);

        this._camera = null;
        if (Shell.CameraMonitor) { // Shell 47+
            try {
                this._camera = new Shell.CameraMonitor();
                this._camera.connectObject('notify::cameras-in-use', () => this._sync(), this);
            } catch (e) {
                console.warn(`[ilha] câmera: ${e.message}`);
                this._camera = null;
            }
        }

        this._remote = global.backend.get_remote_access_controller?.() ?? null;
        this._remote?.connectObject('new-handle', (_c, handle) => this._onHandle(handle), this);

        settings.connectObject(
            'changed::enable-privacy', () => this._sync(),
            'changed::privacy-call-timer', () => this._sync(),
            this);
        this._sync();
    }

    _onHandle(handle) {
        if (handle.is_recording) // screen recordings have their own red dot
            return;
        this._handles.add(handle);
        handle.connectObject('stopped', () => {
            handle.disconnectObject(this);
            this._handles.delete(handle);
            this._sync();
        }, this);
        this._sync();
    }

    _micOutputs() {
        let outputs = [];
        try {
            outputs = this._control.get_source_outputs();
        } catch {
            return [];
        }
        const apps = Shell.AppSystem.get_default();
        return outputs.map(o => {
            const appId = o.get_application_id?.() ?? '';
            const app = appId ? apps.lookup_app(`${appId}.desktop`) ?? apps.lookup_app(appId) : null;
            return {appId, name: app?.get_name() ?? o.get_name?.() ?? appId};
        });
    }

    _sync() {
        if (this._destroyed)
            return;
        const on = this._settings.get_boolean('enable-privacy');
        this._state = {
            mic: on ? micUsers(this._micOutputs()) : [],
            camera: on && Boolean(this._camera?.cameras_in_use),
            screen: on && this._handles.size > 0,
        };
        const now = GLib.get_monotonic_time() / 1000;
        this._call = callClock(this._call, inCall(this._state), now);
        const timed = inCall(this._state) && this._settings.get_boolean('privacy-call-timer');
        this._setTicking(timed);
        const kinds = activeKinds(this._state);
        const text = privacyText(this._state);
        const key = `${kinds.join(',')}|${text}|${timed}`;
        if (key === this._key)
            return;
        this._key = key;
        if (!kinds.length) {
            this._island.removeActivity(ID);
            return;
        }
        const dots = () => {
            const box = new St.BoxLayout({style_class: 'dil-privacy-dots', y_align: 2 /* CENTER */});
            for (const k of kinds)
                box.add_child(new PulseDot({size: 8, color: COLORS[k], pulse: false}));
            return box;
        };
        this._island.setActivity(ID, {
            priority: 20, // the quietest: anything else takes the island, this rides in the bubble
            accent: COLORS[kinds[0]],
            left: dots,
            right: () => timed ? this._nameAndClock(text) : label(text, 'dil-live-privacy'),
            bubble: dots,
            tab: 'controls',
        });
    }

    /** App name plus the call time, which ticks every second. */
    _nameAndClock(text) {
        const box = new St.BoxLayout({style_class: 'dil-privacy-call', y_align: 2 /* CENTER */});
        box.add_child(label(text, 'dil-live-privacy'));
        const clock = label(this.callTime(), 'dil-live-timer dil-privacy-clock', {ellipsize: false});
        this._timerLabels.add(clock);
        clock.connect('destroy', () => this._timerLabels.delete(clock));
        box.add_child(clock);
        return box;
    }

    _setTicking(on) {
        if (on === Boolean(this._tickId))
            return;
        if (!on) {
            GLib.source_remove(this._tickId);
            this._tickId = 0;
            return;
        }
        this._tickId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            const t = this.callTime();
            for (const l of this._timerLabels)
                l.text = t;
            return GLib.SOURCE_CONTINUE;
        });
    }

    /** "12:34" since the call started; '' with no call. */
    callTime() {
        if (!this._call.start || this._call.endedAt)
            return '';
        return formatClock((GLib.get_monotonic_time() / 1000 - this._call.start) / 1000);
    }

    /** For tests and the island: what is in use right now. */
    get state() {
        return this._state;
    }

    destroy() {
        this._destroyed = true;
        this._setTicking(false);
        this._timerLabels.clear();
        this._control?.disconnectObject(this);
        this._camera?.disconnectObject(this);
        this._camera = null;
        this._remote?.disconnectObject(this);
        for (const h of this._handles)
            h.disconnectObject(this);
        this._handles.clear();
        this._settings.disconnectObject(this);
        this._island.removeActivity(ID);
    }
}
