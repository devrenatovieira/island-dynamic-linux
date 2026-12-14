// SPDX-License-Identifier: GPL-3.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GnomeBluetooth from 'gi://GnomeBluetooth';

import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import {_, fmt} from '../lib/i18n.js';

Gio._promisify(GnomeBluetooth.Client.prototype, 'connect_service');

const BLUE = '#0a84ff';

export class BluetoothService extends EventEmitter {
    constructor(island, settings) {
        super();
        this._island = island;
        this._settings = settings;
        this._devices = [];
        this._ready = false;
        try {
            this._client = new GnomeBluetooth.Client();
            this._store = this._client.get_devices();
            this._client.connectObject(
                'notify::default-adapter-powered', () => this.emit('changed'),
                'notify::default-adapter-state', () => this.emit('changed'),
                this);
            this._store.connectObject('items-changed', () => this._bind(), this);
            this._bind();
        } catch (e) {
            console.debug(`[ilha] Bluetooth indisponível: ${e.message}`);
            this._client = null;
        }
        // devices announce themselves at startup; that is not news
        this._readyId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 4, () => {
            this._ready = true;
            this._readyId = 0;
            return GLib.SOURCE_REMOVE;
        });
    }

    get available() {
        return Boolean(this._client) && this._client.default_adapter_state !== GnomeBluetooth.AdapterState.ABSENT;
    }

    get powered() {
        return Boolean(this._client?.default_adapter_powered);
    }

    set powered(v) {
        if (this._client)
            this._client.default_adapter_powered = v;
    }

    /** Paired devices, connected first. */
    get devices() {
        return this._devices
            .filter(d => d.paired || d.trusted)
            .sort((a, b) => Number(b.connected) - Number(a.connected) || a.alias.localeCompare(b.alias));
    }

    get connectedCount() {
        return this._devices.filter(d => d.connected).length;
    }

    async toggleDevice(device) {
        if (!this.powered)
            this.powered = true;
        try {
            await this._client.connect_service(device.get_object_path(), !device.connected, null);
        } catch (e) {
            this._island.toast({kind: 'banner', icon: 'bluetooth-disabled-symbolic', title: device.alias, subtitle: fmt(_('Falha: {error}'), {error: e.message}), accent: '#ff453a'});
        }
    }

    _bind() {
        for (const d of this._devices)
            d.disconnectObject(this);
        this._devices = [];
        for (let i = 0; i < this._store.get_n_items(); i++) {
            const d = this._store.get_item(i);
            d.connectObject(
                'notify::connected', () => this._onConnected(d),
                'notify::battery-percentage', () => this.emit('changed'),
                this);
            this._devices.push(d);
        }
        this.emit('changed');
    }

    _onConnected(device) {
        this.emit('changed');
        if (!this._ready || !this._settings.get_boolean('enable-bluetooth'))
            return;
        const pct = device.battery_percentage > 0 ? Math.round(device.battery_percentage) : null;
        const icon = Gio.ThemedIcon.new_from_names([`${device.icon}-symbolic`, 'bluetooth-active-symbolic']);
        this._island.toast({
            id: `bt-${device.address}`,
            kind: 'banner',
            icon,
            title: device.alias,
            subtitle: device.connected ? _('Conectado') : _('Desconectado'),
            value: device.connected && pct !== null ? `${pct}%` : undefined,
            accent: device.connected ? BLUE : '#8e8e93',
            tab: 'controls',
        });
    }

    destroy() {
        if (this._readyId)
            GLib.source_remove(this._readyId);
        for (const d of this._devices)
            d.disconnectObject(this);
        this._store?.disconnectObject(this);
        this._client?.disconnectObject(this);
        this._devices = [];
        this._client = this._store = null;
    }
}
