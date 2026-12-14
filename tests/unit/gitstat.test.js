import {assertEq} from './assert.js';
import {diffSummary, finishSubtitle, gitDiffCommand, parseShortstat, terminalArgv} from '../../extension/lib/gitstat.js';

export const tests = {
    'diff: arquivos, inserções e remoções': () =>
        assertEq(parseShortstat(' 4 files changed, 120 insertions(+), 30 deletions(-)\n'), {files: 4, insertions: 120, deletions: 30}),
    'diff: só inserções': () =>
        assertEq(parseShortstat(' 1 file changed, 2 insertions(+)'), {files: 1, insertions: 2, deletions: 0}),
    'diff: só remoções': () =>
        assertEq(parseShortstat(' 2 files changed, 7 deletions(-)'), {files: 2, insertions: 0, deletions: 7}),
    'diff: git em português também funciona': () =>
        assertEq(parseShortstat(' 3 arquivos alterados, 10 inserções(+), 1 remoção(-)'), {files: 3, insertions: 10, deletions: 1}),
    'diff: sem mudanças ou fora de um repositório': () => {
        assertEq(parseShortstat(''), null);
        assertEq(parseShortstat(null), null);
        assertEq(parseShortstat('fatal: not a git repository'), null);
    },
    'diff: resumo no singular e no plural': () => {
        assertEq(diffSummary({files: 4, insertions: 120, deletions: 30}), '4 arquivos (+120 −30)');
        assertEq(diffSummary({files: 1, insertions: 0, deletions: 3}), '1 arquivo (+0 −3)');
    },
    'diff: subtítulo do aviso': () => {
        assertEq(finishSubtitle({files: 4, insertions: 120, deletions: 30}, 'ilha', 12), 'Terminou · 4 arquivos (+120 −30) · ilha');
        assertEq(finishSubtitle(null, 'ilha', 12), 'ilha · 12 min');
        assertEq(finishSubtitle(null, 'ilha', 0), 'ilha');
    },
    'diff: terminal recebe o comando sem passar por shell': () => {
        const cmd = gitDiffCommand('/tmp/a b');
        // the repo's own config cannot run code (fsmonitor hook, custom pager)
        assertEq(cmd, ['git', '-c', 'core.fsmonitor=false', '-c', 'core.pager=less -R', '-C', '/tmp/a b', '--paginate', 'diff']);
        assertEq(terminalArgv('x-terminal-emulator', cmd), ['x-terminal-emulator', '-e', ...cmd]);
        assertEq(terminalArgv('gnome-terminal', cmd), ['gnome-terminal', '--', ...cmd]);
        assertEq(terminalArgv('kgx', cmd), ['kgx', '--', ...cmd]);
        assertEq(terminalArgv('ptyxis', cmd), ['ptyxis', '--new-window', '--', ...cmd]);
    },
};
