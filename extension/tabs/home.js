// SPDX-License-Identifier: GPL-3.0-or-later
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {formatSize} from '../lib/storage.js';
import {formatBytesRate, formatTokens, label, makeIcon} from '../lib/utils.js';
import {Cover, LevelBar, ProgressRing, Sparkle} from '../lib/widgets.js';
import {TOOLS} from '../services/ai.js';
import {card, pill} from './common.js';

function stat(icon, title) {
    const c = card('dil-stat');
    const head = new St.BoxLayout({style_class: 'dil-stat-head'});
    head.add_child(makeIcon(icon, 13, 'dil-stat-icon'));
    head.add_child(label(title, 'dil-stat-title', {xExpand: true}));
    const value = label('—', 'dil-stat-value', {ellipsize: false});
    head.add_child(value);
    c.add_child(head);
    const bar = new LevelBar({width: 100, height: 5, color: '#ffffff'});
    c.add_child(bar);
    const sub = label('', 'dil-stat-sub');
    c.add_child(sub);
    return {actor: c, value, bar, sub};
}

const tint = v => (v > 85 ? '#ff453a' : v > 65 ? '#ff9f0a' : '#30d158');

/** Storage card: the system disk; a click unfolds every disk of the device. */
function storageCard(onToggle) {
    const c = card('dil-stat dil-storage');
    const head = new St.BoxLayout({style_class: 'dil-stat-head'});
    head.add_child(makeIcon('drive-harddisk-symbolic', 13, 'dil-stat-icon'));
    head.add_child(label('Armazenamento', 'dil-stat-title', {xExpand: true}));
    const value = label('—', 'dil-stat-value', {ellipsize: false});
    head.add_child(value);
    const chevron = makeIcon('pan-down-symbolic', 12, 'dil-stat-icon dil-storage-chevron');
    chevron.y_align = Clutter.ActorAlign.CENTER;
    head.add_child(chevron);
    c.add_child(head);
    const bar = new LevelBar({width: 100, height: 5, color: '#ffffff'});
    bar.x_expand = true;
    c.add_child(bar);
    const sub = label('', 'dil-stat-sub');
    c.add_child(sub);
    const details = new St.BoxLayout({vertical: true, style_class: 'dil-storage-details', visible: false});
    c.add_child(details);
    const button = new St.Button({child: c, x_expand: true, can_focus: true, style_class: 'dil-storage-button', accessible_name: 'Armazenamento'});
    button.connect('clicked', () => onToggle());
    return {actor: button, button, value, bar, sub, details, chevron};
}

function diskRow(d) {
    const row = new St.BoxLayout({vertical: true, style_class: 'dil-disk'});
    const head = new St.BoxLayout({style_class: 'dil-stat-head'});
    head.add_child(label(d.label, 'dil-disk-name', {xExpand: true}));
    head.add_child(label(`${Math.round(d.pct * 100)}%`, 'dil-stat-value', {ellipsize: false}));
    row.add_child(head);
    const bar = new LevelBar({width: 100, height: 4, color: tint(d.pct * 100)});
    bar.x_expand = true;
    bar.set({value: d.pct, color: tint(d.pct * 100)});
    row.add_child(bar);
    row.add_child(label(`${formatSize(d.used)} usados · ${formatSize(d.free)} livres · ${formatSize(d.size)} · ${d.mount} (${d.fs})`, 'dil-stat-sub'));
    return row;
}

