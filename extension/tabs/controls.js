// SPDX-License-Identifier: GPL-3.0-or-later
// Control centre: toggles, sliders, Wi-Fi / Bluetooth / audio pickers and
// session actions.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {normalizeActions} from '../lib/quickactions.js';
import {validWifiPassword} from '../lib/wireless.js';
import {_, fmt, ngettext} from '../lib/i18n.js';
import {label, makeIcon} from '../lib/utils.js';
import {iconButton, setButtonIcon} from '../lib/widgets.js';
import {PROFILE_ICON, PROFILE_LABEL} from '../services/power.js';
import {emptyState, listRow, pill, scroll, setSliderValue, slider} from './common.js';

function tile({icon, title, onToggle, onMore = null}) {
    const box = new St.BoxLayout({style_class: 'dil-tile-content', x_expand: true});
    const iconW = makeIcon(icon, 18, 'dil-tile-icon');
    box.add_child(iconW);
    const text = new St.BoxLayout({vertical: true, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
    const t = label(title, 'dil-tile-title');
    const sub = label('', 'dil-tile-sub');
    text.add_child(t);
    text.add_child(sub);
    box.add_child(text);
    const button = new St.Button({style_class: 'dil-tile', child: box, x_expand: true, can_focus: true});
    button.connect('clicked', () => onToggle());
    const outer = new St.BoxLayout({style_class: 'dil-tile-outer', x_expand: true});
    outer.add_child(button);
    let more = null;
    if (onMore) {
        more = iconButton('go-next-symbolic', {size: 14, styleClass: 'dil-tile-more', onClick: onMore, accessibleName: fmt(_('{name}: mais'), {name: title})});
        outer.add_child(more);
    }
    return {
        actor: outer,
        set(on, subtitle, newIcon = null) {
            for (const w of [button, more]) {
                if (!w)
                    continue;
                if (on)
                    w.add_style_pseudo_class('checked');
                else
                    w.remove_style_pseudo_class('checked');
            }
            sub.text = subtitle ?? '';
            sub.visible = Boolean(subtitle);
            if (newIcon)
                iconW.gicon = makeIcon(newIcon).gicon;
        },
    };
}

export class ControlsTab {
    constructor(island) {
        this._island = island;
        const s = island.services;
        this._s = s;
        this.actor = new St.BoxLayout({vertical: true, style_class: 'dil-page dil-controls'});

        // ---- main page
        this._main = new St.BoxLayout({vertical: true});
        this.actor.add_child(this._main);

        const grid = new St.Widget({
            layout_manager: new Clutter.GridLayout({column_spacing: 8, row_spacing: 8, column_homogeneous: true}),
            style_class: 'dil-tiles',
        });
        const gl = grid.layout_manager;
        this._wifi = tile({icon: 'network-wireless-symbolic', title: 'Wi-Fi',
            onToggle: () => {
                if (s.network)
                    s.network.wifiEnabled = !s.network.wifiEnabled;
            },
            onMore: () => this._openSub('wifi')});
        this._bt = tile({icon: 'bluetooth-active-symbolic', title: _('Bluetooth'),
            onToggle: () => {
                if (s.bluetooth)
                    s.bluetooth.powered = !s.bluetooth.powered;
            },
            onMore: () => this._openSub('bt')});
        // right under Wi-Fi and Bluetooth: where the sound goes and which mic listens
        this._out = tile({icon: 'audio-speakers-symbolic', title: _('Saída de áudio'),
            onToggle: () => s.audio?.toggleMute(),
            onMore: () => this._openSub('audio')});
        this._mic = tile({icon: 'audio-input-microphone-symbolic', title: _('Microfone'),
            onToggle: () => s.audio?.toggleMicMute(),
            onMore: () => this._openSub('mic')});
        this._dnd = tile({icon: 'notifications-disabled-symbolic', title: _('Não perturbe'), onToggle: () => {
            s.system.dnd = !s.system.dnd;
        }});
        this._dark = tile({icon: 'weather-clear-night-symbolic', title: _('Modo escuro'), onToggle: () => {
            s.system.dark = !s.system.dark;
        }});
        this._night = tile({icon: 'night-light-symbolic', title: _('Luz noturna'), onToggle: () => {
            s.system.nightLight = !s.system.nightLight;
        }});
        this._profile = tile({icon: 'power-profile-balanced-symbolic', title: _('Energia'), onToggle: () => s.power?.cycleProfile()});
        // stop charging at the limit; on the charger the battery rests
        this._batteryTile = tile({icon: 'battery-good-symbolic', title: _('Proteger bateria'),
            onToggle: () => s.power?.setProtection(!s.power.protecting)});
        this._grid = gl;
        this._layoutTiles();
        island.settings.connectObject('changed::controls-audio-tiles', () => this._layoutTiles(), this);
        island.settings.connectObject('changed::controls-battery-tile', () => this._layoutTiles(), this);
        this._main.add_child(grid);

        // sliders
        const sliders = new St.BoxLayout({vertical: true, style_class: 'dil-card dil-sliders'});
        const volRow = new St.BoxLayout({style_class: 'dil-slider-row'});
        this._volIcon = iconButton('audio-volume-high-symbolic', {size: 16, onClick: () => s.audio?.toggleMute(), accessibleName: _('Mudo')});
        this._vol = slider(island, s.audio?.volume ?? 0, v => s.audio?.setVolume(v));
        volRow.add_child(this._volIcon);
        volRow.add_child(this._vol);
        volRow.add_child(iconButton('audio-speakers-symbolic', {size: 15, onClick: () => this._openSub('audio'), accessibleName: _('Saída de áudio')}));
        sliders.add_child(volRow);
        this._brightRow = new St.BoxLayout({style_class: 'dil-slider-row'});
        this._brightRow.add_child(makeIcon('display-brightness-symbolic', 16, 'dil-slider-icon'));
        this._bright = slider(island, s.system.brightness, v => s.system.setBrightness(v));
        this._brightRow.add_child(this._bright);
        sliders.add_child(this._brightRow);
        this._main.add_child(sliders);

        // actions
        const actions = new St.BoxLayout({style_class: 'dil-actions', x_align: Clutter.ActorAlign.CENTER});
        // every action carries its name under the icon, so Suspender is never mistaken for a pause
        const act = (icon, name, fn) => {
            const box = new St.BoxLayout({vertical: true, style_class: 'dil-action-content'});
            const glyph = makeIcon(icon, 17);
            glyph.x_align = Clutter.ActorAlign.CENTER;
            box.add_child(glyph);
            box.add_child(label(name, 'dil-action-label', {ellipsize: false}));
            const b = new St.Button({style_class: 'dil-icon-button dil-action', child: box, can_focus: true, accessible_name: name});
            b.connect('clicked', () => fn());
            actions.add_child(b);
            return b;
        };
        act('applets-screenshooter-symbolic', _('Captura'), () => s.system.screenshot());
        act('org.gnome.Settings-symbolic', _('Ajustes'), () => s.system.openSettings());
        act('system-lock-screen-symbolic', _('Bloquear'), () => s.system.lock());
        act('weather-clear-night-symbolic', _('Suspender'), () => s.system.suspend());
        const logOut = act('system-log-out-symbolic', _('Sair'), () => s.system.logOut());
        island.settings.bind('show-logout', logOut, 'visible', Gio.SettingsBindFlags.GET);
        act('system-reboot-symbolic', _('Reiniciar'), () => s.system.reboot());
        act('system-shutdown-symbolic', _('Desligar'), () => s.system.powerOff());
        this._main.add_child(actions);

        // the user's own quick actions (Personalizar Ilha → Ações rápidas)
        this._quick = new St.BoxLayout({style_class: 'dil-quick-actions', x_align: Clutter.ActorAlign.CENTER});
        this._main.add_child(this._quick);
        this._quickCancel = new Gio.Cancellable();
        this._buildQuickActions();
        island.settings.connectObject('changed::quick-actions', () => this._buildQuickActions(), this);

        // ---- sub page
        this._sub = new St.BoxLayout({vertical: true, visible: false});
        const subHead = new St.BoxLayout({style_class: 'dil-sub-head'});
        subHead.add_child(iconButton('go-previous-symbolic', {size: 15, onClick: () => this._closeSub(), accessibleName: _('Voltar')}));
        this._subTitle = label('', 'dil-sub-title', {xExpand: true});
        subHead.add_child(this._subTitle);
        this._subAction = new St.Bin();
        subHead.add_child(this._subAction);
        this._sub.add_child(subHead);
        this._list = new St.BoxLayout({vertical: true, style_class: 'dil-list'});
        this._sub.add_child(scroll(this._list, 300));
        this.actor.add_child(this._sub);
        this._subKind = null;

        s.network?.connectObject('changed', () => this._sync(), this);
        s.bluetooth?.connectObject('changed', () => this._sync(), this);
        s.audio?.connectObject('changed', () => this._sync(), 'devices-changed', () => this._sync(), this);
        s.system.connectObject('toggles-changed', () => this._sync(), 'brightness-changed', () => this._sync(), this);
        s.power?.connectObject('changed', () => this._sync(), this);
    }

    _buildQuickActions() {
        this._quick.destroy_all_children();
        const actions = normalizeActions(this._island.settings.get_value('quick-actions').deepUnpack());
        for (const a of actions)
            this._quick.add_child(pill(a.name, {icon: a.icon, onClick: () => this._runQuickAction(a)}));
        this._quick.visible = actions.length > 0;
        if (this._shown)
            this._island.relayout();
    }

    /** Runs the user's own command with sh -c, detached; a failure shows up as a toast. */
    _runQuickAction(a) {
        const fail = subtitle => this._island.toast({kind: 'banner', icon: 'dialog-warning-symbolic', title: fmt(_('{action} falhou'), {action: a.name}), subtitle, accent: '#ff453a'});
        let proc;
        try {
            const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE});
            launcher.set_cwd(GLib.get_home_dir());
            proc = launcher.spawnv(['sh', '-c', a.command]);
        } catch (e) {
            fail(e.message);
            return;
        }
        this._island.collapse();
        const cancel = this._quickCancel;
        proc.wait_check_async(cancel, (p, res) => {
            try {
                p.wait_check_finish(res);
            } catch (e) {
                if (!cancel.is_cancelled())
                    fail(p.get_if_exited() ? fmt(_('Saiu com código {code}'), {code: p.get_exit_status()}) : e.message);
            }
        });
    }

    _openSub(kind) {
        if (this._subKind === 'bt' && kind !== 'bt')
            this._s.bluetooth?.stopDiscovery();
        else if (kind === 'bt' && this._subKind !== 'bt')
            this._s.bluetooth?.startDiscovery();
        this._subKind = kind;
        this._listKey = null;
        this._wifiAsk = null;
        this._main.hide();
        this._sub.show();
        this._subAction.child?.destroy();
        if (kind === 'wifi') {
            this._s.network?.scan();
            this._subAction.set_child(iconButton('emblem-system-symbolic', {size: 14, onClick: () => this._s.system.openSettings('wifi'), accessibleName: _('Configurações de Wi-Fi')}));
        } else if (kind === 'bt') {
            this._subAction.set_child(iconButton('emblem-system-symbolic', {size: 14, onClick: () => this._s.system.openSettings('bluetooth'), accessibleName: _('Configurações de Bluetooth')}));
        } else if (kind === 'audio' || kind === 'mic') {
            this._subAction.set_child(iconButton('emblem-system-symbolic', {size: 14, onClick: () => this._s.system.openSettings('sound'), accessibleName: _('Configurações de som')}));
        }
        this._sync();
        this._island.relayout();
    }

    _closeSub() {
        if (this._subKind === 'bt')
            this._s.bluetooth?.stopDiscovery();
        this._subKind = null;
        this._listKey = null;
        this._wifiAsk = null;
        this._sub.hide();
        this._main.show();
        this._sync();
        this._island.relayout();
    }

    _syncBatteryTile(power) {
        const {start, end} = power.limits;
        const mode = power.batteryMode;
        const text = {
            off: power.helperInstalled ? _('Desligado') : _('Toque para ativar (pede senha uma vez)'),
            rest: _('Em repouso · na tomada'),
            charging: fmt(_('Carregando até {end}%'), {end}),
            battery: fmt(_('Volta a carregar abaixo de {start}%'), {start}),
        }[mode];
        this._batteryTile.set(mode !== 'off', text, mode === 'rest' ? 'battery-full-charged-symbolic' : 'battery-good-symbolic');
    }

    /** Two per row; the output and microphone tiles can be switched off without leaving a hole. */
    _layoutTiles() {
        const audio = this._island.settings.get_boolean('controls-audio-tiles');
        // only on laptops whose firmware can limit the charge
        const battery = Boolean(this._s.power?.protectionSupported) && this._island.settings.get_boolean('controls-battery-tile');
        const all = [this._wifi, this._bt, this._out, this._mic, this._dnd, this._dark, this._night, this._profile, this._batteryTile];
        for (const t of all) {
            if (t.actor.get_parent())
                t.actor.get_parent().remove_child(t.actor);
        }
        this._out.actor.visible = this._mic.actor.visible = audio;
        this._batteryTile.actor.visible = battery;
        all.filter(t => (audio || (t !== this._out && t !== this._mic)) && (battery || t !== this._batteryTile))
            .forEach((t, i) => this._grid.attach(t.actor, i % 2, Math.floor(i / 2), 1, 1));
    }

    _sync() {
        if (!this._shown)
            return;
        const s = this._s;
        const net = s.network;
        if (net?.ready) {
            const wifiOn = net.wifiEnabled;
            this._wifi.set(wifiOn, wifiOn ? net.primaryName ?? _('Desconectado') : _('Desligado'), net.icon);
        } else {
            this._wifi.set(false, _('Indisponível'));
        }
        const bt = s.bluetooth;
        if (bt?.available) {
            const n = bt.connectedCount;
            this._bt.set(bt.powered, bt.powered ? (n ? fmt(ngettext('{n} conectado', '{n} conectados', n), {n}) : _('Ligado')) : _('Desligado'),
                bt.powered ? 'bluetooth-active-symbolic' : 'bluetooth-disabled-symbolic');
        } else {
            this._bt.set(false, _('Indisponível'));
        }
        this._dnd.set(s.system.dnd, s.system.dnd ? _('Ativado') : '');
        this._dark.set(s.system.dark, '');
        this._night.set(s.system.nightLight, '');
        this._night.actor.visible = s.system.hasNightLight;
        const prof = s.power?.profile;
        this._profile.set(prof === 'performance', prof ? PROFILE_LABEL[prof] : _('Indisponível'), prof ? PROFILE_ICON[prof] : null);
        if (s.power?.protectionSupported)
            this._syncBatteryTile(s.power);

        if (s.audio) {
            setSliderValue(this._vol, s.audio.volume);
            setButtonIcon(this._volIcon, s.audio.icon);
            const out = s.audio.outputName;
            this._out.set(Boolean(out) && !s.audio.muted, out ? `${s.audio.muted ? `${_('Mudo')} · ` : ''}${out}` : _('Nenhuma saída'), s.audio.icon);
            const mic = s.audio.inputName;
            this._mic.set(s.audio.hasInput && !s.audio.micMuted, mic ? `${s.audio.micMuted ? `${_('Mudo')} · ` : ''}${mic}` : _('Nenhum microfone'),
                s.audio.hasInput && !s.audio.micMuted ? 'audio-input-microphone-symbolic' : 'microphone-disabled-symbolic');
        } else {
            this._out.set(false, _('Indisponível'));
            this._mic.set(false, _('Indisponível'));
        }
        this._brightRow.visible = s.system.hasBrightness;
        if (s.system.hasBrightness)
            setSliderValue(this._bright, s.system.brightness);

        if (this._subKind)
            this._syncList();
    }

    /** Tap on a network: join it, or ask for its password right here. */
    async _joinWifi(ap) {
        const net = this._s.network;
        if (!net || net.connecting)
            return;
        this._wifiError = null;
        const r = await net.connectTo(ap);
        if (this._subKind !== 'wifi')
            return;
        if (r === 'password')
            this._wifiAsk = {ssid: ap.ssid, text: '', error: null, busy: false, reveal: false};
        else if (r?.error)
            this._wifiError = {ssid: ap.ssid, message: r.error};
        this._syncList();
    }

    _cancelWifiAsk() {
        if (this._wifiAsk?.busy)
            return;
        this._wifiAsk = null;
        this._syncList();
    }

    async _submitWifiPassword() {
        const ask = this._wifiAsk;
        const net = this._s.network;
        if (!ask || ask.busy || !net)
            return;
        if (!validWifiPassword(ask.text)) {
            ask.error = _('A senha precisa ter de 8 a 63 caracteres');
            this._syncList();
            return;
        }
        const ap = net.accessPoints.find(a => a.ssid === ask.ssid);
        if (!ap) {
            this._wifiAsk = null;
            this._syncList();
            return;
        }
        ask.busy = true;
        ask.error = null;
        this._syncList();
        const r = await net.connectTo(ap, ask.text);
        if (this._wifiAsk !== ask)
            return; // closed meanwhile
        ask.busy = false;
        if (r === 'ok')
            this._wifiAsk = null;
        else
            ask.error = r?.error ?? _('Não conectou');
        this._syncList();
    }

    /** Password field under the network being joined. */
    _passwordBox(ap) {
        const ask = this._wifiAsk;
        const box = new St.BoxLayout({vertical: true, style_class: 'dil-wifi-password'});
        const row = new St.BoxLayout({style_class: 'dil-wifi-password-row'});
        const entry = new St.Entry({
            style_class: 'dil-password-entry', hint_text: ap.security === 'sae' ? _('Senha (WPA3)') : _('Senha'),
            can_focus: true, x_expand: true, text: ask.text,
        });
        const text = entry.clutter_text;
        text.password_char = ask.reveal ? 0 : 0x2022; // •
        text.connect('text-changed', () => {
            ask.text = text.text;
        });
        text.connect('activate', () => this._submitWifiPassword());
        text.connect('key-focus-in', () => this._island.pinOpen?.());
        entry.reactive = !ask.busy;
        row.add_child(entry);
        row.add_child(iconButton(ask.reveal ? 'view-conceal-symbolic' : 'view-reveal-symbolic', {
            size: 14, accessibleName: ask.reveal ? _('Esconder senha') : _('Mostrar senha'),
            onClick: () => {
                ask.reveal = !ask.reveal;
                text.password_char = ask.reveal ? 0 : 0x2022; // •
            },
        }));
        row.add_child(pill(ask.busy ? _('Conectando…') : _('Conectar'), {
            styleClass: 'dil-pill-primary', onClick: () => this._submitWifiPassword(),
        }));
        box.add_child(row);
        if (ask.error)
            box.add_child(label(ask.error, 'dil-wifi-password-error', {lines: 2}));
        if (!ask.busy) {
            GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                if (entry.get_stage()) {
                    entry.grab_key_focus();
                    text.set_cursor_position(-1);
                }
                return GLib.SOURCE_REMOVE;
            });
        }
        return box;
    }

    /** What the open list shows, to skip rebuilding it when nothing visible changed. */
    _listSignature() {
        const s = this._s;
        if (this._subKind === 'wifi') {
            const net = s.network;
            if (this._wifiAsk) // typing a password: the list holds still
                return `ask|${this._wifiAsk.ssid}|${this._wifiAsk.error ?? ''}|${this._wifiAsk.busy}`;
            const aps = net?.accessPoints ?? [];
            return `wifi|${Boolean(net?.wifiDevice)}|${net?.wifiEnabled}|${net?.connecting}|${this._wifiError?.ssid}|${
                aps.map(a => `${a.ssid}:${a.icon}:${a.active}:${a.known}:${a.secure}`).join(',')}`;
        }
        if (this._subKind === 'bt') {
            const bt = s.bluetooth;
            const dev = d => `${d.get_object_path()}:${d.alias}:${d.connected}:${Math.round(d.battery_percentage)}`;
            return `bt|${bt?.available}|${bt?.powered}|${bt?.discovering}|${bt?.pairing}|${
                (bt?.devices ?? []).map(dev).join(',')}|${(bt?.nearby ?? []).map(dev).join(',')}`;
        }
        return null; // audio lists are short and calm: always rebuilt
    }

    _syncList() {
        const s = this._s;
        const key = this._listSignature();
        if (key !== null && key === this._listKey)
            return;
        this._listKey = key;
        this._list.destroy_all_children();
        const check = () => makeIcon('object-select-symbolic', 15, 'dil-check');
        const section = text => this._list.add_child(label(text, 'dil-section-title dil-list-section'));
        if (this._subKind === 'wifi') {
            this._subTitle.text = _('Redes Wi-Fi');
            const net = s.network;
            if (!net?.wifiDevice) {
                this._list.add_child(emptyState('network-wireless-disabled-symbolic', _('Sem adaptador Wi-Fi')));
            } else if (!net.wifiEnabled) {
                this._list.add_child(emptyState('network-wireless-disabled-symbolic', _('Wi-Fi desligado')));
            } else {
                const aps = net.accessPoints;
                const ask = this._wifiAsk;
                for (const ap of ask ? aps.filter(a => a.ssid === ask.ssid) : aps) {
                    const trailing = new St.BoxLayout({style_class: 'dil-row-trailing'});
                    if (ap.secure)
                        trailing.add_child(makeIcon('channel-secure-symbolic', 13, 'dil-dim'));
                    if (ap.active)
                        trailing.add_child(check());
                    let subtitle = ap.active ? _('Conectado · toque para desconectar') : ap.known ? _('Salva') : '';
                    if (ask)
                        subtitle = _('Digite a senha · toque aqui para cancelar');
                    if (net.connecting === ap.ssid)
                        subtitle = _('Conectando…');
                    else if (this._wifiError?.ssid === ap.ssid)
                        subtitle = this._wifiError.message;
                    this._list.add_child(listRow({
                        icon: ap.icon, title: ap.ssid, subtitle, trailing,
                        onClick: () => ask ? this._cancelWifiAsk() : this._joinWifi(ap),
                        styleClass: ap.active ? 'active' : '',
                    }));
                    if (ask)
                        this._list.add_child(this._passwordBox(ap));
                }
                if (ask && !aps.some(a => a.ssid === ask.ssid))
                    this._wifiAsk = null; // the network went away
                if (!aps.length)
                    this._list.add_child(emptyState('network-wireless-acquiring-symbolic', _('Procurando redes…')));
            }
        } else if (this._subKind === 'bt') {
            this._subTitle.text = _('Dispositivos Bluetooth');
            const bt = s.bluetooth;
            if (!bt?.available || !bt.powered) {
                this._list.add_child(emptyState('bluetooth-disabled-symbolic', _('Bluetooth desligado')));
            } else {
                const paired = bt.devices;
                const nearby = bt.nearby;
                if (paired.length)
                    section(_('Pareados'));
                for (const d of paired) {
                    const pct = d.battery_percentage > 0 ? ` · ${Math.round(d.battery_percentage)}%` : '';
                    this._list.add_child(listRow({
                        icon: `${d.icon || 'bluetooth'}-symbolic`,
                        title: d.alias || d.name || d.address,
                        subtitle: `${d.connected ? _('Conectado') : _('Desconectado')}${pct}`,
                        trailing: d.connected ? check() : null,
                        onClick: () => bt.toggleDevice(d),
                        styleClass: d.connected ? 'active' : '',
                    }));
                }
                section(bt.discovering ? _('Disponíveis · procurando…') : _('Disponíveis'));
                for (const d of nearby) {
                    const busy = bt.pairing === d.get_object_path();
                    this._list.add_child(listRow({
                        icon: `${d.icon || 'bluetooth'}-symbolic`,
                        title: d.alias || d.name,
                        subtitle: busy ? _('Pareando…') : _('Toque para parear'),
                        onClick: () => {
                            if (!bt.pairing)
                                bt.pair(d);
                        },
                    }));
                }
                if (!nearby.length) {
                    this._list.add_child(label(_('Nenhum aparelho por perto. Deixe-o em modo de pareamento.'),
                        'dil-list-row-subtitle dil-list-hint'));
                }
            }
        } else if (this._subKind === 'audio') {
            this._subTitle.text = _('Saída de áudio');
            for (const o of s.audio?.outputs ?? []) {
                this._list.add_child(listRow({
                    icon: o.icon.endsWith('-symbolic') ? o.icon : `${o.icon}-symbolic`,
                    title: o.name,
                    trailing: o.active ? check() : null,
                    onClick: () => s.audio.setOutput(o.sink),
                    styleClass: o.active ? 'active' : '',
                }));
            }
            if (!s.audio?.outputs.length)
                this._list.add_child(emptyState('audio-speakers-symbolic', _('Nenhuma saída de áudio')));
        } else if (this._subKind === 'mic') {
            this._subTitle.text = _('Microfone');
            for (const i of s.audio?.inputs ?? []) {
                this._list.add_child(listRow({
                    icon: i.icon.endsWith('-symbolic') ? i.icon : `${i.icon}-symbolic`,
                    title: i.name,
                    trailing: i.active ? check() : null,
                    onClick: () => s.audio.setInput(i.source),
                    styleClass: i.active ? 'active' : '',
                }));
            }
            if (!s.audio?.inputs.length)
                this._list.add_child(emptyState('audio-input-microphone-symbolic', _('Nenhum microfone')));
        }
        this._island.relayout();
    }

    onShow() {
        this._shown = true;
        this._sync();
    }

    onHide() {
        this._shown = false;
        if (this._subKind)
            this._closeSub();
    }

    destroy() {
        this._quickCancel.cancel();
        const s = this._s;
        if (this._subKind === 'bt')
            s.bluetooth?.stopDiscovery();
        this._subKind = null;
        for (const svc of [s.network, s.bluetooth, s.audio, s.system, s.power])
            svc?.disconnectObject(this);
        this._island.settings.disconnectObject(this);
        this.actor.destroy();
    }
}
