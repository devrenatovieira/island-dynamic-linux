// SPDX-License-Identifier: GPL-3.0-or-later
// Wi-Fi and Bluetooth lists: what kind of password a network wants and
// which Bluetooth devices are paired or just nearby. Pure, so plain gjs can
// test it.

// NetworkManager's NM80211ApSecurityFlags and NM80211ApFlags.PRIVACY
const KEY_MGMT_PSK = 0x100;
const KEY_MGMT_802_1X = 0x200;
const KEY_MGMT_SAE = 0x400;
const KEY_MGMT_OWE = 0x800 | 0x1000;
const KEY_MGMT_SUITE_B = 0x2000;
const PRIVACY = 0x1;

/**
 * What joining a network takes, from its access point flags:
 * 'open' | 'owe' (encrypted, no password) | 'psk' (WPA/WPA2 password) |
 * 'sae' (WPA3 password) | 'enterprise' (user + password, certificates) | 'wep'.
 */
export function wifiSecurity({flags = 0, wpa = 0, rsn = 0} = {}) {
    const all = wpa | rsn;
    if (all & (KEY_MGMT_802_1X | KEY_MGMT_SUITE_B))
        return 'enterprise';
    if (all & KEY_MGMT_PSK)
        return 'psk'; // WPA2, or WPA2/WPA3 mixed: the PSK side always works
    if (all & KEY_MGMT_SAE)
        return 'sae';
    if (all & KEY_MGMT_OWE)
        return 'owe';
    if (flags & PRIVACY)
        return 'wep';
    return 'open';
}

/** Can the island ask for this network's password itself? */
export function asksPasswordInline(security) {
    return security === 'psk' || security === 'sae';
}

/** WPA passwords are 8–63 characters, or 64 hex digits. */
export function validWifiPassword(password) {
    const p = password ?? '';
    return (p.length >= 8 && p.length <= 63) || /^[0-9a-fA-F]{64}$/.test(p);
}

/** BlueZ's alias falls back to the address ("AA-BB-…"): no real name. */
function hasName(d) {
    const name = (d.name ?? '').trim();
    return name.length > 0 && !/^([0-9A-F]{2}[-:]){5}[0-9A-F]{2}$/i.test(name);
}

const byName = (a, b) => (a.alias || a.name || '').localeCompare(b.alias || b.name || '');

/**
 * devices: [{name, alias, paired, trusted, connected}] →
 * {paired: connected first then by name, nearby: unpaired ones with a name}.
 */
export function splitDevices(devices) {
    const paired = [];
    const nearby = [];
    for (const d of devices ?? []) {
        if (d.paired || d.trusted)
            paired.push(d);
        else if (hasName(d))
            nearby.push(d);
    }
    paired.sort((a, b) => Number(b.connected) - Number(a.connected) || byName(a, b));
    nearby.sort(byName);
    return {paired, nearby};
}

/** A passkey as the device shows it: six digits. */
export function formatPasskey(n) {
    return String(Math.max(0, Math.floor(Number(n) || 0)) % 1000000).padStart(6, '0');
}
