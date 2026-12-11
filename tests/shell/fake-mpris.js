// SPDX-License-Identifier: GPL-3.0-or-later
// Test-only MPRIS player that looks like a web video in Firefox: no
// next/previous, a seek bar and the page URL. `gjs -m fake-mpris.js`.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const ROOT = `<node>
<interface name="org.mpris.MediaPlayer2">
  <method name="Raise"/>
  <property name="CanRaise" type="b" access="read"/>
  <property name="Identity" type="s" access="read"/>
  <property name="DesktopEntry" type="s" access="read"/>
</interface>
</node>`;

const PLAYER = `<node>
<interface name="org.mpris.MediaPlayer2.Player">
  <method name="PlayPause"/>
  <method name="Next"/>
  <method name="Previous"/>
  <method name="Seek"><arg direction="in" type="x" name="Offset"/></method>
  <method name="SetPosition"><arg direction="in" type="o" name="TrackId"/><arg direction="in" type="x" name="Position"/></method>
  <signal name="Seeked"><arg type="x" name="Position"/></signal>
  <property name="PlaybackStatus" type="s" access="read"/>
  <property name="Metadata" type="a{sv}" access="read"/>
  <property name="Position" type="x" access="read"/>
  <property name="CanGoNext" type="b" access="read"/>
  <property name="CanGoPrevious" type="b" access="read"/>
  <property name="CanPlay" type="b" access="read"/>
  <property name="CanPause" type="b" access="read"/>
  <property name="CanSeek" type="b" access="read"/>
</interface>
</node>`;

const TRACK = '/org/mpris/MediaPlayer2/firefox/1';
let position = 60e6;
let status = 'Playing';

const impl = {
    CanRaise: false,
    Identity: 'Mozilla Firefox',
    DesktopEntry: 'firefox',
    Raise() {},
    get PlaybackStatus() {
        return status;
    },
    get Metadata() {
        return {
            // like some browsers' web video entries: no mpris:trackid at all
            'mpris:length': new GLib.Variant('x', 300e6),
            'xesam:title': new GLib.Variant('s', 'Vídeo de teste'),
            'xesam:url': new GLib.Variant('s', 'https://www.youtube.com/watch?v=teste'),
        };
    },
    get Position() {
        return position;
    },
    CanGoNext: false,
    CanGoPrevious: false,
    CanPlay: true,
    CanPause: true,
    CanSeek: true,
    PlayPause() {
        status = status === 'Playing' ? 'Paused' : 'Playing';
        exported.emit_property_changed('PlaybackStatus', new GLib.Variant('s', status));
    },
    Next() {},
    Previous() {},
    Seek(offset) {
        position = Math.max(0, position + offset);
        exported.emit_signal('Seeked', new GLib.Variant('(x)', [position]));
    },
    SetPosition(track, pos) {
        if (track !== TRACK)
            return; // MPRIS spec: a stale or NoTrack id is silently ignored
        position = pos;
        exported.emit_signal('Seeked', new GLib.Variant('(x)', [position]));
    },
};

// one exported object per interface (wrapJSObject takes the first only)
const root = Gio.DBusExportedObject.wrapJSObject(ROOT, impl);
root.export(Gio.DBus.session, '/org/mpris/MediaPlayer2');
const exported = Gio.DBusExportedObject.wrapJSObject(PLAYER, impl);
exported.export(Gio.DBus.session, '/org/mpris/MediaPlayer2');
Gio.bus_own_name(Gio.BusType.SESSION, 'org.mpris.MediaPlayer2.firefox.instance_1_1',
    Gio.BusNameOwnerFlags.NONE, null, null, null);
new GLib.MainLoop(null, false).run();
