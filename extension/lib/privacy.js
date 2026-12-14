// SPDX-License-Identifier: GPL-3.0-or-later
// Privacy indicator: who is using the microphone, camera or screen.

import {_} from './i18n.js';

// level meters that show up as recording (same list as GNOME Shell) plus the
// Shell itself, whose own peak monitors are not a privacy concern
const SKIPPED_APPS = [
    'org.gnome.VolumeControl',
    'org.PulseAudio.pavucontrol',
    'org.gnome.Shell',
    'gnome-shell',
];

export const COLORS = {mic: '#ff9f0a', camera: '#30d158', screen: '#bf5af2'};

/** outputs: [{appId, name}] → distinct app names that record audio. */
export function micUsers(outputs) {
    const names = [];
    for (const o of outputs ?? []) {
        if (SKIPPED_APPS.includes(o.appId) || SKIPPED_APPS.includes(o.name))
            continue;
        const name = (o.name || o.appId || '').trim() || _('Um app');
        if (!names.includes(name))
            names.push(name);
    }
    return names;
}

/** The kinds in use, mic → camera → screen order, from a state object. */
export function activeKinds({mic = [], camera = false, screen = false} = {}) {
    return [...(mic.length ? ['mic'] : []), ...(camera ? ['camera'] : []), ...(screen ? ['screen'] : [])];
}

/** Text next to the dots: the mic app's name, else what is in use. */
export function privacyText({mic = [], camera = false, screen = false} = {}) {
    if (mic.length)
        return mic.length > 1 ? `${mic[0]} +${mic.length - 1}` : mic[0];
    if (camera)
        return _('Câmera');
    if (screen)
        return _('Tela compartilhada');
    return '';
}
