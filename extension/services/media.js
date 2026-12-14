// SPDX-License-Identifier: GPL-3.0-or-later
// A full MPRIS client. The shell's own MprisPlayer lacks position, seeking,
// shuffle and repeat, which a real now-playing card needs. Sound from apps
// without MPRIS comes from the SoundWatcher; with several things playing at
// once the pill shows one at a time, like the agents.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import {pickAgent, ROTATE_SEC} from '../lib/agentrotation.js';
import {coveredByPlayer, streamLabel} from '../lib/audiostreams.js';
import {dominantColor, focusProcessWindow, resolveCover, resolveFavicon} from '../lib/utils.js';
import {siteOf} from '../lib/web.js';
import {Cover, Equalizer} from '../lib/widgets.js';
import {SoundWatcher} from './soundwatch.js';

const MPRIS_PREFIX = 'org.mpris.MediaPlayer2.';
const INTRO_MS = 3000; // how long a new song's name shows before its cover
const PRIORITY = 40;
// while its name shows, a new song beats a busy agent (45) and the timer (60),
// not a question waiting for you (70) or a recording (100)
const INTRO_PRIORITY = 65;
const NAME_MAX = 18; // the resting pill keeps the start of the song's name
const DEFAULT_ACCENT = '#30d158';

/** Song name for the resting pill: cover + name + equalizer. */
function shortName(player) {
    const t = (player?.title ?? '').trim();
    return t.length > NAME_MAX ? `${t.slice(0, NAME_MAX - 1).trimEnd()}…` : t;
}
const MPRIS_PATH = '/org/mpris/MediaPlayer2';

const MprisIface = `<node><interface name="org.mpris.MediaPlayer2">
  <method name="Raise"/>
  <property name="CanRaise" type="b" access="read"/>
  <property name="Identity" type="s" access="read"/>
  <property name="DesktopEntry" type="s" access="read"/>
</interface></node>`;

const PlayerIface = `<node><interface name="org.mpris.MediaPlayer2.Player">
  <method name="PlayPause"/>
  <method name="Next"/>
  <method name="Previous"/>
  <method name="Seek"><arg direction="in" type="x" name="Offset"/></method>
  <method name="SetPosition"><arg direction="in" type="o" name="TrackId"/><arg direction="in" type="x" name="Position"/></method>
  <signal name="Seeked"><arg type="x" name="Position"/></signal>
  <property name="PlaybackStatus" type="s" access="read"/>
  <property name="LoopStatus" type="s" access="readwrite"/>
  <property name="Shuffle" type="b" access="readwrite"/>
  <property name="Metadata" type="a{sv}" access="read"/>
  <property name="Position" type="x" access="read"/>
  <property name="CanGoNext" type="b" access="read"/>
  <property name="CanGoPrevious" type="b" access="read"/>
  <property name="CanPlay" type="b" access="read"/>
  <property name="CanPause" type="b" access="read"/>
  <property name="CanSeek" type="b" access="read"/>
</interface></node>`;

const MprisProxy = Gio.DBusProxy.makeProxyWrapper(MprisIface);
const PlayerProxy = Gio.DBusProxy.makeProxyWrapper(PlayerIface);

function unpack(v) {
    if (v instanceof GLib.Variant)
        return v.deepUnpack();
    return v;
}

export class Player extends EventEmitter {
    constructor(busName, {siteIcons = () => true} = {}) {
        super();
        this.busName = busName;
        this._opts = {siteIcons};
        this._cancellable = new Gio.Cancellable();
        this._mpris = null;
        this._player = null;
        this.ready = false;
        this.coverPath = null;
        this.siteIcon = null; // favicon of the web page playing, when known
        this._siteHost = null;
        this.accent = null;
        this._artUrl = null;
        this._position = 0;
        this._positionAt = 0;
        this.lastActive = 0;
        this.pid = 0; // to tell its sound apart from other apps' (SoundWatcher)
        this._init().catch(e => {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                console.debug(`[ilha] MPRIS ${busName}: ${e.message}`);
        });
    }

