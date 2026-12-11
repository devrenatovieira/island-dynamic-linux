// SPDX-License-Identifier: GPL-3.0-or-later
// System stats, brightness, desktop toggles and session actions.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import {launchDesktop, readTextSync, spawnDetached} from '../lib/utils.js';

const VIRTUAL_IF = /^(lo|docker|veth|br-|virbr|vnet|tun|tap|wg)/;

export class SystemService extends EventEmitter {
    constructor(island) {
        super();
        this._island = island;
        this._lastCpu = null;
        this._lastNet = null;
        this._sampleId = 0;
        this._users = 0;
        this.stats = {cpu: 0, mem: 0, down: 0, up: 0, memUsedGb: 0, memTotalGb: 0};

        this._iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._notif = new Gio.Settings({schema_id: 'org.gnome.desktop.notifications'});
        try {
            this._color = new Gio.Settings({schema_id: 'org.gnome.settings-daemon.plugins.color'});
        } catch {
            this._color = null;
        }
        this._iface.connectObject('changed::color-scheme', () => this.emit('toggles-changed'), this);
        this._notif.connectObject('changed::show-banners', () => this.emit('toggles-changed'), this);
        this._color?.connectObject('changed::night-light-enabled', () => this.emit('toggles-changed'), this);

        const scale = Main.brightnessManager?.globalScale;
        scale?.connectObject('notify::value', () => this.emit('brightness-changed'), this);
    }

    // ------------------------------------------------------------- stats ---

    /** Sample stats every 1.5 s while at least one consumer wants them. */
    acquireStats() {
        this._users++;
        if (!this._sampleId) {
            this._sample();
            this._sampleId = GLib.timeout_add(GLib.PRIORITY_LOW, 1500, () => {
                this._sample();
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    releaseStats() {
        this._users = Math.max(0, this._users - 1);
        if (!this._users && this._sampleId) {
            GLib.source_remove(this._sampleId);
            this._sampleId = 0;
        }
    }

    _sample() {
        const cpuLine = readTextSync('/proc/stat').split('\n')[0].trim().split(/\s+/).slice(1, 9).map(Number);
        const idle = cpuLine[3] + cpuLine[4];
        const total = cpuLine.reduce((a, b) => a + b, 0);
        if (this._lastCpu && total > this._lastCpu.total)
            this.stats.cpu = Math.round(100 * (1 - (idle - this._lastCpu.idle) / (total - this._lastCpu.total)));
        this._lastCpu = {idle, total};

        const mem = readTextSync('/proc/meminfo');
        const kb = n => Number(new RegExp(`^${n}:\\s+(\\d+)`, 'm').exec(mem)?.[1] ?? 0);
        const memTotal = kb('MemTotal');
        const memAvail = kb('MemAvailable');
        this.stats.mem = memTotal ? Math.round(100 * (1 - memAvail / memTotal)) : 0;
        this.stats.memTotalGb = memTotal / 1048576;
        this.stats.memUsedGb = (memTotal - memAvail) / 1048576;

        let rx = 0, tx = 0;
        for (const line of readTextSync('/proc/net/dev').split('\n').slice(2)) {
            const [name, counters] = line.split(':');
            if (!counters || VIRTUAL_IF.test(name.trim()))
                continue;
            const v = counters.trim().split(/\s+/).map(Number);
            rx += v[0];
            tx += v[8];
        }
        const now = GLib.get_monotonic_time();
        if (this._lastNet) {
            const dt = (now - this._lastNet.t) / 1e6;
            this.stats.down = Math.max(0, (rx - this._lastNet.rx) / dt);
            this.stats.up = Math.max(0, (tx - this._lastNet.tx) / dt);
        }
        this._lastNet = {rx, tx, t: now};
        this.emit('stats');
    }

    // ------------------------------------------------------- brightness ---

    get hasBrightness() {
        return Boolean(Main.brightnessManager?.globalScale);
    }

    get brightness() {
        return Main.brightnessManager?.globalScale?.value ?? 0;
    }

    setBrightness(v) {
        const scale = Main.brightnessManager?.globalScale;
        if (scale)
            scale.value = Math.max(0.01, Math.min(1, v));
    }

    // ---------------------------------------------------------- toggles ---

    get dark() {
        return this._iface.get_string('color-scheme') === 'prefer-dark';
    }

    set dark(v) {
        this._iface.set_string('color-scheme', v ? 'prefer-dark' : 'default');
    }

    get dnd() {
        return !this._notif.get_boolean('show-banners');
    }

    set dnd(v) {
        this._notif.set_boolean('show-banners', !v);
    }

    get hasNightLight() {
        return Boolean(this._color);
    }

    get nightLight() {
        return this._color?.get_boolean('night-light-enabled') ?? false;
    }

    set nightLight(v) {
        this._color?.set_boolean('night-light-enabled', v);
    }

    // ---------------------------------------------------------- session ---

    openSettings(panel = null) {
        this._island.collapse();
        if (panel)
            spawnDetached(['gnome-control-center', panel]);
        else
            launchDesktop('org.gnome.Settings.desktop', ['gnome-control-center']);
    }

    lock() {
        this._island.collapse();
        Main.screenShield?.lock(true);
    }

    suspend() {
        this._island.collapse();
        Gio.DBus.system.call('org.freedesktop.login1', '/org/freedesktop/login1', 'org.freedesktop.login1.Manager',
            'Suspend', new GLib.Variant('(b)', [true]), null, Gio.DBusCallFlags.NONE, -1, null, null);
    }

    /** GNOME's own dialog asks for confirmation (with a countdown) before restarting. */
    reboot() {
        this._island.collapse();
        spawnDetached(['gnome-session-quit', '--reboot']);
    }

    powerOff() {
        this._island.collapse();
        spawnDetached(['gnome-session-quit', '--power-off']);
    }

    screenshot() {
        this._island.collapse();
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            Main.screenshotUI?.open().catch?.(() => {});
            return GLib.SOURCE_REMOVE;
        });
    }

    destroy() {
        if (this._sampleId)
            GLib.source_remove(this._sampleId);
        this._iface.disconnectObject(this);
        this._notif.disconnectObject(this);
        this._color?.disconnectObject(this);
        Main.brightnessManager?.globalScale?.disconnectObject(this);
    }
}
