// SPDX-License-Identifier: GPL-3.0-or-later
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {streamApp, streamTitle} from '../lib/audiostreams.js';
import {_} from '../lib/i18n.js';
import {formatClock, label, makeIcon} from '../lib/utils.js';
import {Cover, Equalizer, iconButton, setButtonIcon} from '../lib/widgets.js';
import {skipMode} from '../lib/web.js';
import {emptyState, setSliderValue, slider} from './common.js';

export class MediaTab {
    constructor(island) {
        this._island = island;
        this._media = island.services.media;
        this._audio = island.services.audio;
        this.actor = new St.BoxLayout({vertical: true, style_class: 'dil-page dil-media'});

        this._empty = emptyState('audio-x-generic-symbolic', _('Nada tocando'), _('Abra o Spotify, um player ou um vídeo no navegador.'));
        this.actor.add_child(this._empty);

        this._body = new St.BoxLayout({vertical: true});
        this.actor.add_child(this._body);

        // header: cover + metadata
        const head = new St.BoxLayout({style_class: 'dil-media-head'});
        this._cover = new Cover({size: 84, radius: 14});
        head.add_child(this._cover);
        const meta = new St.BoxLayout({vertical: true, x_expand: true, y_align: Clutter.ActorAlign.CENTER, style_class: 'dil-media-meta'});
        this._title = label('', 'dil-media-title');
        this._artist = label('', 'dil-media-artist');
        const source = new St.BoxLayout({style_class: 'dil-media-source'});
        this._appIcon = new St.Icon({icon_size: 14});
        this._source = label('', 'dil-media-source-label', {xExpand: true});
        source.add_child(this._appIcon);
        source.add_child(this._source);
        meta.add_child(this._title);
        meta.add_child(this._artist);
        meta.add_child(source);
        head.add_child(meta);
        this._eq = new Equalizer({width: 22, height: 18});
        head.add_child(this._eq);
        this._body.add_child(head);

        // progress
        this._seek = slider(island, 0, v => this._onSeekValue(v));
        this._seek.add_style_class_name('dil-seek');
        this._seek.can_focus = true;
        this._seeking = false;
        this._seekTimer = 0;
        this._seek.connect('drag-begin', () => {
            this._seeking = true;
            this._elapsed.add_style_class_name('dil-media-time-scrub');
            this._showTimes(this._seek.value * (this._media.active?.length ?? 0));
        });
        this._seek.connect('drag-end', () => {
            this._seeking = false;
            this._elapsed.remove_style_class_name('dil-media-time-scrub');
            const p = this._media.active;
            if (p?.canSeek)
                p.seekTo(this._seek.value * p.length);
        });
        this._body.add_child(this._seek);
        const times = new St.BoxLayout({style_class: 'dil-media-times'});
        this._elapsed = label('0:00', 'dil-media-time', {xExpand: true, ellipsize: false});
        this._remaining = label('', 'dil-media-time', {ellipsize: false});
        times.add_child(this._elapsed);
        times.add_child(this._remaining);
        this._body.add_child(times);

        // transport
        const controls = new St.BoxLayout({style_class: 'dil-media-controls', x_align: Clutter.ActorAlign.CENTER});
        this._shuffle = iconButton('media-playlist-shuffle-symbolic', {size: 16, onClick: () => this._media.active?.toggleShuffle(), accessibleName: _('Aleatório')});
        this._prev = iconButton('media-skip-backward-symbolic', {size: 22, styleClass: 'dil-icon-button dil-transport', onClick: () => this._skip(-1), accessibleName: _('Anterior')});
        this._play = iconButton('media-playback-start-symbolic', {size: 26, styleClass: 'dil-icon-button dil-transport dil-play', onClick: () => this._media.active?.playPause(), accessibleName: _('Tocar/Pausar')});
        this._next = iconButton('media-skip-forward-symbolic', {size: 22, styleClass: 'dil-icon-button dil-transport', onClick: () => this._skip(1), accessibleName: _('Próxima')});
        this._loop = iconButton('media-playlist-repeat-symbolic', {size: 16, onClick: () => this._media.active?.cycleLoop(), accessibleName: _('Repetir')});
        for (const b of [this._shuffle, this._prev, this._play, this._next, this._loop])
            controls.add_child(b);
        this._body.add_child(controls);

        // volume + open app
        const vol = new St.BoxLayout({style_class: 'dil-media-volume'});
        this._volIcon = iconButton('audio-volume-high-symbolic', {size: 15, onClick: () => this._audio?.toggleMute(), accessibleName: _('Mudo')});
        this._vol = slider(island, this._audio?.volume ?? 0, v => this._audio?.setVolume(v));
        vol.add_child(this._volIcon);
        vol.add_child(this._vol);
        vol.add_child(iconButton('view-reveal-symbolic', {size: 15, onClick: () => {
            this._island.collapse();
            this._media.active?.raise();
        }, accessibleName: _('Abrir player')}));
        this._body.add_child(vol);

        // player switcher
        this._players = new St.BoxLayout({style_class: 'dil-media-players', x_align: Clutter.ActorAlign.CENTER});
        this._body.add_child(this._players);

        // apps making sound without an MPRIS player: a game, a call, a web page
        this._others = new St.BoxLayout({vertical: true, style_class: 'dil-media-others'});
        this.actor.add_child(this._others);

        this._media.connectObject('changed', () => this._sync(), this);
        this._audio?.connectObject('changed', () => this._syncVolume(), this);
    }

