// SPDX-License-Identifier: GPL-3.0-or-later
// Text size (Personalizar Ilha → Aparência): swaps the extension's own
// stylesheet for a copy with every font-size scaled (St does not let a later
// stylesheet override an earlier one with the same selector). The copy is
// written to the cache folder, one file per size; the original comes back
// when the size returns to Normal or the island goes.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {fontScale, scaledCss} from '../lib/fontscale.js';

export class TextSizeService {
    constructor(island, settings, extensionPath) {
        this._island = island;
        this._settings = settings;
        this._path = extensionPath;
        this._loaded = null; // Gio.File of the scaled stylesheet in use
        settings.connectObject('changed::text-size', () => this._apply(), this);
        this._apply();
    }

    get _base() {
        return Gio.File.new_for_path(GLib.build_filenamev([this._path, 'stylesheet.css']));
    }

    get _theme() {
        return St.ThemeContext.get_for_stage(global.stage).get_theme();
    }

    _baseCss() {
        try {
            const [, bytes] = GLib.file_get_contents(this._base.get_path());
            return new TextDecoder().decode(bytes);
        } catch (e) {
            console.warn(`[ilha] tamanho do texto: ${e.message}`);
            return '';
        }
    }

    _apply() {
        if (this._destroyed)
            return;
        const id = this._settings.get_string('text-size');
        const css = scaledCss(this._baseCss(), fontScale(id));
        this._unload();
        if (css) {
            try {
                const dir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'island-dynamic-linux']);
                GLib.mkdir_with_parents(dir, 0o700);
                const file = Gio.File.new_for_path(GLib.build_filenamev([dir, `text-size-${id}.css`]));
                GLib.file_set_contents(file.get_path(), css);
                this._theme.load_stylesheet(file);
                this._loaded = file;
                this._theme.unload_stylesheet(this._base); // after: never a frame without styles
            } catch (e) {
                console.warn(`[ilha] tamanho do texto: ${e.message}`);
            }
        }
        this._island.relayout?.();
    }

    /** Back to the original stylesheet. */
    _unload() {
        if (!this._loaded)
            return;
        const theme = this._theme;
        if (theme) {
            theme.load_stylesheet(this._base);
            theme.unload_stylesheet(this._loaded);
        }
        this._loaded = null;
    }

    /** For tests: the scale in use (1 when nothing is loaded). */
    get scale() {
        return this._loaded ? fontScale(this._settings.get_string('text-size')) : 1;
    }

    destroy() {
        this._destroyed = true;
        this._settings.disconnectObject(this);
        this._unload();
    }
}
