import {assertEq} from './assert.js';
import {activeKinds, micUsers, privacyText} from '../../extension/lib/privacy.js';

export const tests = {
    'medidores de nível e o próprio Shell não contam': () => {
        const outs = [
            {appId: 'org.PulseAudio.pavucontrol', name: 'PulseAudio Volume Control'},
            {appId: 'org.gnome.Shell', name: 'GNOME Shell'},
            {appId: 'org.gnome.VolumeControl', name: 'Som'},
            {appId: 'firefox', name: 'Firefox'},
            {appId: 'firefox', name: 'Firefox'},
            {appId: 'zoom', name: ''},
        ];
        assertEq(micUsers(outs), ['Firefox', 'zoom']);
        assertEq(micUsers(null), []);
    },
    'texto e pontos': () => {
        assertEq(activeKinds({mic: ['Firefox'], screen: true}), ['mic', 'screen']);
        assertEq(activeKinds({}), []);
        assertEq(privacyText({mic: ['Firefox', 'zoom'], camera: true}), 'Firefox +1');
        assertEq(privacyText({camera: true, screen: true}), 'Câmera');
        assertEq(privacyText({screen: true}), 'Tela compartilhada');
    },
};