export class HomeTab {
    constructor(island) {
        this._island = island;
        const s = island.services;
        this.actor = new St.BoxLayout({vertical: true, style_class: 'dil-page dil-home'});

        // clock + battery
        const top = new St.BoxLayout({style_class: 'dil-home-top'});
        const clockBox = new St.BoxLayout({vertical: true, x_expand: true});
        this._time = label('', 'dil-home-time', {ellipsize: false});
        this._date = label('', 'dil-home-date');
        clockBox.add_child(this._time);
        clockBox.add_child(this._date);
        top.add_child(clockBox);

        this._battery = new St.BoxLayout({style_class: 'dil-home-battery', y_align: Clutter.ActorAlign.CENTER});
        this._batRing = new ProgressRing({size: 46, lineWidth: 4, color: '#30d158'});
        this._batPct = label('', 'dil-home-battery-pct', {ellipsize: false});
        this._batPct.x_align = Clutter.ActorAlign.CENTER;
        this._batRing.add_child(this._batPct);
        const batText = new St.BoxLayout({vertical: true, y_align: Clutter.ActorAlign.CENTER, style_class: 'dil-home-battery-text'});
        this._batState = label('', 'dil-home-battery-state');
        this._batTime = label('', 'dil-home-battery-time');
        batText.add_child(this._batState);
        batText.add_child(this._batTime);
        this._battery.add_child(batText);
        this._battery.add_child(this._batRing);
        top.add_child(this._battery);
        this.actor.add_child(top);

        // stats
        const stats = new St.BoxLayout({style_class: 'dil-stats'});
        this._cpu = stat('utilities-system-monitor-symbolic', 'CPU');
        this._mem = stat('drive-harddisk-solidstate-symbolic', 'Memória');
        this._net = stat('network-transmit-receive-symbolic', 'Rede');
        this._net.bar.hide();
        for (const x of [this._cpu, this._mem, this._net])
            stats.add_child(x.actor);
        this.actor.add_child(stats);

        // storage, right under the stats: the system disk, click for every disk
        this._storage = storageCard(() => this._toggleStorage());
        this.actor.add_child(this._storage.actor);
        island.settings.connectObject('changed::home-storage', () => this._syncStorage(), this);

        // shortcuts
        this._chips = new St.BoxLayout({style_class: 'dil-home-chips'});
        this.actor.add_child(this._chips);

        // the panel's tray icons, mirrored (their menus open from the corner)
        this._tray = new St.BoxLayout({style_class: 'dil-tray'});
        this.actor.add_child(this._tray);
        s.panel?.connectObject('tray-changed', () => this._syncTray(), this);

        s.power?.connectObject('changed', () => this._syncBattery(), this);
        s.system?.connectObject('stats', () => this._syncStats(), this);
        s.media?.connectObject('changed', () => this._syncChips(), this);
        s.ai?.connectObject('changed', () => this._syncChips(), 'usage', () => this._syncChips(), this);
        s.notifications?.connectObject('changed', () => this._syncChips(), this);
    }

    _syncClock() {
        const now = GLib.DateTime.new_now_local();
        this._time.text = now.format('%H:%M');
        const date = now.format('%A, %e de %B').replace(/\s+/g, ' ');
        this._date.text = date.charAt(0).toUpperCase() + date.slice(1);
    }

    _syncBattery() {
        const p = this._island.services.power;
        const present = p?.present;
        this._battery.visible = Boolean(present);
        if (!present)
            return;
        const pct = p.percent;
        const color = p.charging ? '#30d158' : pct <= 20 ? '#ff453a' : '#ffffff';
        this._batRing.setProgress(pct / 100, color);
        this._batPct.text = `${pct}`;
        this._batState.text = p.charging ? (pct >= 100 ? 'Carregada' : 'Carregando') : 'Bateria';
        this._batTime.text = p.timeText;
        this._batTime.visible = Boolean(p.timeText);
    }

    _toggleStorage() {
        const st = this._storage;
        st.details.visible = !st.details.visible;
        st.chevron.gicon = makeIcon(st.details.visible ? 'pan-up-symbolic' : 'pan-down-symbolic').gicon;
        this._syncStorage();
        this._island.relayout();
    }

    async _syncStorage() {
        const on = this._island.settings.get_boolean('home-storage');
        this._storage.actor.visible = on;
        if (!on)
            return; // switched off: no disk reads either
        const disks = await this._island.services.system?.disks().catch(() => []) ?? [];
        const st = this._storage;
        if (!st)
            return;
        const main = disks[0];
        st.value.text = main ? `${Math.round(main.pct * 100)}%` : '—';
        st.bar.set({value: main?.pct ?? 0, color: tint((main?.pct ?? 0) * 100)});
        st.sub.text = main ? `${formatSize(main.free)} livres de ${formatSize(main.size)}` : 'Indisponível';
        st.details.destroy_all_children();
        for (const d of disks)
            st.details.add_child(diskRow(d));
        if (st.details.visible)
            this._island.relayout();
    }

    _syncStats() {
        const st = this._island.services.system.stats;
        this._cpu.value.text = `${st.cpu}%`;
        this._cpu.bar.set({value: st.cpu / 100, color: tint(st.cpu)});
        this._cpu.sub.text = `${GLib.get_num_processors()} núcleos`;
        this._mem.value.text = `${st.mem}%`;
        this._mem.bar.set({value: st.mem / 100, color: tint(st.mem)});
        this._mem.sub.text = `${st.memUsedGb.toFixed(1)} de ${st.memTotalGb.toFixed(0)} GB`;
        this._net.value.text = '';
        this._net.sub.text = `↓ ${formatBytesRate(st.down)}\n↑ ${formatBytesRate(st.up)}`;
        this._net.sub.clutter_text.ellipsize = 0;
    }

