import {assertEq} from './assert.js';
import {siteOf, skipMode} from '../../extension/lib/web.js';

export const tests = {
    'site: youtube sem www': () =>
        assertEq(siteOf('https://www.youtube.com/watch?v=abc'), {host: 'youtube.com', origin: 'https://www.youtube.com'}),
    'site: http com porta': () =>
        assertEq(siteOf('http://localhost:8080/v.mp4'), {host: 'localhost:8080', origin: 'http://localhost:8080'}),
    'site: arquivo local não é site': () => assertEq(siteOf('file:///home/a/musica.mp3'), null),
    'site: vazio/lixo': () => {
        assertEq(siteOf(''), null);
        assertEq(siteOf('não é url'), null);
        assertEq(siteOf(undefined), null);
    },
    'pular: player com próxima/anterior usa faixas': () =>
        assertEq(skipMode({canNext: true, canPrevious: false, canSeek: true}), 'track'),
    'pular: vídeo da web sem próxima mas com barra usa ±10 s': () =>
        assertEq(skipMode({canNext: false, canPrevious: false, canSeek: true}), 'seek'),
    'pular: nada disponível': () =>
        assertEq(skipMode({canNext: false, canPrevious: false, canSeek: false}), 'none'),
    'pulo de 10 s desligado pelo usuário: botões sem ação': () =>
        assertEq(skipMode({canNext: false, canPrevious: false, canSeek: true}, {seek: false}), 'none'),
    'pulo desligado não afeta faixas': () =>
        assertEq(skipMode({canNext: true, canPrevious: true, canSeek: true}, {seek: false}), 'track'),
};
