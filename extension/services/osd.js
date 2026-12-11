// SPDX-License-Identifier: GPL-3.0-or-later
// Routes the shell's on-screen displays (volume, brightness, mic, keyboard
// backlight...) into the island. GNOME 50's OsdWindowManager funnels every
// request through show(icon, label, levels) / showAll(); showOne() calls show().
// GNOME 46 has a single show(monitorIndex, icon, label, level, maxLevel).

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {iconName} from '../lib/utils.js';

const KINDS = [
    [/audio-volume|audio-speakers|headphones|audio-headset/, 'volume', null],
    [/microphone/, 'mic', '#ff9f0a'],
    [/keyboard-brightness/, 'kbd', '#64d2ff'],
    [/display-brightness|brightness/, 'brightness', '#ffd60a'],
    [/airplane/, 'airplane', '#ff9f0a'],
    [/touchpad/, 'touchpad', null],
    [/caps|num-lock/, 'locks', null],
];

function classify(icon) {
    const name = iconName(icon);
    for (const [re, kind, accent] of KINDS) {
        if (re.test(name))
            return {kind, accent};
    }
    return {kind: 'other', accent: null};
}

export class OsdService {
    constructor(island, settings) {
        this._island = island;
        this._settings = settings;
        this._origShow = null;
        this._origShowAll = null;
        settings.connectObject('changed::enable-osd', () => this._sync(), this);
        this._sync();
    }

    _sync() {
        if (this._settings.get_boolean('enable-osd'))
            this._patch();
        else
            this._unpatch();
    }

    _handle(icon, label, level, maxLevel) {
        const {kind, accent} = classify(icon);
        const hasLevel = Number.isFinite(level) && level >= 0;
        return this._island.toast({
            id: `osd-${kind}`,
            kind: 'osd',
            icon,
            title: label ?? '',
            level: hasLevel ? level : undefined,
            maxLevel: hasLevel && maxLevel > 1 ? maxLevel : 1,
            value: hasLevel ? undefined : label ?? '',
            accent: accent ?? undefined,
        });
    }

    _patch() {
        if (this._origShow)
            return;
        const osd = Main.osdWindowManager;
        const origShow = osd.show;
        const origShowAll = osd.showAll;
        this._origShow = origShow;
        this._origShowAll = origShowAll;
        const self = this;

        osd.show = function (...args) {
            if (typeof args[0] === 'number') { // GNOME 46
                const [, icon, label, level, maxLevel] = args;
                try {
                    if (self._handle(icon, label, level, maxLevel)) {
                        this.hideAll();
                        return;
                    }
                } catch (e) {
                    console.warn(`[ilha] OSD: ${e.message}`);
                }
                origShow.apply(this, args);
                return;
            }
            const [icon, label, levels] = args;
            try {
                const primary = self._island.monitorIndex;
                const entry = levels?.[primary] ?? Object.values(levels ?? {}).find(Boolean);
                if (entry && self._handle(icon, label, entry.level, entry.maxLevel)) {
                    this.hideAll();
                    return;
                }
            } catch (e) {
                console.warn(`[ilha] OSD: ${e.message}`);
            }
            origShow.call(this, icon, label, levels);
        };
        if (!origShowAll) // GNOME 46: no showAll()
            return;
        osd.showAll = function (icon, label, level, maxLevel) {
            try {
                if (self._handle(icon, label, level, maxLevel)) {
                    this.hideAll();
                    return;
                }
            } catch (e) {
                console.warn(`[ilha] OSD: ${e.message}`);
            }
            origShowAll.call(this, icon, label, level, maxLevel);
        };
    }

    _unpatch() {
        if (!this._origShow)
            return;
        const osd = Main.osdWindowManager;
        // restore the prototype methods rather than our saved bound copies
        delete osd.show;
        delete osd.showAll;
        if (osd.show !== this._origShow)
            osd.show = this._origShow;
        if (osd.showAll !== this._origShowAll)
            osd.showAll = this._origShowAll;
        this._origShow = this._origShowAll = null;
    }

    destroy() {
        this._settings.disconnectObject(this);
        this._unpatch();
    }
}