    async _init() {
        this._mpris = await MprisProxy.newAsync(Gio.DBus.session, this.busName, MPRIS_PATH, this._cancellable);
        this._player = await PlayerProxy.newAsync(Gio.DBus.session, this.busName, MPRIS_PATH, this._cancellable);
        this._player.connectObject('g-properties-changed', (p, changed) => {
            const keys = Object.keys(changed.deepUnpack());
            if (keys.includes('PlaybackStatus')) {
                this._syncPositionClock();
                if (this.status === 'Playing')
                    this.lastActive = Date.now();
            }
            if (keys.includes('Metadata'))
                this._onMetadata();
            this.emit('changed');
        }, this);
        this._seekedId = this._player.connectSignal('Seeked', (p, sender, [pos]) => {
            this._position = pos;
            this._positionAt = GLib.get_monotonic_time();
            this.emit('seeked');
        });
        this._readPid();
        this.ready = true;
        if (this.status === 'Playing')
            this.lastActive = Date.now();
        this._onMetadata();
        await this.refreshPosition();
        this.emit('changed');
    }

    async _readPid() {
        try {
            const reply = await Gio.DBus.session.call('org.freedesktop.DBus', '/org/freedesktop/DBus',
                'org.freedesktop.DBus', 'GetConnectionUnixProcessID', new GLib.Variant('(s)', [this.busName]),
                null, Gio.DBusCallFlags.NONE, 1000, this._cancellable);
            [this.pid] = reply.deepUnpack();
        } catch {
            // the name went away: nothing to match
        }
    }

    _meta(key) {
        return unpack(this._player?.Metadata?.[key]);
    }

    get identity() {
        return this._mpris?.Identity ?? this.busName.slice(MPRIS_PREFIX.length);
    }

    get desktopEntry() {
        return this._mpris?.DesktopEntry ?? '';
    }

    get app() {
        const entry = this._mpris?.DesktopEntry;
        const sys = Shell.AppSystem.get_default();
        let app = entry ? sys.lookup_app(`${entry}.desktop`) : null;
        if (!app) {
            const id = Shell.AppSystem.search(this.identity)?.[0]?.[0];
            app = id ? sys.lookup_app(id) : null;
        }
        return app;
    }

    get status() {
        return this._player?.PlaybackStatus ?? 'Stopped';
    }

    get title() {
        return this._meta('xesam:title') ?? '';
    }

    get artist() {
        const a = this._meta('xesam:artist');
        return Array.isArray(a) ? a.join(', ') : a ?? '';
    }

    get album() {
        return this._meta('xesam:album') ?? '';
    }

    get trackId() {
        return this._meta('mpris:trackid') ?? '/org/mpris/MediaPlayer2/TrackList/NoTrack';
    }

    get url() {
        return this._meta('xesam:url') ?? '';
    }

    /** The web site playing (browsers that publish the page URL), else null. */
    get site() {
        return siteOf(this.url);
    }

    _syncSiteIcon() {
        // switched off: no favicon download at all
        const site = this._opts.siteIcons() ? this.site : null;
        if ((site?.host ?? null) === this._siteHost)
            return;
        this._siteHost = site?.host ?? null;
        this.siteIcon = null;
        if (!site)
            return;
        resolveFavicon(site, this._cancellable).then(path => {
            if (path && this._siteHost === site.host) {
                this.siteIcon = path;
                this.emit('changed');
                this.emit('cover-changed');
            }
        }).catch(() => {});
    }

    /** Track length in seconds (0 if unknown). */
    get length() {
        return Number(this._meta('mpris:length') ?? 0) / 1e6;
    }

    get canSeek() {
        return Boolean(this._player?.CanSeek) && this.length > 0;
    }

    get canNext() {
        return Boolean(this._player?.CanGoNext);
    }

    get canPrevious() {
        return Boolean(this._player?.CanGoPrevious);
    }

    get shuffle() {
        return this._player?.Shuffle;
    }

    get loop() {
        return this._player?.LoopStatus;
    }

    get hasContent() {
        return this.ready && (Boolean(this.title) || this.status === 'Playing');
    }

    /** Current position in seconds, extrapolated between D-Bus reads. */
    get position() {
        let pos = this._position;
        if (this.status === 'Playing' && this._positionAt)
            pos += GLib.get_monotonic_time() - this._positionAt;
        const len = this.length;
        const s = pos / 1e6;
        return len > 0 ? Math.min(Math.max(0, s), len) : Math.max(0, s);
    }

    _syncPositionClock() {
        this._position = this.position * 1e6;
        this._positionAt = GLib.get_monotonic_time();
        this.refreshPosition();
    }

    async refreshPosition() {
        if (!this._player)
            return;
        try {
            const reply = await Gio.DBus.session.call(this.busName, MPRIS_PATH, 'org.freedesktop.DBus.Properties', 'Get',
                new GLib.Variant('(ss)', ['org.mpris.MediaPlayer2.Player', 'Position']), null,
                Gio.DBusCallFlags.NONE, 1000, this._cancellable);
            const [v] = reply.deepUnpack();
            this._position = Number(unpack(v));
            this._positionAt = GLib.get_monotonic_time();
        } catch {
            // players without Position are fine
        }
    }

