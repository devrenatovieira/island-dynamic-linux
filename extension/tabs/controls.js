// SPDX-License-Identifier: GPL-3.0-or-later
// Control centre: toggles, sliders, Wi-Fi / Bluetooth / audio pickers and
// session actions.

import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {label, makeIcon} from '../lib/utils.js';
import {iconButton, setButtonIcon} from '../lib/widgets.js';
import {PROFILE_ICON, PROFILE_LABEL} from '../services/power.js';
import {emptyState, listRow, scroll, setSliderValue, slider} from './common.js';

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
        more = iconButton('go-next-symbolic', {size: 14, styleClass: 'dil-tile-more', onClick: onMore, accessibleName: `${title}: mais`});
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
        this._bt = tile({icon: 'bluetooth-active-symbolic', title: 'Bluetooth',
            onToggle: () => {
                if (s.bluetooth)
                    s.bluetooth.powered = !s.bluetooth.powered;
            },
            onMore: () => this._openSub('bt')});
        // right under Wi-Fi and Bluetooth: where the sound goes and which mic listens
        this._out = tile({icon: 'audio-speakers-symbolic', title: 'Saída de áudio',
            onToggle: () => s.audio?.toggleMute(),
            onMore: () => this._openSub('audio')});
        this._mic = tile({icon: 'audio-input-microphone-symbolic', title: 'Microfone',
            onToggle: () => s.audio?.toggleMicMute(),
            onMore: () => this._openSub('mic')});
        this._dnd = tile({icon: 'notifications-disabled-symbolic', title: 'Não perturbe', onToggle: () => {
            s.system.dnd = !s.system.dnd;
        }});
        this._dark = tile({icon: 'weather-clear-night-symbolic', title: 'Modo escuro', onToggle: () => {
            s.system.dark = !s.system.dark;
        }});
        this._night = tile({icon: 'night-light-symbolic', title: 'Luz noturna', onToggle: () => {
            s.system.nightLight = !s.system.nightLight;
        }});
        this._profile = tile({icon: 'power-profile-balanced-symbolic', title: 'Energia', onToggle: () => s.power?.cycleProfile()});
        this._grid = gl;
        this._layoutTiles();
        island.settings.connectObject('changed::controls-audio-tiles', () => this._layoutTiles(), this);
        this._main.add_child(grid);

        // sliders
        const sliders = new St.BoxLayout({vertical: true, style_class: 'dil-card dil-sliders'});
        const volRow = new St.BoxLayout({style_class: 'dil-slider-row'});
        this._volIcon = iconButton('audio-volume-high-symbolic', {size: 16, onClick: () => s.audio?.toggleMute(), accessibleName: 'Mudo'});
        this._vol = slider(island, s.audio?.volume ?? 0, v => s.audio?.setVolume(v));
        volRow.add_child(this._volIcon);
        volRow.add_child(this._vol);
        volRow.add_child(iconButton('audio-speakers-symbolic', {size: 15, onClick: () => this._openSub('audio'), accessibleName: 'Saída de áudio'}));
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
        };
        act('applets-screenshooter-symbolic', 'Captura', () => s.system.screenshot());
        act('org.gnome.Settings-symbolic', 'Ajustes', () => s.system.openSettings());
        act('system-lock-screen-symbolic', 'Bloquear', () => s.system.lock());
        act('weather-clear-night-symbolic', 'Suspender', () => s.system.suspend());
        act('system-reboot-symbolic', 'Reiniciar', () => s.system.reboot());
        act('system-shutdown-symbolic', 'Desligar', () => s.system.powerOff());
        this._main.add_child(actions);

        // ---- sub page
        this._sub = new St.BoxLayout({vertical: true, visible: false});
        const subHead = new St.BoxLayout({style_class: 'dil-sub-head'});
        subHead.add_child(iconButton('go-previous-symbolic', {size: 15, onClick: () => this._closeSub(), accessibleName: 'Voltar'}));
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

    _openSub(kind) {
        this._subKind = kind;
        this._main.hide();
        this._sub.show();
        this._subAction.child?.destroy();
        if (kind === 'wifi') {
            this._s.network?.scan();
            this._subAction.set_child(iconButton('emblem-system-symbolic', {size: 14, onClick: () => this._s.system.openSettings('wifi'), accessibleName: 'Configurações de Wi-Fi'}));
        } else if (kind === 'bt') {
            this._subAction.set_child(iconButton('emblem-system-symbolic', {size: 14, onClick: () => this._s.system.openSettings('bluetooth'), accessibleName: 'Configurações de Bluetooth'}));
        } else if (kind === 'audio' || kind === 'mic') {
            this._subAction.set_child(iconButton('emblem-system-symbolic', {size: 14, onClick: () => this._s.system.openSettings('sound'), accessibleName: 'Configurações de som'}));
        }
        this._sync();
        this._island.relayout();
    }

    _closeSub() {
        this._subKind = null;
        this._sub.hide();
        this._main.show();
        this._sync();
        this._island.relayout();
    }

    /** Two per row; the output and microphone tiles can be switched off without leaving a hole. */
    _layoutTiles() {
        const audio = this._island.settings.get_boolean('controls-audio-tiles');
        const all = [this._wifi, this._bt, this._out, this._mic, this._dnd, this._dark, this._night, this._profile];
        for (const t of all) {
            if (t.actor.get_parent())
                t.actor.get_parent().remove_child(t.actor);
        }
        this._out.actor.visible = this._mic.actor.visible = audio;
        all.filter(t => audio || (t !== this._out && t !== this._mic))
            .forEach((t, i) => this._grid.attach(t.actor, i % 2, Math.floor(i / 2), 1, 1));
    }

    _sync() {
        if (!this._shown)
            return;
        const s = this._s;
        const net = s.network;
        if (net?.ready) {
            const wifiOn = net.wifiEnabled;
            this._wifi.set(wifiOn, wifiOn ? net.primaryName ?? 'Desconectado' : 'Desligado', net.icon);
        } else {
            this._wifi.set(false, 'Indisponível');
        }
        const bt = s.bluetooth;
        if (bt?.available) {
            const n = bt.connectedCount;
            this._bt.set(bt.powered, bt.powered ? (n ? `${n} conectado${n > 1 ? 's' : ''}` : 'Ligado') : 'Desligado',
                bt.powered ? 'bluetooth-active-symbolic' : 'bluetooth-disabled-symbolic');
        } else {
            this._bt.set(false, 'Indisponível');
        }
        this._dnd.set(s.system.dnd, s.system.dnd ? 'Ativado' : '');
        this._dark.set(s.system.dark, '');
        this._night.set(s.system.nightLight, '');
        this._night.actor.visible = s.system.hasNightLight;
        const prof = s.power?.profile;
        this._profile.set(prof === 'performance', prof ? PROFILE_LABEL[prof] : 'Indisponível', prof ? PROFILE_ICON[prof] : null);

        if (s.audio) {
            setSliderValue(this._vol, s.audio.volume);
            setButtonIcon(this._volIcon, s.audio.icon);
            const out = s.audio.outputName;
            this._out.set(Boolean(out) && !s.audio.muted, out ? `${s.audio.muted ? 'Mudo · ' : ''}${out}` : 'Nenhuma saída', s.audio.icon);
            const mic = s.audio.inputName;
            this._mic.set(s.audio.hasInput && !s.audio.micMuted, mic ? `${s.audio.micMuted ? 'Mudo · ' : ''}${mic}` : 'Nenhum microfone',
                s.audio.hasInput && !s.audio.micMuted ? 'audio-input-microphone-symbolic' : 'microphone-disabled-symbolic');
        } else {
            this._out.set(false, 'Indisponível');
            this._mic.set(false, 'Indisponível');
        }
        this._brightRow.visible = s.system.hasBrightness;
        if (s.system.hasBrightness)
            setSliderValue(this._bright, s.system.brightness);

        if (this._subKind)
            this._syncList();
    }

    _syncList() {
        const s = this._s;
        this._list.destroy_all_children();
        const check = () => makeIcon('object-select-symbolic', 15, 'dil-check');
        if (this._subKind === 'wifi') {
            this._subTitle.text = 'Redes Wi-Fi';
            const net = s.network;
            if (!net?.wifiDevice) {
                this._list.add_child(emptyState('network-wireless-disabled-symbolic', 'Sem adaptador Wi-Fi'));
            } else if (!net.wifiEnabled) {
                this._list.add_child(emptyState('network-wireless-disabled-symbolic', 'Wi-Fi desligado'));
            } else {
                for (const ap of net.accessPoints) {
                    const trailing = new St.BoxLayout({style_class: 'dil-row-trailing'});
                    if (ap.secure)
                        trailing.add_child(makeIcon('channel-secure-symbolic', 13, 'dil-dim'));
                    if (ap.active)
                        trailing.add_child(check());
                    this._list.add_child(listRow({
                        icon: ap.icon, title: ap.ssid,
                        subtitle: ap.active ? 'Conectado · toque para desconectar' : ap.known ? 'Salva' : '',
                        trailing, onClick: () => net.connectTo(ap),
                        styleClass: ap.active ? 'active' : '',
                    }));
                }
                if (!net.accessPoints.length)
                    this._list.add_child(emptyState('network-wireless-acquiring-symbolic', 'Procurando redes…'));
            }
        } else if (this._subKind === 'bt') {
            this._subTitle.text = 'Dispositivos Bluetooth';
            const bt = s.bluetooth;
            if (!bt?.available || !bt.powered) {
                this._list.add_child(emptyState('bluetooth-disabled-symbolic', 'Bluetooth desligado'));
            } else {
                for (const d of bt.devices) {
                    const pct = d.battery_percentage > 0 ? ` · ${Math.round(d.battery_percentage)}%` : '';
                    this._list.add_child(listRow({
                        icon: `${d.icon || 'bluetooth'}-symbolic`,
                        title: d.alias || d.name || d.address,
                        subtitle: `${d.connected ? 'Conectado' : 'Desconectado'}${pct}`,
                        trailing: d.connected ? check() : null,
                        onClick: () => bt.toggleDevice(d),
                        styleClass: d.connected ? 'active' : '',
                    }));
                }
                if (!bt.devices.length)
                    this._list.add_child(emptyState('bluetooth-active-symbolic', 'Nenhum dispositivo pareado', 'Pareie pelas Configurações.'));
            }
        } else if (this._subKind === 'audio') {
            this._subTitle.text = 'Saída de áudio';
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
                this._list.add_child(emptyState('audio-speakers-symbolic', 'Nenhuma saída de áudio'));
        } else if (this._subKind === 'mic') {
            this._subTitle.text = 'Microfone';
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
                this._list.add_child(emptyState('audio-input-microphone-symbolic', 'Nenhum microfone'));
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
        const s = this._s;
        for (const svc of [s.network, s.bluetooth, s.audio, s.system, s.power])
            svc?.disconnectObject(this);
        this._island.settings.disconnectObject(this);
        this.actor.destroy();
    }
}
