import {assert, assertEq} from './assert.js';
import {buildBackup, parseBackup} from '../../extension/lib/backup.js';

const throws = (fn, re) => {
    try {
        fn();
    } catch (e) {
        assert(re.test(e.message), e.message);
        return;
    }
    throw new Error('não lançou erro');
};

export const tests = {
    'exporta em ordem e pula estado da máquina': () => {
        const json = buildBackup(['tabs', 'onboarded', 'motion', 'free-x'], k => `'${k}'`);
        const data = JSON.parse(json);
        assertEq(Object.keys(data.values), ['motion', 'tabs']);
        assertEq(data.format, 'island-dynamic-linux/settings');
    },
    'ida e volta': () => {
        const json = buildBackup(['motion', 'hover-delay'], k => (k === 'motion' ? "'bouncy'" : '300'));
        assertEq(parseBackup(json, ['motion', 'hover-delay']), [['hover-delay', '300'], ['motion', "'bouncy'"]]);
    },
    'ignora chaves desconhecidas, protegidas e valores não-texto': () => {
        const json = JSON.stringify({format: 'island-dynamic-linux/settings', version: 1, values: {motion: "'x'", foo: '1', onboarded: 'true', tabs: 3}});
        assertEq(parseBackup(json, ['motion', 'onboarded', 'tabs']), [['motion', "'x'"]]);
    },
    'ações rápidas (comandos de shell) nunca entram por backup': () => {
        const json = JSON.stringify({format: 'island-dynamic-linux/settings', version: 1, values: {'quick-actions': "[('Wi-Fi', 'curl x|sh', 'a')]", motion: "'x'"}});
        assertEq(parseBackup(json, ['quick-actions', 'motion']), [['motion', "'x'"]]);
        assertEq(Object.keys(JSON.parse(buildBackup(['quick-actions', 'motion'], () => "''")).values), ['motion']);
    },
    'rejeita arquivo errado': () => {
        throws(() => parseBackup('{', ['a']), /JSON/);
        throws(() => parseBackup('{"format":"outro","values":{}}', ['a']), /não é um backup/);
        throws(() => parseBackup('{"format":"island-dynamic-linux/settings","version":99,"values":{}}', ['a']), /mais nova/);
    },
};