    _sync() {
        if (!this._shown)
            return;
        const p = this._media.active;
        const has = Boolean(p);
        const others = this._syncOthers();
        const relayout = this._empty.visible === (has || others) || others !== this._hadOthers;
        this._hadOthers = others;
        this._empty.visible = !has && !others;
        this._body.visible = has;
        if (has) {
            const accent = p.accent ?? '#30d158';
            this._cover.setPath(p.coverPath ?? p.siteIcon);
            this._title.text = p.title || p.identity;
            this._artist.text = p.artist || p.album || '';
            this._artist.visible = Boolean(this._artist.text);
            const app = p.app;
            this._appIcon.gicon = p.siteIcon
                ? new Gio.FileIcon({file: Gio.File.new_for_path(p.siteIcon)})
                : app?.get_icon() ?? makeIcon('audio-x-generic-symbolic').gicon;
            const site = p.site;
            this._source.text = /youtube\.com|youtu\.be/.test(p.url) ? 'YouTube' : site?.host ?? app?.get_name() ?? p.identity;
            this._eq.setColor(accent);
            this._eq.setPlaying(p.status === 'Playing');
            setButtonIcon(this._play, p.status === 'Playing' ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic');
            this._play.set_style(`background-color: ${accent};`);
            // web videos rarely know next/previous: then the buttons jump ±10 s
            const mode = this._mode(p);
            const seek = mode === 'seek';
            setButtonIcon(this._prev, seek ? 'media-seek-backward-symbolic' : 'media-skip-backward-symbolic');
            setButtonIcon(this._next, seek ? 'media-seek-forward-symbolic' : 'media-skip-forward-symbolic');
            this._prev.accessible_name = seek ? _('Voltar 10 segundos') : _('Anterior');
            this._next.accessible_name = seek ? _('Avançar 10 segundos') : _('Próxima');
            this._prev.reactive = mode !== 'none';
            this._next.reactive = seek || p.canNext;
            this._prev.opacity = this._prev.reactive ? 255 : 90;
            this._next.opacity = this._next.reactive ? 255 : 90;
            this._shuffle.visible = p.shuffle !== undefined && p.shuffle !== null;
            this._shuffle.set_style(p.shuffle ? `color: ${accent};` : '');
            this._loop.visible = Boolean(p.loop);
            setButtonIcon(this._loop, p.loop === 'Track' ? 'media-playlist-repeat-song-symbolic' : 'media-playlist-repeat-symbolic');
            this._loop.set_style(p.loop && p.loop !== 'None' ? `color: ${accent};` : '');
            this._seek.set_style(`-barlevel-active-background-color: ${accent};`);
            this._seek.reactive = p.canSeek;
            this._tick();
            this._syncPlayers();
        }
        this._syncVolume();
        if (relayout)
            this._island.relayout();
    }

    /** dir: -1 back, +1 forward; tracks when the player knows them, else ±10 s. */
    /** Track skip, ±10 s seek (can be switched off) or nothing. */
    _mode(p) {
        return skipMode(p, {seek: this._island.settings.get_boolean('web-video-seek')});
    }

    _skip(dir) {
        const p = this._media.active;
        if (!p)
            return;
        const mode = this._mode(p);
        if (mode === 'seek')
            p.seekBy(10 * dir);
        else if (mode === 'track' && dir > 0)
            p.next();
        else if (mode === 'track')
            p.previous();
    }

    _syncPlayers() {
        this._players.destroy_all_children();
        const players = this._media.players;
        this._players.visible = players.length > 1;
        if (players.length < 2)
            return;
        for (const pl of players) {
            const icon = pl.app?.get_icon() ?? makeIcon('audio-x-generic-symbolic').gicon;
            const b = new St.Button({
                style_class: `dil-player-chip${pl === this._media.active ? ' active' : ''}`,
                child: new St.Icon({gicon: icon, icon_size: 16}),
                accessible_name: pl.identity,
            });
            b.connect('clicked', () => this._media.pin(pl));
            this._players.add_child(b);
        }
    }

    /** Rows for the other sounds; true when there is any. */
    _syncOthers() {
        const sounds = this._media.otherSounds;
        const key = sounds.map(s => `${s.index}:${s.app}:${s.title}`).join('|');
        if (key === this._othersKey)
            return sounds.length > 0;
        this._othersKey = key;
        this._others.destroy_all_children();
        this._others.visible = sounds.length > 0;
        if (!sounds.length)
            return false;
        this._others.add_child(label(_('Também tocando'), 'dil-media-others-title'));
        for (const s of sounds) {
            const row = new St.BoxLayout({style_class: 'dil-media-other-row'});
            row.add_child(new St.Icon({gicon: this._media.streamIcon(s), icon_size: 22}));
            const text = new St.BoxLayout({vertical: true, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
            const title = streamTitle(s);
            text.add_child(label(title || streamApp(s), 'dil-media-other-title'));
            if (title)
                text.add_child(label(streamApp(s), 'dil-media-other-app'));
            row.add_child(text);
            row.add_child(new Equalizer({width: 16, height: 12, playing: true}));
            const b = new St.Button({child: row, style_class: 'dil-media-other', x_expand: true,
                accessible_name: title ? `${title}, ${streamApp(s)}` : streamApp(s)});
            b.connect('clicked', () => {
                this._island.collapse();
                this._media.focusStream(s);
            });
            this._others.add_child(b);
        }
        return true;
    }

    _syncVolume() {
        if (!this._audio)
            return;
        setSliderValue(this._vol, this._audio.volume);
        setButtonIcon(this._volIcon, this._audio.icon);
    }

    _tick() {
        const p = this._media.active;
        if (!p || this._seeking || this._seekTimer)
            return; // the user is choosing a position: don't pull the bar back
        const pos = p.position;
        const len = p.length;
        this._showTimes(pos);
        setSliderValue(this._seek, len > 0 ? pos / len : 0);
    }

    _showTimes(pos) {
        const len = this._media.active?.length ?? 0;
        this._elapsed.text = formatClock(pos);
        this._remaining.text = len > 0 ? `-${formatClock(Math.max(0, len - pos))}` : '';
    }

    /**
     * The bar moved: while dragging, the clock shows where the song will be;
     * from the mouse wheel it seeks once the wheel stops.
     */
    _onSeekValue(v) {
        const p = this._media.active;
        if (!p?.canSeek)
            return;
        this._showTimes(v * p.length);
        if (this._seeking)
            return; // drag-end seeks
        if (this._seekTimer)
            GLib.source_remove(this._seekTimer);
        this._seekTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            this._seekTimer = 0;
            this._media.active?.seekTo(this._seek.value * this._media.active.length);
            return GLib.SOURCE_REMOVE;
        });
    }

    /** With the bar focused, ← → jump 5 s instead of switching tabs. */
    handleKey(event) {
        if (global.stage.key_focus !== this._seek)
            return false;
        const sym = event.get_key_symbol();
        const step = sym === Clutter.KEY_Right ? 5 : sym === Clutter.KEY_Left ? -5 : 0;
        const p = this._media.active;
        if (!step || !p?.canSeek)
            return false;
        p.seekBy(step);
        this._tick();
        return true;
    }

    onShow() {
        this._shown = true;
        this._media.active?.refreshPosition();
        this._sync();
        if (this._tickId)
            GLib.source_remove(this._tickId); // onShow can come twice in a row
        this._tickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
            this._tick();
            return GLib.SOURCE_CONTINUE;
        });
    }

    onHide() {
        this._shown = false;
        if (this._tickId)
            GLib.source_remove(this._tickId);
        this._tickId = 0;
    }

    destroy() {
        if (this._seekTimer)
            GLib.source_remove(this._seekTimer);
        this._seekTimer = 0;
        this.onHide();
        this._media.disconnectObject(this);
        this._audio?.disconnectObject(this);
        this.actor.destroy();
    }
}
