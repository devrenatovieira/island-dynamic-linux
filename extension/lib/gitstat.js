// SPDX-License-Identifier: GPL-3.0-or-later
// What an AI session changed, from `git diff --shortstat`, and how to open a
// terminal on the diff. Pure, so plain gjs can test it.

import {_, fmt, ngettext} from './i18n.js';

/**
 * Parse `git diff --shortstat` output. Locale agnostic: the first number is
 * the file count, the one before "(+)" the insertions, before "(-)" the
 * deletions ("4 files changed, 120 insertions(+), 30 deletions(-)").
 *
 * @param {string} text
 * @returns {?{files: number, insertions: number, deletions: number}} null when nothing changed
 */
export function parseShortstat(text) {
    const line = String(text ?? '').split('\n').find(l => /\d/.test(l));
    if (!line)
        return null;
    const parts = line.split(',');
    const files = Number(/(\d+)/.exec(parts[0])?.[1] ?? NaN);
    if (!Number.isFinite(files) || files <= 0)
        return null;
    const count = marker => {
        const part = parts.find(p => p.includes(marker));
        return part ? Number(/(\d+)/.exec(part)?.[1] ?? 0) : 0;
    };
    return {files, insertions: count('(+)'), deletions: count('(-)')};
}

/** "4 arquivos (+120 −30)" */
export function diffSummary(stat) {
    return fmt(ngettext('{n} arquivo (+{added} −{removed})', '{n} arquivos (+{added} −{removed})', stat.files),
        {n: stat.files, added: stat.insertions, removed: stat.deletions});
}

/** Subtitle of the finish toast: "Terminou · 4 arquivos (+120 −30) · projeto". */
export function finishSubtitle(stat, title, mins) {
    const parts = [];
    if (stat)
        parts.push(fmt(_('Terminou · {diff}'), {diff: diffSummary(stat)}));
    if (title)
        parts.push(title);
    if (!stat && mins >= 1)
        parts.push(`${mins} min`);
    return parts.join(' · ');
}

/** Terminals tried in order to show the diff (the system default first). */
export const TERMINALS = ['x-terminal-emulator', 'gnome-terminal', 'kgx', 'ptyxis'];

/**
 * argv that opens `terminal` running `command` (an argv, never a shell string).
 * @param {string} terminal one of TERMINALS
 * @param {string[]} command
 * @returns {string[]}
 */
export function terminalArgv(terminal, command) {
    switch (terminal) {
    case 'x-terminal-emulator':
        return [terminal, '-e', ...command];
    case 'ptyxis':
        return [terminal, '--new-window', '--', ...command];
    default: // gnome-terminal, kgx
        return [terminal, '--', ...command];
    }
}

/** `git diff` in `dir` through the pager, so the terminal stays open until q. */
export function gitDiffCommand(dir) {
    // a repo's own config must not run code here (fsmonitor hook, custom pager)
    return ['git', '-c', 'core.fsmonitor=false', '-c', 'core.pager=less -R', '-C', dir, '--paginate', 'diff'];
}
