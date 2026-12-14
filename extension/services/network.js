// SPDX-License-Identifier: GPL-3.0-or-later
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import NM from 'gi://NM';

import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import {_, fmt} from '../lib/i18n.js';
import {launchDesktop} from '../lib/utils.js';

Gio._promisify(NM.Client, 'new_async', 'new_finish');
Gio._promisify(NM.Client.prototype, 'activate_connection_async', 'activate_connection_finish');
Gio._promisify(NM.Client.prototype, 'add_and_activate_connection_async', 'add_and_activate_connection_finish');
Gio._promisify(NM.Device.prototype, 'disconnect_async', 'disconnect_finish');
Gio._promisify(NM.DeviceWifi.prototype, 'request_scan_async', 'request_scan_finish');

function ssidOf(ap) {
    const bytes = ap.get_ssid();
    return bytes ? NM.utils_ssid_to_utf8(bytes.get_data()) : '';
}

function strengthIcon(strength) {
    if (strength > 80)
        return 'network-wireless-signal-excellent-symbolic';
    if (strength > 55)
        return 'network-wireless-signal-good-symbolic';
    if (strength > 30)
        return 'network-wireless-signal-ok-symbolic';
    return 'network-wireless-signal-weak-symbolic';
}

export class NetworkService extends EventEmitter {
    constructor(island, settings) {
        super();
        this._island = island;
        this._settings = settings;
        this._client = null;
        this._cancellable = new Gio.Cancellable();
        this._lastPrimary = undefined;
        this._init();
    }

    async _init() {
        try {
            this._client = await NM.Client.new_async(this._cancellable);
        } catch (e) {
            console.debug(`[ilha] NetworkManager indisponível: ${e.message}`);
            return;
        }
        this._client.connectObject(
            'notify::primary-connection', () => this._onPrimary(),
            'notify::wireless-enabled', () => this.emit('changed'),
            'notify::networking-enabled', () => this.emit('changed'),
            'device-added', () => this._bindDevices(),
            'device-removed', () => this._bindDevices(),
            this);
        this._bindDevices();
        this._lastPrimary = this._client.primary_connection?.get_id() ?? null;
        this.emit('changed');
    }

    _bindDevices() {
        for (const d of this._wifiDevices ?? [])
            d.disconnectObject(this);
        this._wifiDevices = this._client.get_devices().filter(d => d instanceof NM.DeviceWifi);
        for (const d of this._wifiDevices) {
            d.connectObject(
                'access-point-added', () => this._changedSoon(),
                'access-point-removed', () => this._changedSoon(),
                'notify::active-access-point', () => this.emit('changed'),
                'state-changed', () => this.emit('changed'),
                this);
        }
        this.emit('changed');
    }

    _changedSoon() {
        if (this._soonId)
            return;
        this._soonId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
            this._soonId = 0;
            this.emit('changed');
            return GLib.SOURCE_REMOVE;
        });
    }

    _onPrimary() {
        this.emit('changed');
        const primary = this._client.primary_connection;
        const id = primary?.get_id() ?? null;
        if (id === this._lastPrimary)
            return;
        this._lastPrimary = id;
        if (!this._settings.get_boolean('enable-network'))
            return;
        if (id) {
            this._island.toast({
                id: 'network', kind: 'banner', icon: this.icon,
                title: id, subtitle: _('Conectado'), accent: '#0a84ff', tab: 'controls', duration: 2500,
            });
        } else {
            this._island.toast({
                id: 'network', kind: 'banner', icon: 'network-offline-symbolic',
                title: _('Sem conexão'), subtitle: _('Você está offline'), accent: '#8e8e93', tab: 'controls', duration: 3000,
            });
        }
    }

    get ready() {
        return Boolean(this._client);
    }

    get wifiDevice() {
        return this._wifiDevices?.[0] ?? null;
    }

    get wifiEnabled() {
        return Boolean(this._client?.wireless_enabled);
    }

    set wifiEnabled(v) {
        if (this._client)
            this._client.wireless_enabled = v;
    }

    get primaryName() {
        return this._client?.primary_connection?.get_id() ?? null;
    }

    get primaryType() {
        return this._client?.primary_connection?.get_connection_type() ?? null;
    }

    get icon() {
        const type = this.primaryType;
        if (!type)
            return 'network-offline-symbolic';
        if (type === '802-11-wireless') {
            const ap = this.wifiDevice?.get_active_access_point();
            return ap ? strengthIcon(ap.get_strength()) : 'network-wireless-symbolic';
        }
        if (type === 'vpn' || type === 'wireguard')
            return 'network-vpn-symbolic';
        return 'network-wired-symbolic';
    }

    /** Visible networks, strongest per SSID, the active one first. */
    get accessPoints() {
        const dev = this.wifiDevice;
        if (!dev)
            return [];
        const active = dev.get_active_access_point();
        const activeSsid = active ? ssidOf(active) : null;
        const best = new Map();
        for (const ap of dev.get_access_points()) {
            const ssid = ssidOf(ap);
            if (!ssid)
                continue;
            const cur = best.get(ssid);
            if (!cur || ap.get_strength() > cur.get_strength())
                best.set(ssid, ap);
        }
        const known = new Set(this._savedWifi().map(c => c.ssid));
        return [...best.entries()]
            .map(([ssid, ap]) => ({
                ssid, ap,
                strength: ap.get_strength(),
                icon: strengthIcon(ap.get_strength()),
                secure: ap.get_wpa_flags() !== 0 || ap.get_rsn_flags() !== 0 || (ap.get_flags() & NM['80211ApFlags'].PRIVACY) !== 0,
                active: ssid === activeSsid,
                known: known.has(ssid),
            }))
            .sort((a, b) => Number(b.active) - Number(a.active) || Number(b.known) - Number(a.known) || b.strength - a.strength)
            .slice(0, 12);
    }

    _savedWifi() {
        if (!this._client)
            return [];
        return this._client.get_connections()
            .map(c => ({conn: c, setting: c.get_setting_wireless()}))
            .filter(x => x.setting?.get_ssid())
            .map(x => ({conn: x.conn, ssid: NM.utils_ssid_to_utf8(x.setting.get_ssid().get_data())}));
    }

    async scan() {
        try {
            await this.wifiDevice?.request_scan_async(null);
        } catch {
            // scans are rate limited; harmless
        }
    }

    async connectTo(entry) {
        const dev = this.wifiDevice;
        if (!dev)
            return;
        if (entry.active) {
            try {
                await dev.disconnect_async(null);
            } catch {}
            return;
        }
        const saved = this._savedWifi().find(c => c.ssid === entry.ssid);
        if (saved) {
            try {
                await this._client.activate_connection_async(saved.conn, dev, null, null);
            } catch (e) {
                this._island.toast({kind: 'banner', icon: 'network-wireless-offline-symbolic', title: entry.ssid, subtitle: fmt(_('Falha ao conectar: {error}'), {error: e.message}), accent: '#ff453a'});
            }
            return;
        }
        if (!entry.secure) {
            try {
                await this._client.add_and_activate_connection_async(null, dev, entry.ap.get_path(), null, null);
            } catch {}
            return;
        }
        // a new secured network needs a password dialog: let Settings ask
        this._island.collapse();
        launchDesktop('gnome-wifi-panel.desktop', ['gnome-control-center', 'wifi']);
    }

    destroy() {
        this._cancellable.cancel();
        if (this._soonId)
            GLib.source_remove(this._soonId);
        for (const d of this._wifiDevices ?? [])
            d.disconnectObject(this);
        this._client?.disconnectObject(this);
        this._client = null;
    }
}
