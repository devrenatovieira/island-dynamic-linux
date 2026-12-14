// SPDX-License-Identifier: GPL-3.0-or-later
// Ilha Dinâmica — a Dynamic Island for GNOME Shell 50+.

import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {Island} from './lib/island.js';
import {PanelTakeover} from './lib/panel.js';
import {disposeNetwork} from './lib/utils.js';
import {AiService} from './services/ai.js';
import {PromptService} from './services/prompts.js';
import {SentinelService} from './services/sentinel.js';
import {AudioService} from './services/audio.js';
import {ClipboardService} from './services/clipboard.js';
import {BluetoothService} from './services/bluetooth.js';
import {MediaService} from './services/media.js';
import {NetworkService} from './services/network.js';
import {NotificationsService} from './services/notifications.js';
import {OsdService} from './services/osd.js';
import {PowerService} from './services/power.js';
import {RecordingService} from './services/recording.js';
import {SystemService} from './services/system.js';
import {TimerService} from './services/timer.js';
import {PrivacyService} from './services/privacy.js';
import {MeetingsService} from './services/meetings.js';
import {ProgressService} from './services/progress.js';
import {TextSizeService} from './services/textsize.js';

export default class DynamicIslandExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._services = {};
        this._island = new Island(this._settings, this._services);

        const s = this._services;
        const make = (name, factory) => {
            try {
                s[name] = factory();
            } catch (e) {
                console.error(`[ilha] serviço "${name}" falhou: ${e.message}\n${e.stack}`);
            }
        };
        make('textsize', () => new TextSizeService(this._island, this._settings, this.path));
        make('system', () => new SystemService(this._island));
        make('audio', () => new AudioService(this._island));
        make('media', () => new MediaService(this._island, this._settings));
        make('osd', () => new OsdService(this._island, this._settings));
        make('notifications', () => new NotificationsService(this._island, this._settings));
        make('power', () => new PowerService(this._island, this._settings, this.path));
        make('bluetooth', () => new BluetoothService(this._island, this._settings));
        make('network', () => new NetworkService(this._island, this._settings));
        make('timer', () => new TimerService(this._island, this._settings));
        make('recording', () => new RecordingService(this._island, this._settings));
        make('privacy', () => new PrivacyService(this._island, this._settings));
        make('meetings', () => new MeetingsService(this._island, this._settings));
        make('progress', () => new ProgressService(this._island, this._settings));
        make('ai', () => new AiService(this._island, this._settings, this.path));
        make('prompts', () => new PromptService(this._island, this._settings));
        make('sentinel', () => new SentinelService(this._island, this._settings));
        make('clipboard', () => new ClipboardService(this._island, this._settings));
        make('panel', () => new PanelTakeover(this._island, this._settings));

        s.notifications?.connectObject('changed', () => this._island.refreshIndicators(), this);
        this._island.servicesReady();

        this._addKeybindings();
    }

    disable() {
        this._removeKeybindings();
        this._services?.notifications?.disconnectObject(this);
        // services first: they unpatch the shell and drop their activities
        for (const [name, svc] of Object.entries(this._services ?? {}).reverse()) {
            try {
                svc?.destroy();
            } catch (e) {
                console.error(`[ilha] ao desligar "${name}": ${e.message}`);
            }
        }
        this._services = null;
        this._island?.destroy();
        this._island = null;
        disposeNetwork();
        this._settings = null;
    }

    _addKeybindings() {
        const modes = Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW;
        Main.wm.addKeybinding('toggle-shortcut', this._settings, Meta.KeyBindingFlags.NONE, modes,
            () => this._island.toggle());
        Main.wm.addKeybinding('apps-shortcut', this._settings, Meta.KeyBindingFlags.NONE, modes,
            () => this._island.toggle('apps'));
        Main.wm.addKeybinding('assistant-shortcut', this._settings, Meta.KeyBindingFlags.NONE, modes,
            () => this._services.sentinel?.checkup().catch(e => console.warn(`[ilha] check-up: ${e.message}`)));
        Main.wm.addKeybinding('clipboard-shortcut', this._settings, Meta.KeyBindingFlags.NONE, modes,
            () => this._services.clipboard?.open());
    }

    _removeKeybindings() {
        Main.wm.removeKeybinding('toggle-shortcut');
        Main.wm.removeKeybinding('apps-shortcut');
        Main.wm.removeKeybinding('assistant-shortcut');
        Main.wm.removeKeybinding('clipboard-shortcut');
    }
}
