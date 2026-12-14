import {assertEq} from './assert.js';
import {activeKinds, callClock, inCall, micUsers, privacyText} from '../../extension/lib/privacy.js';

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
    'chamada: microfone ou câmera, tela sozinha não': () => {
        assertEq(inCall({mic: ['Zoom']}), true);
        assertEq(inCall({camera: true}), true);
        assertEq(inCall({screen: true}), false);
        assertEq(inCall(undefined), false);
    },
    'relógio da chamada: começa, segura uma queda curta, zera depois': () => {
        let c = callClock(null, false, 1000);
        assertEq(c, {start: 0, endedAt: 0});
        c = callClock(c, true, 5000);
        assertEq(c, {start: 5000, endedAt: 0});
        c = callClock(c, true, 9000); // segue a mesma chamada
        assertEq(c, {start: 5000, endedAt: 0});
        c = callClock(c, false, 20000);
        assertEq(c, {start: 5000, endedAt: 20000});
        c = callClock(c, false, 25000); // a queda conta do primeiro instante
        assertEq(c, {start: 5000, endedAt: 20000});
        assertEq(callClock(c, true, 28000), {start: 5000, endedAt: 0}); // voltou em 8 s
        assertEq(callClock(c, true, 31000), {start: 31000, endedAt: 0}); // 11 s: outra chamada
    },
};
