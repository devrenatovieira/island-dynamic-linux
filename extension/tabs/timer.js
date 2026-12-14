// SPDX-License-Identifier: GPL-3.0-or-later
import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {_} from '../lib/i18n.js';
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
        ctl.add_child(iconButton('list-remove-symbolic', {size: 16, onClick: () => this._timer.addMinutes(-1), accessibleName: _('Menos 1 minuto')}));
        this._play = iconButton('media-playback-start-symbolic', {size: 24, styleClass: 'dil-icon-button dil-transport dil-play dil-timer-play', onClick: () => this._timer.toggle(), accessibleName: _('Iniciar/Pausar')});
        ctl.add_child(this._play);
        ctl.add_child(iconButton('list-add-symbolic', {size: 16, onClick: () => this._timer.addMinutes(1), accessibleName: _('Mais 1 minuto')}));
        ctl.add_child(iconButton('view-refresh-symbolic', {size: 16, onClick: () => this._timer.reset(), accessibleName: _('Zerar')}));
        this._keep = iconButton('tab-new-symbolic', {size: 16, onClick: () => this._timer.keepAndNew(), accessibleName: _('Novo timer (este continua na lista)')});
        ctl.add_child(this._keep);
        side.add_child(ctl);

        const modes = new St.BoxLayout({style_class: 'dil-timer-modes', x_align: Clutter.ActorAlign.CENTER});
        modes.add_child(pill(_('Foco 25'), {icon: 'emoji-objects-symbolic', onClick: () => this._timer.start(25, _('Foco'))}));
        modes.add_child(pill(_('Pausa 5'), {icon: 'emoji-food-symbolic', onClick: () => this._timer.start(5, _('Pausa'))}));
        side.add_child(modes);
        main.add_child(side);
        this.actor.add_child(main);

        const presets = new St.BoxLayout({style_class: 'dil-timer-presets', x_align: Clutter.ActorAlign.CENTER});
        for (const m of PRESETS)
            presets.add_child(pill(m >= 60 ? `${m / 60} h` : `${m} min`, {onClick: () => this._timer.start(m, _('Timer'))}));
        this.actor.add_child(presets);

        // other countdowns running beside the main one
        this._extras = new St.BoxLayout({vertical: true, style_class: 'dil-timer-extras'});
        this.actor.add_child(this._extras);
        this._extraLabels = new Map();

        const sw = new St.BoxLayout({style_class: 'dil-timer-row dil-stopwatch'});
        sw.add_child(label(_('Cronômetro'), 'dil-timer-row-name', {xExpand: true}));
        this._swTime = label('', 'dil-timer-row-time', {ellipsize: false});
        sw.add_child(this._swTime);
        this._swPlay = iconButton('media-playback-start-symbolic', {size: 14, onClick: () => this._timer.toggleStopwatch(), accessibleName: _('Iniciar/Pausar cronômetro')});
        sw.add_child(this._swPlay);
        sw.add_child(iconButton('view-refresh-symbolic', {size: 14, onClick: () => this._timer.resetStopwatch(), accessibleName: _('Zerar cronômetro')}));
        this.actor.add_child(sw);

        this._timer.connectObject('changed', () => this._sync(true), 'tick', () => this._sync(), this);
    }

    _rebuildExtras() {
        this._extras.destroy_all_children();
        this._extraLabels.clear();
        for (const t of this._timer.extras) {
            const r = new St.BoxLayout({style_class: 'dil-timer-row'});
            r.add_child(label(t.label, 'dil-timer-row-name', {xExpand: true}));
            const time = label('', 'dil-timer-row-time', {ellipsize: false});
            this._extraLabels.set(t, time);
            r.add_child(time);
            r.add_child(iconButton(t.running ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic', {size: 14, onClick: () => this._timer.toggleExtra(t), accessibleName: _('Iniciar/Pausar')}));
            r.add_child(iconButton('window-close-symbolic', {size: 12, onClick: () => this._timer.removeExtra(t), accessibleName: _('Remover timer')}));
            this._extras.add_child(r);
        }
        this._extras.visible = this._timer.extras.length > 0;
    }

    _sync(structure = false) {
        if (!this._shown)
            return;
        const t = this._timer;
        if (structure || this._extraLabels.size !== t.extras.length) {
            this._rebuildExtras();
            this._island.relayout();
        }
        for (const [x, l] of this._extraLabels)
            l.text = formatClock(Math.ceil(t.timeLeft(x)));
        this._swTime.text = formatClock(Math.floor(t.stopwatchSeconds));
        setButtonIcon(this._swPlay, t.stopwatch.running ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic');
        this._keep.reactive = t.active;
        this._keep.opacity = t.active ? 255 : 110;
        this._time.text = formatClock(Math.ceil(t.remaining));
        this._label.text = t.active ? (t.running ? t.label : _('Pausado')) : _('Pronto');
        this._ring.setProgress(t.active ? t.progress : 0);
        setButtonIcon(this._play, t.running ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic');
    }

    onShow() {
        this._shown = true;
        this._sync(true);
    }

    onHide() {
        this._shown = false;
    }

    destroy() {
        this._timer.disconnectObject(this);
        this.actor.destroy();
    }
}
