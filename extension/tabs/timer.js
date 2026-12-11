// SPDX-License-Identifier: GPL-3.0-or-later
import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {formatClock, label} from '../lib/utils.js';
import {iconButton, ProgressRing, setButtonIcon} from '../lib/widgets.js';
import {pill} from './common.js';

const ORANGE = '#ff9f0a';
const PRESETS = [1, 5, 10, 15, 30, 45, 60];

export class TimerTab {
    constructor(island) {
        this._island = island;
        this._timer = island.services.timer;
        this.actor = new St.BoxLayout({vertical: true, style_class: 'dil-page dil-timer'});

        const main = new St.BoxLayout({style_class: 'dil-timer-main'});
        this._ring = new ProgressRing({size: 132, lineWidth: 8, color: ORANGE});
        const center = new St.BoxLayout({vertical: true, x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER});
        this._time = label('', 'dil-timer-time', {ellipsize: false});
        this._time.x_align = Clutter.ActorAlign.CENTER;
        this._label = label('', 'dil-timer-label', {ellipsize: false});
        this._label.x_align = Clutter.ActorAlign.CENTER;
        center.add_child(this._time);
        center.add_child(this._label);
        this._ring.add_child(center);
        main.add_child(this._ring);

        const side = new St.BoxLayout({vertical: true, x_expand: true, y_align: Clutter.ActorAlign.CENTER, style_class: 'dil-timer-side'});
        const ctl = new St.BoxLayout({style_class: 'dil-timer-controls', x_align: Clutter.ActorAlign.CENTER});
        ctl.add_child(iconButton('list-remove-symbolic', {size: 16, onClick: () => this._timer.addMinutes(-1), accessibleName: 'Menos 1 minuto'}));
        this._play = iconButton('media-playback-start-symbolic', {size: 24, styleClass: 'dil-icon-button dil-transport dil-play dil-timer-play', onClick: () => this._timer.toggle(), accessibleName: 'Iniciar/Pausar'});
        ctl.add_child(this._play);
        ctl.add_child(iconButton('list-add-symbolic', {size: 16, onClick: () => this._timer.addMinutes(1), accessibleName: 'Mais 1 minuto'}));
        ctl.add_child(iconButton('view-refresh-symbolic', {size: 16, onClick: () => this._timer.reset(), accessibleName: 'Zerar'}));
        side.add_child(ctl);

        const modes = new St.BoxLayout({style_class: 'dil-timer-modes', x_align: Clutter.ActorAlign.CENTER});
        modes.add_child(pill('Foco 25', {icon: 'emoji-objects-symbolic', onClick: () => this._timer.start(25, 'Foco')}));
        modes.add_child(pill('Pausa 5', {icon: 'emoji-food-symbolic', onClick: () => this._timer.start(5, 'Pausa')}));
        side.add_child(modes);
        main.add_child(side);
        this.actor.add_child(main);

        const presets = new St.BoxLayout({style_class: 'dil-timer-presets', x_align: Clutter.ActorAlign.CENTER});
        for (const m of PRESETS)
            presets.add_child(pill(m >= 60 ? `${m / 60} h` : `${m} min`, {onClick: () => this._timer.start(m, 'Timer')}));
        this.actor.add_child(presets);

        this._timer.connectObject('changed', () => this._sync(), 'tick', () => this._sync(), this);
    }

    _sync() {
        if (!this._shown)
            return;
        const t = this._timer;
        this._time.text = formatClock(Math.ceil(t.remaining));
        this._label.text = t.active ? (t.running ? t.label : 'Pausado') : 'Pronto';
        this._ring.setProgress(t.active ? t.progress : 0);
        setButtonIcon(this._play, t.running ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic');
    }

    onShow() {
        this._shown = true;
        this._sync();
    }

    onHide() {
        this._shown = false;
    }

    destroy() {
        this._timer.disconnectObject(this);
        this.actor.destroy();
    }
}
