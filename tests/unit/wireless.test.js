import {assertEq} from './assert.js';
import {asksPasswordInline, formatPasskey, splitDevices, validWifiPassword, wifiSecurity} from '../../extension/lib/wireless.js';

export const tests = {
    'segurança do Wi-Fi pelas flags do ponto de acesso': () => {
        assertEq(wifiSecurity({}), 'open');
        assertEq(wifiSecurity({rsn: 0x100}), 'psk'); // WPA2
        assertEq(wifiSecurity({rsn: 0x100 | 0x400}), 'psk'); // WPA2/WPA3 misto
        assertEq(wifiSecurity({rsn: 0x400}), 'sae'); // só WPA3
        assertEq(wifiSecurity({rsn: 0x200}), 'enterprise'); // 802.1X
        assertEq(wifiSecurity({wpa: 0x100, rsn: 0x200}), 'enterprise');
        assertEq(wifiSecurity({rsn: 0x800}), 'owe');
        assertEq(wifiSecurity({flags: 1}), 'wep');
        assertEq([asksPasswordInline('psk'), asksPasswordInline('sae'), asksPasswordInline('enterprise'), asksPasswordInline('open')], [true, true, false, false]);
    },
    'senha WPA: 8 a 63 caracteres ou 64 hex': () => {
        assertEq(validWifiPassword('1234567'), false);
        assertEq(validWifiPassword('12345678'), true);
        assertEq(validWifiPassword('x'.repeat(63)), true);
        assertEq(validWifiPassword('x'.repeat(64)), false);
        assertEq(validWifiPassword('ab'.repeat(32)), true);
        assertEq(validWifiPassword(null), false);
    },
    'bluetooth: pareados (conectados primeiro) e disponíveis com nome': () => {
        const d = (name, o = {}) => ({name, alias: name, paired: false, trusted: false, connected: false, ...o});
        const {paired, nearby} = splitDevices([
            d('X6', {paired: true}),
            d('TW06', {paired: true, connected: true}),
            d('Mouse', {trusted: true}),
            d('Zeta'),
            d('AA-BB-CC-DD-EE-FF'), // sem nome: só o endereço
            d(''),
            d('Alfa'),
        ]);
        assertEq(paired.map(x => x.name), ['TW06', 'Mouse', 'X6']);
        assertEq(nearby.map(x => x.name), ['Alfa', 'Zeta']);
        assertEq(splitDevices(null), {paired: [], nearby: []});
    },
    'código de pareamento com seis dígitos': () => {
        assertEq(formatPasskey(42), '000042');
        assertEq(formatPasskey(123456), '123456');
        assertEq(formatPasskey(undefined), '000000');
    },
};
