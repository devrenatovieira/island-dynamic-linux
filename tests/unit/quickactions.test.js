import {assertEq} from './assert.js';
import {DEFAULT_ACTION_ICON, addAction, normalizeActions, removeAction} from '../../extension/lib/quickactions.js';

export const tests = {
    'ações válidas, com ícone padrão': () => {
        assertEq(normalizeActions([['  Terminal ', ' kgx ', ''], ['VPN', 'nmcli c up vpn', 'network-vpn-symbolic']]), [
            {name: 'Terminal', command: 'kgx', icon: DEFAULT_ACTION_ICON},
            {name: 'VPN', command: 'nmcli c up vpn', icon: 'network-vpn-symbolic'},
        ]);
    },
    'sem nome ou sem comando fica de fora': () => {
        assertEq(normalizeActions([['', 'ls', ''], ['Nada', '   ', ''], 'lixo', null]), []);
        assertEq(normalizeActions(null), []);
    },
    'adicionar e remover não mexem na lista original': () => {
        const list = [['A', 'a', '']];
        assertEq(addAction(list, {name: ' B ', command: ' b ', icon: ' x '}), [['A', 'a', ''], ['B', 'b', 'x']]);
        assertEq(addAction(list, {name: 'C', command: ' '}), null);
        assertEq(removeAction([['A', 'a', ''], ['B', 'b', '']], 0), [['B', 'b', '']]);
        assertEq(list.length, 1);
    },
};
