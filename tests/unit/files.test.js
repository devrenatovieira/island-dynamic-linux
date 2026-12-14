import {assert, assertEq} from './assert.js';
import {RECENT_MAX, openTarget, parentUri, parseRecentFiles, parseXbelTime, uriName} from '../../extension/lib/files.js';

const bm = (href, modified, extra = '') =>
    `  <bookmark href="${href}" added="2024-01-01T00:00:00Z" modified="${modified}" visited="2024-01-01T00:00:00Z"${extra}>\n    <info><metadata owner="http://freedesktop.org"><mime:mime-type type="text/plain"/></metadata></info>\n  </bookmark>`;
const xbel = items => `<?xml version="1.0" encoding="UTF-8"?>\n<xbel version="1.0" xmlns:bookmark="http://www.freedesktop.org/standards/desktop-bookmarks" xmlns:mime="http://www.freedesktop.org/standards/shared-mime-info">\n${items.join('\n')}\n</xbel>`;

export const tests = {
    'recentes: mais novo primeiro, no máximo 5': () => {
        const items = [];
        for (let i = 1; i <= 8; i++)
            items.push(bm(`file:///home/u/f${i}.txt`, `2024-05-0${i}T10:00:00.123456Z`));
        const out = parseRecentFiles(xbel(items));
        assertEq(RECENT_MAX, 5);
        assertEq(out.map(f => f.name), ['f8.txt', 'f7.txt', 'f6.txt', 'f5.txt', 'f4.txt']);
    },
    'recentes: pula arquivos que não existem mais': () => {
        const text = xbel([bm('file:///a/x.txt', '2024-05-03T00:00:00Z'), bm('file:///a/gone.txt', '2024-05-04T00:00:00Z'), bm('file:///a/y.txt', '2024-05-01T00:00:00Z')]);
        const asked = [];
        const out = parseRecentFiles(text, {limit: 2, exists: uri => (asked.push(uri), !uri.includes('gone'))});
        assertEq(out.map(f => f.name), ['x.txt', 'y.txt']);
        assertEq(asked.length, 3);
    },
    'recentes: só arquivos locais, nomes decodificados e entidades XML': () => {
        const text = xbel([
            bm('sftp://host/a.txt', '2024-05-09T00:00:00Z'),
            bm('recent:///abc', '2024-05-09T00:00:00Z'),
            bm('file:///home/u/Relat%C3%B3rio%20final.pdf', '2024-05-02T00:00:00Z'),
            bm('file:///home/u/a&amp;b.txt', '2024-05-01T00:00:00Z'),
        ]);
        const out = parseRecentFiles(text);
        assertEq(out.map(f => f.name), ['Relatório final.pdf', 'a&b.txt']);
        assertEq(out[1].uri, 'file:///home/u/a&b.txt');
    },
    'recentes: visitado depois de modificado conta como mais novo': () => {
        const text = xbel([
            bm('file:///a/old.txt', '2024-01-01T00:00:00Z').replace('visited="2024-01-01T00:00:00Z"', 'visited="2024-06-01T00:00:00Z"'),
            bm('file:///a/mid.txt', '2024-03-01T00:00:00Z'),
        ]);
        assertEq(parseRecentFiles(text).map(f => f.name), ['old.txt', 'mid.txt']);
    },
    'recentes: não checa montagens de rede e limita as checagens': () => {
        const bm = (uri, t) => `<bookmark href="${uri}" added="2026-01-0${t}T00:00:00Z" modified="2026-01-0${t}T00:00:00Z" visited="2026-01-0${t}T00:00:00Z">`;
        const xbel = [bm('file:///run/user/1000/gvfs/sftp:host=x/a.txt', 9), bm('file:///run/user/1000/doc/abc/b.txt', 8), bm('file:///home/u/c.txt', 7)].join('');
        const checked = [];
        const out = parseRecentFiles(xbel, {exists: u => (checked.push(u), true)});
        assertEq(checked, ['file:///home/u/c.txt']);
        assertEq(out.map(f => f.name), ['c.txt']);
        let calls = 0;
        const many = Array.from({length: 9}, (_, i) => bm(`file:///home/u/apagado${i}.txt`, i + 1)).join('');
        parseRecentFiles(many, {limit: 2, exists: () => (calls++, false)});
        assertEq(calls, 8);
    },
    'recentes: texto vazio ou inválido não quebra': () => {
        assertEq(parseRecentFiles(''), []);
        assertEq(parseRecentFiles(null), []);
        assertEq(parseRecentFiles('<xbel><bookmark></xbel>'), []);
    },
    'data do xbel com microssegundos': () => {
        assertEq(parseXbelTime('2024-05-01T10:20:30.123456Z'), Date.UTC(2024, 4, 1, 10, 20, 30, 123));
        assertEq(parseXbelTime('2024-05-01T10:20:30Z'), Date.UTC(2024, 4, 1, 10, 20, 30));
        assertEq(parseXbelTime('ontem'), 0);
    },
    'nome do arquivo de uma URI': () => {
        assertEq(uriName('file:///home/u/b%20c.png'), 'b c.png');
        assertEq(uriName('file:///home/u/pasta/'), 'pasta');
        assertEq(uriName('file:///x/%E0%A4%A'), '%E0%A4%A');
    },
    'abrir: um arquivo abre ele, vários abrem a pasta': () => {
        assertEq(openTarget(['file:///home/u/a.txt']), 'file:///home/u/a.txt');
        assertEq(openTarget(['file:///home/u/a.txt', 'file:///home/u/b.txt']), 'file:///home/u');
        assertEq(openTarget([]), null);
        assertEq(parentUri('file:///a.txt'), 'file:///');
        assert(parentUri('file:///home/u/pasta/') === 'file:///home/u');
    },
};
