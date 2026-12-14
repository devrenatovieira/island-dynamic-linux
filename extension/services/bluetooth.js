// SPDX-License-Identifier: GPL-3.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GnomeBluetooth from 'gi://GnomeBluetooth';

import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import {_, fmt} from '../lib/i18n.js';
import {splitDevices} from '../lib/wireless.js';
import {PairingAgent, bluez} from './btagent.js';

Gio._promisify(GnomeBluetooth.Client.prototype, 'connect_service');

const BLUE = '#0a84ff';

export class BluetoothService extends EventEmitter {
    constructor(island, settings) {
        super();
        this._island = island;
        this._settings = settings;
        this._devices = [];
        this._ready = false;
        this._pairing = null; // object path of the device being paired
        this._discoverers = 0;
        this._agent = new PairingAgent(island, path => {
            const d = this._devices.find(x => x.get_object_path() === path);
            return {name: d?.alias || d?.name || _('dispositivo'), icon: d?.icon ?? ''};
        });
        try {
            this._client = new GnomeBluetooth.Client();
            this._store = this._client.get_devices();
            this._client.connectObject(
                'notify::default-adapter-powered', () => {
                    this._syncDiscovery();
                    this.emit('changed');
                },
                'notify::default-adapter-state', () => this.emit('changed'),
                'notify::default-adapter-setup-mode', () => this.emit('changed'),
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
        return splitDevices(this._devices).paired;
    }

    /** Devices in range that are not paired yet (with a name), while searching. */
    get nearby() {
        return splitDevices(this._devices).nearby;
    }

    /** Is the adapter looking for devices right now? */
    get discovering() {
        return Boolean(this._client?.default_adapter_setup_mode);
    }

    /**
     * Search for devices while someone looks at the list; counted, so two
     * lists open at once do not stop each other's search.
     */
    startDiscovery() {
        if (!this._client)
            return;
        this._discoverers++;
        if (!this.powered)
            return; // starts when the adapter comes on (see _syncDiscovery)
        this._client.default_adapter_setup_mode = true;
    }

    stopDiscovery() {
        if (this._discoverers === 0)
            return;
        if (--this._discoverers === 0 && this._client)
            this._client.default_adapter_setup_mode = false;
    }

    _syncDiscovery() {
        if (this._client && this._discoverers > 0 && this.powered && !this.discovering)
            this._client.default_adapter_setup_mode = true;
    }

    /** Object path of the device being paired, or null. */
    get pairing() {
        return this._pairing;
    }

    /** Pair a nearby device, trust it and connect; asks for codes through the island. */
    async pair(device) {
        if (this._pairing)
            return false;
        const path = device.get_object_path();
        this._pairing = path;
        this.emit('changed');
        try {
            await this._agent.acquire();
            await bluez(path, 'org.bluez.Device1', 'Pair', null);
            await bluez(path, 'org.freedesktop.DBus.Properties', 'Set',
                new GLib.Variant('(ssv)', ['org.bluez.Device1', 'Trusted', new GLib.Variant('b', true)]));
            try {
                await this._client.connect_service(path, true, null);
            } catch {
                // paired; some devices (phones) have nothing to connect to
            }
            return true;
        } catch (e) {
            const msg = Gio.DBusError.get_remote_error(e) ?? '';
            if (!/AlreadyExists/.test(msg)) {
                const why = /AuthenticationCanceled|AuthenticationRejected|Rejected/.test(msg) ? _('Pareamento cancelado')
                    : /AuthenticationFailed/.test(msg) ? _('Código não confere')
                        : /ConnectionAttemptFailed|AuthenticationTimeout|Timeout/.test(msg) ? _('O aparelho não respondeu: deixe-o em modo de pareamento')
                            : Gio.DBusError.strip_remote_error(e) || e.message;
                this._island.toast({
                    kind: 'banner', icon: 'bluetooth-disabled-symbolic', accent: '#ff453a',
                    title: device.alias || device.name, subtitle: fmt(_('Não pareou: {error}'), {error: why}), tab: 'controls',
                });
            }
            return false;
        } finally {
            this._pairing = null;
            await this._agent.release();
            this.emit('changed');
        }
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
                'notify::paired', () => this.emit('changed'),
                'notify::trusted', () => this.emit('changed'),
                'notify::alias', () => this.emit('changed'),
                'notify::name', () => this.emit('changed'),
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
        if (this._discoverers > 0 && this._client)
            this._client.default_adapter_setup_mode = false;
        this._discoverers = 0;
        this._agent.destroy();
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
