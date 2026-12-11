// SPDX-License-Identifier: GPL-3.0-or-later
// Test-only helper for tests/shell/run.sh: lets Eval run (unsafe mode) and
// exposes Main, which Eval cannot import on Shell 50. Never use in a real session.

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

export default class Helper extends Extension {
    enable() {
        global.context.unsafe_mode = true;
        globalThis.__M = Main;
        globalThis.__MT = MessageTray;
    }

    disable() {
        delete globalThis.__M;
        delete globalThis.__MT;
    }
}
