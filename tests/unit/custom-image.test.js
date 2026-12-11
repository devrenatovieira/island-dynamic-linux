import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {assert, assertEq} from './assert.js';
import {copyCustomImage} from '../../extension/lib/profile.js';

function tmpdir() {
    return GLib.dir_make_tmp('dil-test-XXXXXX');
}

function write(path, text) {
    GLib.file_set_contents(path, text);
    return Gio.File.new_for_path(path);
}

function list(dir) {
    const out = [];
    const en = Gio.File.new_for_path(dir).enumerate_children('standard::name', 0, null);
    for (let i; (i = en.next_file(null));)
        out.push(i.get_name());
    return out.sort();
}

export const tests = {
    'imagem própria: copia para a pasta de dados com extensão certa': () => {
        const src = tmpdir(), data = tmpdir();
        const path = copyCustomImage(write(`${src}/Foto.SVG`, '<svg/>'), data);
        assert(path.startsWith(`${data}/island-dynamic-linux/character-`), path);
        assert(path.endsWith('.svg'), path);
        assertEq(new TextDecoder().decode(GLib.file_get_contents(path)[1]), '<svg/>');
    },
    'imagem própria: nova escolha substitui a anterior e muda o caminho': () => {
        const src = tmpdir(), data = tmpdir();
        const a = copyCustomImage(write(`${src}/a.png`, 'A'), data);
        const b = copyCustomImage(write(`${src}/b.png`, 'B'), data);
        assert(a !== b, 'mesmo caminho: o Shell não perceberia a troca');
        assertEq(list(`${data}/island-dynamic-linux`), [GLib.path_get_basename(b)]);
    },
    'imagem própria: escolher de novo a cópia já guardada não a perde': () => {
        const src = tmpdir(), data = tmpdir();
        const first = copyCustomImage(write(`${src}/a.png`, 'A'), data);
        const again = copyCustomImage(Gio.File.new_for_path(first), data);
        assertEq(new TextDecoder().decode(GLib.file_get_contents(again)[1]), 'A');
        assertEq(list(`${data}/island-dynamic-linux`).length, 1);
    },
    'imagem própria: cópia que falha mantém a imagem atual': () => {
        const src = tmpdir(), data = tmpdir();
        const first = copyCustomImage(write(`${src}/a.png`, 'A'), data);
        let threw = false;
        try {
            copyCustomImage(Gio.File.new_for_path(`${src}/nao-existe.png`), data);
        } catch {
            threw = true;
        }
        assert(threw, 'deveria avisar que a cópia falhou');
        assert(GLib.file_test(first, GLib.FileTest.EXISTS), 'imagem atual foi apagada');
    },
};