    _syncChips() {
        if (!this._shown)
            return;
        this._chips.destroy_all_children();
        const s = this._island.services;
        const go = tab => () => this._island.expand(tab);

        const p = s.media?.active;
        if (p?.title) {
            const content = new St.BoxLayout({style_class: 'dil-pill-content'});
            const cover = new Cover({size: 18, radius: 4});
            cover.setPath(p.coverPath);
            content.add_child(cover);
            content.add_child(label(p.title, 'dil-pill-label dil-chip-media'));
            const b = new St.Button({style_class: 'dil-pill', child: content});
            b.connect('clicked', go('media'));
            this._chips.add_child(b);
        }
        const ai = s.ai;
        if (ai) {
            const busy = ai.busyCount, waiting = ai.waitingCount;
            const claude = ai.usage?.tools?.find(t => t.id === 'claude');
            const parts = [];
            if (waiting)
                parts.push(`${waiting} aguardando`);
            else if (busy)
                parts.push(`${busy} trabalhando`);
            const five = ai.usage?.limits?.claude?.windows?.find(w => w.id === 'five_hour');
            const week = ai.usage?.limits?.claude?.windows?.find(w => w.id === 'seven_day');
            if (five?.percent !== null && five?.percent !== undefined)
                parts.push(`5 h ${Math.round(five.percent)}%`);
            if (week?.percent !== null && week?.percent !== undefined)
                parts.push(`semana ${Math.round(week.percent)}%`);
            if (claude && !parts.length)
                parts.push(`${formatTokens(claude.today.total)} hoje`);
            if (parts.length) {
                const content = new St.BoxLayout({style_class: 'dil-pill-content'});
                content.add_child(new Sparkle({size: 14, color: TOOLS.claude.color, animate: busy > 0}));
                content.add_child(label(parts.join(' · '), 'dil-pill-label', {ellipsize: false}));
                const b = new St.Button({style_class: 'dil-pill', child: content});
                b.connect('clicked', go('ai'));
                this._chips.add_child(b);
            }
        }
        if (s.recording && this._island.hasActivity('recording')) {
            this._chips.add_child(pill('Parar gravação', {
                icon: 'media-record-symbolic',
                styleClass: 'dil-pill-danger',
                onClick: () => {
                    this._island.collapse();
                    Main.screenshotUI.stopScreencast();
                },
            }));
        }
        const unread = s.notifications?.items.length ?? 0;
        if (unread)
            this._chips.add_child(pill(`${unread}`, {icon: 'preferences-system-notifications-symbolic', onClick: go('notifications')}));
        this._chips.visible = this._chips.get_n_children() > 0;
        this._island.relayout();
    }

    _syncTray() {
        if (!this._shown)
            return;
        this._tray.destroy_all_children();
        const panel = this._island.services.panel;
        const items = panel?.trayItems ?? [];
        this._tray.visible = items.length > 0;
        if (!items.length)
            return;
        this._tray.add_child(label('Bandeja', 'dil-tray-title', {ellipsize: false}));
        for (const item of items) {
            // clone the icon itself, not the whole panel button with its padding
            const src = item.indicator.get_first_child() ?? item.indicator;
            const [, natW] = src.get_preferred_width(-1);
            const [, natH] = src.get_preferred_height(natW);
            const h = 18;
            const w = Math.max(16, Math.min(64, Math.round(natH ? natW * h / natH : h)));
            const clone = new Clutter.Clone({source: src, width: w, height: h});
            const b = new St.Button({
                style_class: 'dil-tray-button',
                child: clone,
                can_focus: true,
                accessible_name: item.role,
            });
            b.connect('clicked', () => panel.activateTray(item));
            this._tray.add_child(b);
        }
        this._island.relayout();
    }

    onShow() {
        // onShow can come twice in a row (tab switch + view switch): only refresh
        const again = this._shown;
        this._shown = true;
        this._syncTray();
        this._syncClock();
        this._syncBattery();
        this._syncChips();
        this._syncStats();
        this._syncStorage();
        if (again)
            return;
        this._island.services.system?.acquireStats();
        this._clockId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 5, () => {
            this._syncClock();
            return GLib.SOURCE_CONTINUE;
        });
    }

    onHide() {
        if (!this._shown)
            return;
        this._shown = false;
        this._island.services.system?.releaseStats();
        if (this._clockId)
            GLib.source_remove(this._clockId);
        this._clockId = 0;
    }

    destroy() {
        this._storage = null; // a disk read still in flight must not touch destroyed actors
        if (this._shown)
            this.onHide();
        const s = this._island.services;
        for (const svc of [s.power, s.system, s.media, s.ai, s.notifications, s.panel])
            svc?.disconnectObject(this);
        this._island.settings.disconnectObject(this);
        this.actor.destroy();
    }
}
