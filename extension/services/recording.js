// SPDX-License-Identifier: GPL-3.0-or-later
import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {formatClock, label} from '../lib/utils.js';
import {PulseDot} from '../lib/widgets.js';

const RED = '#ff453a';

export class RecordingService {
    constructor(island, settings) {
        this._island = island;
        this._settings = settings;
        this._labels = new Set();
        this._tickId = 0;
        Main.screenshotUI?.connectObject('notify::screencast-in-progress', () => this._sync(), this);
        settings.connectObject('changed::enable-recording', () => this._sync(), this);
        this._sync();
    }

    _sync() {
        this._stop();
        if (!Main.screenshotUI?.screencast_in_progress || !this._settings.get_boolean('enable-recording')) {
            this._island.removeActivity('recording');
            return;
        }
        const start = GLib.get_monotonic_time();
        const text = () => formatClock((GLib.get_monotonic_time() - start) / 1e6);
        this._tickId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            const t = text();
            for (const l of this._labels)
                l.text = t;
            return GLib.SOURCE_CONTINUE;
        });
        this._island.setActivity('recording', {
            priority: 100,
            accent: RED,
            left: () => new PulseDot({size: 10, color: RED}),
            right: () => {
                const l = label(text(), 'dil-live-timer dil-live-rec', {ellipsize: false});
                this._labels.add(l);
                l.connect('destroy', () => this._labels.delete(l));
                return l;
            },
            bubble: () => new PulseDot({size: 10, color: RED}),
            tab: 'home', // the chip there stops it; a click on the island opens it
            onClick: () => Main.screenshotUI.stopScreencast(),
        });
    }

    _stop() {
        if (this._tickId)
            GLib.source_remove(this._tickId);
        this._tickId = 0;
    }

    destroy() {
        this._stop();
        Main.screenshotUI?.disconnectObject(this);
        this._settings.disconnectObject(this);
        this._island.removeActivity('recording');
    }
}
