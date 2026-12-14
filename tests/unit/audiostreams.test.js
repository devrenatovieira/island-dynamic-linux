import {assert, assertEq} from './assert.js';
import {
    candidateStreams, coveredByPlayer, feedPeak, parseSinkInputs, peakU8, sameApp,
    streamLabel, streamTitle,
} from '../../extension/lib/audiostreams.js';

const raw = (index, props, extra = {}) => ({index, corked: false, mute: false, properties: props, ...extra});
const st = (o = {}) => ({index: 1, app: '', title: '', pid: 0, binary: '', appId: '', iconName: '', corked: false, muted: false, role: '', ...o});
const pl = (o = {}) => ({busName: '', identity: '', desktopEntry: '', pid: 0, title: '', playing: true, ...o});

export const tests = {
    'streams: lê a saída JSON do pactl': () => {
        const list = parseSinkInputs(JSON.stringify([
            raw(81, {'application.name': 'Firefox', 'media.name': 'Vídeo - YouTube', 'application.process.id': '19001',
                'application.process.binary': 'firefox', 'pipewire.snap.id': 'firefox'}),
            raw(90, {'application.name': 'Jogo', 'media.role': 'Game'}, {corked: true}),
        ]));
        assertEq(list.length, 2);
        assertEq([list[0].index, list[0].app, list[0].title, list[0].pid, list[0].binary, list[0].appId], [81, 'Firefox', 'Vídeo - YouTube', 19001, 'firefox', 'firefox']);
        assertEq([list[1].corked, list[1].role], [true, 'game']);
    },
    'streams: JSON inválido vira lista vazia': () => {
        assertEq(parseSinkInputs('nada'), []);
        assertEq(parseSinkInputs('{}'), []);
    },
    'streams: pausados, mudos e sons do sistema ficam de fora': () => {
        const out = candidateStreams([
            st({index: 1}), st({index: 2, corked: true}), st({index: 3, muted: true}),
            st({index: 4, role: 'event'}), st({index: 5, binary: 'gnome-shell'}), st({index: 6, role: 'music'}),
        ]);
        assertEq(out.map(s => s.index), [1, 6]);
    },
    'streams: nome genérico mostra só o app': () => {
        assertEq(streamTitle(st({app: 'Steam', title: 'Playback'})), '');
        assertEq(streamLabel(st({app: 'Steam', title: 'Playback'})), 'Steam');
        assertEq(streamLabel(st({app: 'Spotify', title: 'Spotify'})), 'Spotify');
        assertEq(streamLabel(st({app: 'Firefox', title: 'Aula 3 - Curso'})), 'Aula 3 - Curso · Firefox');
        assertEq(streamLabel(st({binary: 'mpv', title: ''})), 'mpv');
    },
    'streams: mesmo app por pid ou por nome': () => {
        assert(sameApp(st({pid: 10}), pl({pid: 10})), 'pid');
        assert(sameApp(st({app: 'Firefox', binary: 'firefox'}), pl({identity: 'Mozilla Firefox', busName: 'org.mpris.MediaPlayer2.firefox.instance_1_7'})), 'firefox');
        assert(sameApp(st({app: 'Google Chrome', binary: 'chrome'}), pl({identity: 'Google Chrome', busName: 'org.mpris.MediaPlayer2.chromium.instance9'})), 'chrome');
        assert(!sameApp(st({app: 'Steam', binary: 'steam'}), pl({identity: 'Spotify', busName: 'org.mpris.MediaPlayer2.spotify'})), 'apps diferentes');
    },
    'streams: o som do player MPRIS não aparece duas vezes': () => {
        const yt = st({index: 1, app: 'Firefox', binary: 'firefox', title: 'Vídeo legal - YouTube'});
        const game = st({index: 2, app: 'Firefox', binary: 'firefox', title: 'Jogo online'});
        const ff = pl({identity: 'Mozilla Firefox', busName: 'org.mpris.MediaPlayer2.firefox.instance_1_1', title: 'Vídeo legal'});
        assert(coveredByPlayer(yt, [yt, game], [ff]), 'mesmo título');
        assert(!coveredByPlayer(game, [yt, game], [ff]), 'outra aba do mesmo navegador aparece');
        const spotify = st({index: 3, app: 'Spotify', binary: 'spotify', title: 'Spotify'});
        assert(coveredByPlayer(spotify, [spotify], [pl({identity: 'Spotify', busName: 'org.mpris.MediaPlayer2.spotify', title: 'Música'})]), 'único stream do app');
    },
    'streams: player pausado não esconde o som do app': () => {
        const s = st({app: 'Firefox', binary: 'firefox', title: 'Jogo'});
        assert(!coveredByPlayer(s, [s], [pl({identity: 'Mozilla Firefox', playing: false})]));
    },
    'streams: pico de amostras de 8 bits': () => {
        assertEq(peakU8(new Uint8Array([128, 128, 128])), 0);
        assertEq(peakU8(new Uint8Array([128, 192, 64])), 0.5);
        assertEq(peakU8(new Uint8Array([])), 0);
    },
    'streams: um clique não conta como tocando; silêncio longo para': () => {
        let s = feedPeak(null, 0.5);
        assert(!s.playing, 'um pico só');
        s = feedPeak(s, 0);
        s = feedPeak(s, 0);
        assert(!s.playing, 'beep isolado');
        s = feedPeak(s, 0.3);
        s = feedPeak(s, 0.3);
        assert(s.playing, 'som contínuo');
        for (let i = 0; i < 5; i++)
            s = feedPeak(s, 0);
        assert(s.playing, 'pausa curta mantém');
        s = feedPeak(s, 0);
        assert(!s.playing, 'silêncio longo para');
    },
};
