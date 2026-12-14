// SPDX-License-Identifier: GPL-3.0-or-later
// App progress: downloads, file copies and anything else apps report through
// the Unity LauncherEntry D-Bus signal (Firefox, Chrome, Nautilus…) becomes a
// live activity with the app's icon inside a progress ring. The Downloads
// folder is watched too: when a browser's temporary file (.part,
// .crdownload…) turns into the final one, "Download concluído" with
// "Abrir" and "Mostrar na pasta".

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

import {_} from '../lib/i18n.js';
import {appIdFromUri, finishedDownload, mergeEntry, percent} from '../lib/progress.js';
import {label, makeIcon} from '../lib/utils.js';
import {ProgressRing} from '../lib/widgets.js';

const BLUE = '#0a84ff';
const GREEN = '#30d158';
const STALE_S = 120; // an app that stops reporting (crashed, say) loses its activity

export class ProgressService {
    constructor(island, settings) {
        this._island = island;
        this._settings = settings;
        this._entries = new Map(); // app id → {state, rings, labels, staleId}
        this._signalId = 0;
        this._monitor = null;
        settings.connectObject(
            'changed::enable-progress', () => this._apply(),
            'changed::download-finished-toast', () => this._apply(),
            this);
        this._apply();
    }

    get enabled() {
        return this._settings.get_boolean('enable-progress');
    }

    _apply() {
        if (this.enabled && !this._signalId) {
            this._signalId = Gio.DBus.session.signal_subscribe(
                null, 'com.canonical.Unity.LauncherEntry', 'Update', null, null,
                Gio.DBusSignalFlags.NONE,
                (_conn, _sender, _path, _iface, _signal, params) => this._onUpdate(params));
        } else if (!this.enabled && this._signalId) {
            Gio.DBus.session.signal_unsubscribe(this._signalId);
            this._signalId = 0;
            for (const id of [...this._entries.keys()])
                this._drop(id);
        }
        const watch = this.enabled && this._settings.get_boolean('download-finished-toast');
        if (watch && !this._monitor)
            this._watchDownloads();
        else if (!watch && this._monitor)
            this._unwatchDownloads();
    }

    _onUpdate(params) {
        let uri, props;
        try {
            [uri, props] = params.recursiveUnpack();
        } catch {
            return;
        }
        const appId = appIdFromUri(uri);
        if (appId)
            this.update(appId, props ?? {});
    }

    /** One LauncherEntry update for `appId` (public so tests can drive it). */
    update(appId, props) {
        const entry = this._entries.get(appId) ?? {state: null, rings: new Set(), labels: new Set(), staleId: 0};
        entry.state = mergeEntry(entry.state, props);
        this._entries.set(appId, entry);
        if (!entry.state.visible || entry.state.progress >= 1) {
            this._drop(appId);
            return;
        }
        if (entry.staleId)
            GLib.source_remove(entry.staleId);
        entry.staleId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, STALE_S, () => {
            entry.staleId = 0;
            this._drop(appId);
            return GLib.SOURCE_REMOVE;
        });
        if (this._island.hasActivity(activityId(appId))) {
            for (const r of entry.rings)
                r.setProgress(entry.state.progress);
            for (const l of entry.labels)
                l.text = percent(entry.state.progress);
            return;
        }
        const app = Shell.AppSystem.get_default().lookup_app(appId);
        const track = (set, w) => {
            set.add(w);
            w.connect('destroy', () => set.delete(w));
            return w;
        };
        const ring = () => {
            const r = track(entry.rings, new ProgressRing({size: 22, lineWidth: 2.5, color: BLUE, progress: entry.state.progress}));
            r.add_child(app ? makeIcon(app.get_icon(), 12) : makeIcon('folder-download-symbolic', 12, 'dil-progress-icon'));
            return r;
        };
        this._island.setActivity(activityId(appId), {
            priority: 30,
            accent: BLUE,
            left: ring,
            right: () => track(entry.labels, label(percent(entry.state.progress), 'dil-live-timer dil-live-progress', {ellipsize: false})),
            bubble: ring,
            onClick: () => app?.activate(),
        });
    }

    /** Progress of an app, or null (for tests). */
    stateOf(appId) {
        return this._entries.get(appId)?.state ?? null;
    }

    _drop(appId) {
        const entry = this._entries.get(appId);
        if (!entry)
            return;
        if (entry.staleId)
            GLib.source_remove(entry.staleId);
        this._entries.delete(appId);
        this._island.removeActivity(activityId(appId));
    }

    // ------------------------------------------------------- downloads ---

    _watchDownloads() {
        const dir = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD);
        if (!dir || dir === GLib.get_home_dir())
            return; // no Downloads folder: watching all of $HOME would be noise
        try {
            this._monitor = Gio.File.new_for_path(dir).monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
            this._monitor.connectObject('changed', (_m, file, other, type) => {
                if (type === Gio.FileMonitorEvent.RENAMED && other &&
                    finishedDownload(file.get_basename(), other.get_basename()))
                    this.downloadFinished(other);
            }, this);
        } catch (e) {
            console.warn(`[ilha] pasta Downloads: ${e.message}`);
            this._monitor = null;
        }
    }

    _unwatchDownloads() {
        this._monitor?.disconnectObject(this);
        this._monitor?.cancel();
        this._monitor = null;
    }

    /** Toast for a finished download (public so tests can drive it). */
    downloadFinished(file) {
        const name = file.get_basename();
        let icon = 'folder-download-symbolic';
        try {
            const [type] = Gio.content_type_guess(name, null);
            icon = Gio.content_type_get_symbolic_icon(type) ?? icon;
        } catch {}
        this._island.toast({
            id: `download-${file.get_uri()}`,
            kind: 'banner',
            icon,
            title: _('Download concluído'),
            subtitle: name,
            accent: GREEN,
            duration: 8000,
            actions: [
                {label: _('Abrir'), style: 'primary', onClick: () => launchUri(file.get_uri())},
                {label: _('Mostrar na pasta'), onClick: () => showInFolder(file)},
            ],
        });
    }

    destroy() {
        this._settings.disconnectObject(this);
        if (this._signalId)
            Gio.DBus.session.signal_unsubscribe(this._signalId);
        this._signalId = 0;
        this._unwatchDownloads();
        for (const id of [...this._entries.keys()])
            this._drop(id);
    }
}

function activityId(appId) {
    return `progress:${appId}`;
}

function launchUri(uri) {
    try {
        Gio.AppInfo.launch_default_for_uri(uri, global.create_app_launch_context(0, -1));
    } catch (e) {
        console.warn(`[ilha] abrir ${uri}: ${e.message}`);
    }
}

/** The file selected in the file manager; just the folder if none answers. */
function showInFolder(file) {
    Gio.DBus.session.call(
        'org.freedesktop.FileManager1', '/org/freedesktop/FileManager1',
        'org.freedesktop.FileManager1', 'ShowItems',
        new GLib.Variant('(ass)', [[file.get_uri()], '']),
        null, Gio.DBusCallFlags.NONE, 5000, null,
        (conn, res) => {
            try {
                conn.call_finish(res);
            } catch {
                const parent = file.get_parent();
                if (parent)
                    launchUri(parent.get_uri());
            }
        });
}