    _onMetadata() {
        this._syncSiteIcon();
        // a new song is a new id/title/artist: two songs of one album share the cover
        const key = `${this.trackId}|${this.title}|${this.artist}`;
        const newTrack = key !== this._trackKey && Boolean(this.title);
        if (this.title)
            this._trackKey = key;
        const art = this._meta('mpris:artUrl') ?? null;
        if (art === this._artUrl) {
            if (newTrack)
                this.emit('track-changed');
            return;
        }
        this._artUrl = art;
        this.coverPath = null;
        this.accent = null;
        if (newTrack)
            this.emit('track-changed');
        if (!art)
            return;
        resolveCover(art, this._cancellable).then(path => {
            if (this._artUrl !== art)
                return;
            this.coverPath = path;
            this.accent = dominantColor(path);
            this.emit('changed');
            this.emit('cover-changed');
        }).catch(() => {});
    }

    playPause() {
        this._player?.PlayPauseAsync().catch(() => {});
    }

    next() {
        this._player?.NextAsync().catch(() => {});
    }

    previous() {
        // like every phone: first press restarts the song
        if (this.position > 4 && this.canSeek)
            this.seekTo(0);
        else
            this._player?.PreviousAsync().catch(() => {});
    }

    /**
     * Jump forwards/backwards by `seconds` (web videos' ±10 s). A relative
     * Seek: SetPosition needs the track id, which some browsers never send.
     */
    seekBy(seconds) {
        if (!this._player)
            return;
        const len = this.length;
        const pos = this.position;
        const target = Math.max(0, len > 0 ? Math.min(pos + seconds, Math.max(0, len - 1)) : pos + seconds);
        this._player.SeekAsync(Math.round((target - pos) * 1e6)).catch(() => {});
        this._position = Math.round(target * 1e6);
        this._positionAt = GLib.get_monotonic_time();
    }

    seekTo(seconds) {
        if (!this._player)
            return;
        const us = Math.round(Math.max(0, seconds) * 1e6);
        const delta = us - Math.round(this.position * 1e6); // before _position moves
        const seek = () => this._player?.SeekAsync(delta).catch(() => {});
        // without a track id SetPosition is silently ignored (MPRIS spec)
        if (this.trackId.endsWith('/NoTrack'))
            seek();
        else
            this._player.SetPositionAsync(this.trackId, us).catch(seek);
        this._position = us;
        this._positionAt = GLib.get_monotonic_time();
    }

    toggleShuffle() {
        if (this._player && this.shuffle !== undefined && this.shuffle !== null)
            this._setProp('Shuffle', new GLib.Variant('b', !this.shuffle));
    }

    cycleLoop() {
        const order = ['None', 'Playlist', 'Track'];
        if (!this.loop)
            return;
        const next = order[(order.indexOf(this.loop) + 1) % order.length];
        this._setProp('LoopStatus', new GLib.Variant('s', next));
    }

    _setProp(name, variant) {
        Gio.DBus.session.call(this.busName, MPRIS_PATH, 'org.freedesktop.DBus.Properties', 'Set',
            new GLib.Variant('(ssv)', ['org.mpris.MediaPlayer2.Player', name, variant]), null,
            Gio.DBusCallFlags.NONE, 1000, null, null);
    }

    raise() {
        const app = this.app;
        if (app)
            app.activate();
        else
            this._mpris?.RaiseAsync().catch(() => {});
    }

    destroy() {
        this._cancellable.cancel();
        if (this._seekedId)
            this._player?.disconnectSignal(this._seekedId);
        this._player?.disconnectObject(this);
        this._player = null;
        this._mpris = null;
        this.ready = false;
    }
}

