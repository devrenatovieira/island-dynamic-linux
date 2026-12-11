import {assertEq} from './assert.js';
import {FAVICON_MAX, isFaviconImage, siteOf, skipMode} from '../../extension/lib/web.js';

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
    'favicon: ICO, PNG, GIF, JPEG, SVG e WebP são imagens': () => {
        const b = t => [...t].map(c => c.charCodeAt(0));
        assertEq(isFaviconImage([0, 0, 1, 0, 1, 0]), true);
        assertEq(isFaviconImage([0x89, 0x50, 0x4e, 0x47, 13, 10]), true);
        assertEq(isFaviconImage(b('GIF89a')), true);
        assertEq(isFaviconImage([0xff, 0xd8, 0xff, 0xe0]), true);
        assertEq(isFaviconImage(b('<?xml version="1.0"?><svg')), true);
        assertEq(isFaviconImage(b('  <svg xmlns')), true);
        assertEq(isFaviconImage(b('RIFF\0\0\0\0WEBP')), true);
    },
    'favicon: página HTML (soft 404) não é imagem': () => {
        const b = t => [...t].map(c => c.charCodeAt(0));
        assertEq(isFaviconImage(b('<!DOCTYPE html><html>')), false);
        assertEq(isFaviconImage(b('<html><head>')), false);
        assertEq(isFaviconImage([]), false);
    },
    'favicon: grande demais é recusado': () =>
        assertEq(isFaviconImage([0x89, 0x50, 0x4e, 0x47], FAVICON_MAX + 1), false),
};
