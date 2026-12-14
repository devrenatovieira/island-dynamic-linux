import {assert, assertEq} from './assert.js';
import {MAX_ITEMS, isSecret, isTerminal, parseCopiedFiles, previewText, pushItem} from '../../extension/lib/cliphistory.js';

const t = (text) => ({kind: 'text', key: `t:${text}`, text});

export const tests = {
    'no máximo 7 itens': () => {
        let items = [];
        for (let i = 0; i < 10; i++)
            items = pushItem(items, t(`item ${i}`));
        assertEq(MAX_ITEMS, 7);
        assertEq(items.length, 7);
        assertEq(items[0].text, 'item 9');
        assertEq(items[6].text, 'item 3');
    },
    'copiar de novo sobe o item em vez de duplicar': () => {
        let items = [t('a'), t('b'), t('c')];
        items = pushItem(items, t('c'));
        assertEq(items.map(i => i.text), ['c', 'a', 'b']);
    },
    'não altera a lista original': () => {
        const items = [t('a')];
        pushItem(items, t('b'));
        assertEq(items.length, 1);
    },
    'senhas de gerenciador são ignoradas': () => {
        assert(isSecret(['text/plain', 'x-kde-passwordManagerHint']));
        assert(isSecret(['application/x-kde-passwordManagerHint']));
        assert(!isSecret(['text/plain;charset=utf-8', 'UTF8_STRING']));
        assert(!isSecret(null));
    },
    'arquivos copiados no Nautilus': () => {
        assertEq(parseCopiedFiles('copy\nfile:///home/u/a.txt\nfile:///home/u/b%20c.png'),
            {action: 'copy', uris: ['file:///home/u/a.txt', 'file:///home/u/b%20c.png']});
        assertEq(parseCopiedFiles('cut\nfile:///x\n'), {action: 'cut', uris: ['file:///x']});
        assertEq(parseCopiedFiles('texto qualquer'), null);
        assertEq(parseCopiedFiles(''), null);
    },
    'prévia junta espaços e corta': () => {
        assertEq(previewText('  olá\n\n   mundo\t!  '), 'olá mundo !');
        assertEq(previewText('a'.repeat(300), 10), `${'a'.repeat(10)}…`);
    },
    'terminais recebem Ctrl+Shift+V': () => {
        for (const c of ['gnome-terminal-server', 'org.gnome.Console', 'kgx', 'org.gnome.Ptyxis', 'kitty', 'Alacritty', 'org.wezfurlong.wezterm', 'com.mitchellh.ghostty', 'konsole', 'XTerm', 'foot', 'Tilix', 'terminator'])
            assert(isTerminal(c), c);
        for (const c of ['firefox', 'org.gnome.TextEditor', 'code', 'app.drey.Warp', 'org.gnome.Calculator', 'Footnote', null, ''])
            assert(!isTerminal(c), String(c));
    },
};