export class MediaService extends EventEmitter {
    constructor(island, settings) {
        super();
        this._island = island;
        this._settings = settings;
        this._players = new Map();
        this.active = null;
        this._pinned = null;
        this._eqWidgets = new Set();
        this._covers = new Set();

        this._nameSub = Gio.DBus.session.signal_subscribe('org.freedesktop.DBus', 'org.freedesktop.DBus',
            'NameOwnerChanged', '/org/freedesktop/DBus', MPRIS_PREFIX.slice(0, -1),
            Gio.DBusSignalFlags.MATCH_ARG0_NAMESPACE, (c, s, p, i, sig, params) => {
                const [name, oldOwner, newOwner] = params.deepUnpack();
                if (!name.startsWith(MPRIS_PREFIX))
                    return;
                if (oldOwner)
                    this._remove(name);
                if (newOwner)
                    this._add(name);
            });
        Gio.DBus.session.call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'ListNames',
            null, null, Gio.DBusCallFlags.NONE, -1, null, (conn, res) => {
                try {
                    const [names] = conn.call_finish(res).deepUnpack();
                    names.filter(n => n.startsWith(MPRIS_PREFIX)).forEach(n => this._add(n));
                } catch {}
            });
        this._sounds = new SoundWatcher(settings);
        this._sounds.connect('changed', () => this._sync());
        settings.connectObject('changed::enable-media', () => this._sync(), this);
        settings.connectObject('changed::media-rotate', () => this._sync(), this);
        settings.connectObject('changed::web-site-icon', () => {
            for (const p of this._players.values()) {
                p._siteHost = undefined;
                p._syncSiteIcon();
                p.emit('changed');
            }
        }, this);
    }

    get players() {
        return [...this._players.values()].filter(p => p.hasContent);
    }

    /** Apps making sound that no MPRIS player shows (a game, a web page…). */
    get otherSounds() {
        const audible = this._sounds?.audible ?? [];
        if (!audible.length)
            return [];
        const players = this.players.map(p => ({
            busName: p.busName, identity: p.identity, desktopEntry: p.desktopEntry,
            pid: p.pid, title: p.title, playing: p.status === 'Playing',
        }));
        return audible.filter(s => !coveredByPlayer(s, audible, players));
    }

    /** Everything playing now, in a stable order: players, then other sounds. */
    get sources() {
        const playing = this.players.filter(p => p.status === 'Playing');
        return [
            ...playing.map(p => ({key: p.busName, player: p})),
            ...this.otherSounds.map(s => ({key: `stream:${s.index}`, stream: s})),
        ];
    }

    /** The app behind a stream, when the shell knows it. */
    appOfStream(s) {
        const sys = Shell.AppSystem.get_default();
        let app = s.pid ? Shell.WindowTracker.get_default().get_app_from_pid(s.pid) : null;
        if (!app && s.appId)
            app = sys.lookup_app(`${s.appId}.desktop`);
        const name = s.binary || s.app;
        if (!app && name) {
            const id = Shell.AppSystem.search(name)?.[0]?.[0];
            app = id ? sys.lookup_app(id) : null;
        }
        return app;
    }

    /** Icon for a stream: its app's, else the one the stream names, else a note. */
    streamIcon(s) {
        const app = this.appOfStream(s);
        if (app)
            return app.get_icon();
        return new Gio.ThemedIcon({names: [s.iconName, 'audio-x-generic-symbolic'].filter(Boolean)});
    }

    /** Bring up the window that makes this sound. */
    focusStream(s) {
        if (s.pid && focusProcessWindow(s.pid))
            return;
        this.appOfStream(s)?.activate();
    }

    _add(name) {
        if (this._players.has(name))
            return;
        const player = new Player(name, {siteIcons: () => this._settings.get_boolean('web-site-icon')});
        player.connect('changed', () => this._sync());
        player.connect('cover-changed', () => this._refreshCovers());
        player.connect('track-changed', () => this._onTrackChanged(player));
        this._players.set(name, player);
    }

    _remove(name) {
        const p = this._players.get(name);
        if (!p)
            return;
        p.destroy();
        this._players.delete(name);
        if (this._pinned === p)
            this._pinned = null;
        this._sync();
    }

    /** Let the user pick which player the island follows. */
    pin(player) {
        this._pinned = player;
        this._sync();
    }

    _choose() {
        const players = this.players;
        if (this._pinned && players.includes(this._pinned))
            return this._pinned;
        const playing = players.filter(p => p.status === 'Playing').sort((a, b) => b.lastActive - a.lastActive);
        if (playing.length)
            return playing[0];
        if (this.active && players.includes(this.active))
            return this.active;
        return players.sort((a, b) => b.lastActive - a.lastActive)[0] ?? null;
    }

    _sync({advance = false} = {}) {
        const prev = this.active;
        this.active = this._choose();
        const p = this.active;
        const enabled = this._settings.get_boolean('enable-media');
        const sources = enabled ? this.sources : [];
        // several things playing: one at a time on the pill, full name, like the agents
        const rotate = sources.length > 1 && this._settings.get_boolean('media-rotate');
        let lead = null;
        if (rotate)
            lead = sources[pickAgent(sources, this._shownKey, advance)];
        else if (p?.status !== 'Playing')
            lead = sources.find(s => s.stream) ?? null; // an app without MPRIS beats a paused player
        if (lead && lead.key !== this._shownKey)
            this._shownSince = Date.now();
        this._shownKey = lead?.key ?? null;
        this._syncRotation(enabled && rotate);
        // A paused player keeps its live activity for a short while, like iOS.
        const recentlyActive = p && (p.status === 'Playing' || Date.now() - p.lastActive < 30_000);
        if (lead) {
            this._pillPlayer = lead.player ?? null;
            this._showSource(lead);
        } else if (enabled && p && recentlyActive) {
            this._pillPlayer = p;
            this._showActivity(p, prev !== p || this._specKind !== 'player');
            this._schedulePausedExpiry();
        } else {
            this._pillPlayer = null;
            this._specKind = null;
            this._island.removeActivity('media');
        }
        for (const eq of this._eqWidgets)
            eq.setPlaying(Boolean(lead) || p?.status === 'Playing');
        this.emit('changed');
    }

    /** The rotation timer runs only while two or more sounds share the pill. */
    _syncRotation(on) {
        if (on && !this._rotateId) {
            // each one stays at least ROTATE_SEC, and long enough for its
            // scrolling name to go by once
            this._rotateId = GLib.timeout_add(GLib.PRIORITY_LOW, 1000, () => {
                const dwell = Math.max(ROTATE_SEC * 1000, this._island.liveTextLapMs + 600);
                if (Date.now() - this._shownSince >= dwell)
                    this._sync({advance: true});
                return GLib.SOURCE_CONTINUE;
            });
        } else if (!on && this._rotateId) {
            GLib.source_remove(this._rotateId);
            this._rotateId = 0;
        }
    }

    /** One of several sounds, or an app without MPRIS: icon + full name. */
    _showSource(src) {
        const player = src.player;
        const text = player
            ? (player.artist ? `${player.title} · ${player.artist}` : player.title || player.identity)
            : streamLabel(src.stream);
        const accent = player?.accent ?? DEFAULT_ACCENT;
        const sig = `${src.key}|${text}|${player?.coverPath ?? player?.siteIcon ?? ''}|${accent}`;
        if (this._specKind === 'source' && sig === this._sourceSig && this._island.hasActivity('media'))
            return;
        this._sourceSig = sig;
        this._specKind = 'source';
        if (this._introId)
            GLib.source_remove(this._introId);
        this._introId = 0;
        this._spec = {
            center: text,
            marquee: true, // the whole name scrolls by, then the next sound
            priority: PRIORITY,
            glow: true,
            accent,
            tab: 'media',
            hoverTab: 'media',
            left: () => {
                if (!player) {
                    return new St.Icon({
                        gicon: this.streamIcon(src.stream),
                        icon_size: 18,
                        style_class: 'dil-media-intro-icon',
                        y_align: Clutter.ActorAlign.CENTER,
                    });
                }
                const cover = new Cover({size: 22, radius: 6});
                cover.setPath(player.coverPath ?? player.siteIcon, player.app?.get_icon() ? null : 'audio-x-generic-symbolic');
                this._covers.add(cover);
                cover.connect('destroy', () => this._covers.delete(cover));
                return cover;
            },
            right: () => {
                const eq = new Equalizer({color: accent, playing: true});
                this._eqWidgets.add(eq);
                eq.connect('destroy', () => this._eqWidgets.delete(eq));
                return eq;
            },
        };
        this._island.setActivity('media', this._spec);
    }

    _schedulePausedExpiry() {
        if (this._expiryId)
            GLib.source_remove(this._expiryId);
        this._expiryId = 0;
        if (this.active?.status === 'Playing')
            return;
        this._expiryId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 31, () => {
            this._expiryId = 0;
            this._sync();
            return GLib.SOURCE_REMOVE;
        });
    }

    _showActivity(p, fresh) {
        if (!fresh && this._island.hasActivity('media') && this._spec) {
            this._spec.accent = p.accent ?? DEFAULT_ACCENT;
            this._island.setGlowColor(this._island._topActivity() === this._spec ? this._spec.accent : null);
            this._island.relayout();
            return;
        }
        const color = () => this._pillPlayer?.accent ?? DEFAULT_ACCENT;
        this._specKind = 'player';
        this._spec = {
            center: shortName(p) || undefined,
            priority: PRIORITY,
            glow: true,
            accent: color(),
            tab: 'media',
            hoverTab: 'media', // the pointer on the music icon opens only the music part
            left: () => {
                if (this._spec?.intro) {
                    // the name comes first; the cover takes over when the intro ends
                    const appIcon = this._sourceIcon(this._pillPlayer);
                    const icon = new St.Icon({
                        ...(appIcon ? {gicon: appIcon} : {icon_name: 'audio-x-generic-symbolic'}),
                        icon_size: 18,
                        style_class: 'dil-media-intro-icon',
                        y_align: Clutter.ActorAlign.CENTER,
                    });
                    return icon;
                }
                const cover = new Cover({size: 22, radius: 6});
                const pp = this._pillPlayer;
                cover.setPath(pp?.coverPath ?? pp?.siteIcon, pp?.app?.get_icon() ? null : 'audio-x-generic-symbolic');
                this._covers.add(cover);
                cover.connect('destroy', () => this._covers.delete(cover));
                return cover;
            },
            right: () => {
                const eq = new Equalizer({color: color(), playing: this._pillPlayer?.status === 'Playing'});
                this._eqWidgets.add(eq);
                eq.connect('destroy', () => this._eqWidgets.delete(eq));
                return eq;
            },
        };
        this._island.setActivity('media', this._spec);
        this._announce(p);
    }

    /** The site's favicon for web media, else the player app's icon. */
    _sourceIcon(p) {
        if (p?.siteIcon)
            return new Gio.FileIcon({file: Gio.File.new_for_path(p.siteIcon)});
        return p?.app?.get_icon() ?? null;
    }

    /** Song changed: the pill shows its name for a moment, then the cover. */
    _announce(p) {
        if (!this._spec || this._specKind !== 'player' || p !== this._pillPlayer || !p.title || !this._island.hasActivity('media'))
            return;
        if (this._introId)
            GLib.source_remove(this._introId);
        this._spec.intro = true;
        this._spec.priority = INTRO_PRIORITY;
        this._spec.center = p.artist ? `${p.title} · ${p.artist}` : p.title;
        this._spec._dirty = true;
        this._spec._bubbleDirty = true;
        this._island.setActivity('media', this._spec);
        this._introId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, INTRO_MS, () => {
            this._introId = 0;
            if (this._spec && this._specKind === 'player') {
                this._spec.intro = false;
                this._spec.priority = PRIORITY;
                this._spec.center = shortName(this._pillPlayer) || undefined;
                this._spec._dirty = true;
                this._spec._bubbleDirty = true; // back in the bubble: show the cover there
                if (this._island.hasActivity('media'))
                    this._island.setActivity('media', this._spec);
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _refreshCovers() {
        if (this._specKind === 'source') {
            this._sync(); // the rotating pill rebuilds when its cover arrives
            return;
        }
        const p = this._pillPlayer;
        for (const c of this._covers)
            c.setPath(p?.coverPath ?? p?.siteIcon ?? null);
        for (const eq of this._eqWidgets)
            eq.setColor(p?.accent ?? DEFAULT_ACCENT);
        if (this._spec) {
            this._spec.accent = p?.accent ?? DEFAULT_ACCENT;
            if (this._island._topActivity() === this._spec)
                this._island.setGlowColor(this._spec.accent);
        }
        this.emit('changed');
    }

    _onTrackChanged(player) {
        if (player !== this.active)
            return;
        if (player.status === 'Playing')
            this._announce(player);
        if (!this._settings.get_boolean('track-change-toast'))
            return;
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 600, () => {
            if (player.title && player.status === 'Playing') {
                this._island.toast({
                    id: 'track', kind: 'banner',
                    icon: player.app?.get_icon() ?? 'audio-x-generic-symbolic',
                    image: player.coverPath,
                    title: player.title, subtitle: player.artist,
                    accent: player.accent ?? '#30d158', tab: 'media', duration: 3000,
                });
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    destroy() {
        if (this._expiryId)
            GLib.source_remove(this._expiryId);
        if (this._introId)
            GLib.source_remove(this._introId);
        this._introId = 0;
        this._syncRotation(false);
        this._sounds.destroy();
        Gio.DBus.session.signal_unsubscribe(this._nameSub);
        this._settings.disconnectObject(this);
        for (const p of this._players.values())
            p.destroy();
        this._players.clear();
        this._island.removeActivity('media');
        this.active = null;
    }
}
