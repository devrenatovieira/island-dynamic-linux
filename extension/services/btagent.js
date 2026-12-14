// SPDX-License-Identifier: GPL-3.0-or-later
// BlueZ pairing agent, registered only while the island pairs a device (so
// GNOME Settings keeps its own agent for everything else). Devices that just
// work pair without a word; a code to confirm or to type on a keyboard shows
// up on the island.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {_, fmt} from '../lib/i18n.js';
import {formatPasskey} from '../lib/wireless.js';

const PATH = '/org/gnome/Shell/IslandDynamicLinux/BluetoothAgent';
const TOAST = 'bt-pairing';
const BLUE = '#0a84ff';

const XML = `<node>
  <interface name="org.bluez.Agent1">
    <method name="Release"/>
    <method name="RequestPinCode"><arg type="o" direction="in"/><arg type="s" direction="out"/></method>
    <method name="DisplayPinCode"><arg type="o" direction="in"/><arg type="s" direction="in"/></method>
    <method name="RequestPasskey"><arg type="o" direction="in"/><arg type="u" direction="out"/></method>
    <method name="DisplayPasskey"><arg type="o" direction="in"/><arg type="u" direction="in"/><arg type="q" direction="in"/></method>
    <method name="RequestConfirmation"><arg type="o" direction="in"/><arg type="u" direction="in"/></method>
    <method name="RequestAuthorization"><arg type="o" direction="in"/></method>
    <method name="AuthorizeService"><arg type="o" direction="in"/><arg type="s" direction="in"/></method>
    <method name="Cancel"/>
  </interface>
</node>`;

function bluez(path, iface, method, params, type = null) {
    return new Promise((resolve, reject) => {
        Gio.DBus.system.call('org.bluez', path, iface, method, params, type,
            Gio.DBusCallFlags.NONE, 120000, null, (conn, res) => { // pairing waits on the user
                try {
                    resolve(conn.call_finish(res));
                } catch (e) {
                    reject(e);
                }
            });
    });
}

export class PairingAgent {
    /** lookup(path) → {name, icon} of the device, for the island's text. */
    constructor(island, lookup) {
        this._island = island;
        this._lookup = lookup;
        this._users = 0;
        this._pending = null; // invocation waiting for a yes/no
    }

    async acquire() {
        if (this._users++ > 0)
            return;
        this._dbus = Gio.DBusExportedObject.wrapJSObject(XML, this);
        this._dbus.export(Gio.DBus.system, PATH);
        try {
            await bluez('/org/bluez', 'org.bluez.AgentManager1', 'RegisterAgent',
                new GLib.Variant('(os)', [PATH, 'KeyboardDisplay']));
        } catch (e) {
            this._users = 0;
            this._unexport();
            throw e;
        }
    }

    async release() {
        if (this._users === 0 || --this._users > 0)
            return;
        this._answer(false);
        this._island.removeToast(TOAST);
        try {
            await bluez('/org/bluez', 'org.bluez.AgentManager1', 'UnregisterAgent',
                new GLib.Variant('(o)', [PATH]));
        } catch {
            // BlueZ restarted or already dropped it
        }
        this._unexport();
    }

    _unexport() {
        this._dbus?.unexport();
        this._dbus = null;
    }

    _show(device, subtitle, extra = {}) {
        this._island.toast({
            id: TOAST, kind: 'banner', icon: 'bluetooth-active-symbolic',
            title: fmt(_('Parear {device}'), {device: this._lookup(device).name}),
            subtitle, accent: BLUE, tab: 'controls', sticky: true, duration: 60000,
            ...extra,
        });
    }

    /** Settle a waiting yes/no (Cancel, a new request, or the island going). */
    _answer(yes) {
        const inv = this._pending;
        this._pending = null;
        if (!inv)
            return;
        if (yes)
            inv.return_value(null);
        else
            inv.return_dbus_error('org.bluez.Error.Rejected', 'Recusado');
    }

    // ---- org.bluez.Agent1

    Release() {
        this._island.removeToast(TOAST);
    }

    /** Old devices: a keyboard types the PIN shown; anything else gets 0000. */
    RequestPinCode(device) {
        if (!/keyboard|input/i.test(this._lookup(device).icon ?? ''))
            return '0000';
        const pin = formatPasskey(GLib.random_int_range(0, 1000000));
        this._show(device, fmt(_('Digite {code} no teclado e aperte Enter'), {code: pin}));
        return pin;
    }

    DisplayPinCode(device, pin) {
        this._show(device, fmt(_('Digite {code} no teclado e aperte Enter'), {code: pin}));
    }

    RequestPasskeyAsync([device], invocation) {
        // a device asking us to type its code (rare): Settings has the dialog for it
        this._show(device, _('Este aparelho pede um código: pareie pelas Configurações'), {sticky: false, duration: 6000});
        invocation.return_dbus_error('org.bluez.Error.Rejected', 'Sem entrada de código');
    }

    DisplayPasskey(device, passkey, _entered) {
        this._show(device, fmt(_('Digite {code} no teclado e aperte Enter'), {code: formatPasskey(passkey)}));
    }

    RequestConfirmationAsync([device, passkey], invocation) {
        this._answer(false);
        this._pending = invocation;
        this._show(device, fmt(_('O código {code} aparece no aparelho?'), {code: formatPasskey(passkey)}), {
            actions: [
                {label: _('Parear'), style: 'primary', onClick: () => this._answer(true)},
                {label: _('Cancelar'), onClick: () => this._answer(false)},
            ],
        });
    }

    RequestAuthorization(_device) {
        // only registered while the user pairs from the island: this is that pairing
    }

    AuthorizeService(_device, _uuid) {
    }

    Cancel() {
        this._answer(false);
        this._island.removeToast(TOAST);
    }

    destroy() {
        this._users = 1;
        this.release();
    }
}

export {bluez};
