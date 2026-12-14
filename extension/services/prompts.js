// SPDX-License-Identifier: GPL-3.0-or-later
// Answer AI agents from the island: permission requests (allow / always /
// deny) and multiple-choice questions.
//
// Protocol (see tools/island-agent --ask), all under
// $XDG_RUNTIME_DIR/island-dynamic-linux/:
//   prompts/<id>.json    written by the hook, which then waits
//   responses/<id>.json  written here when the user clicks
//   island.pid           present while the island runs; without it the hook
//                        steps aside at once and the agent asks in its terminal
// The hook removes its prompt when it finishes, times out or the agent moves
// on, and the island drops the matching toast.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {_, fmt} from '../lib/i18n.js';
import {queueLabel} from '../lib/promptqueue.js';
import {focusProcessWindow, listDir, readText} from '../lib/utils.js';
import {TOOLS} from './ai.js';

const BASE = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'island-dynamic-linux']);
const PROMPTS = GLib.build_filenamev([BASE, 'prompts']);
const RESPONSES = GLib.build_filenamev([BASE, 'responses']);
const PIDFILE = GLib.build_filenamev([BASE, 'island.pid']);

const encoder = new TextEncoder();

const TOOL_VERB = {
    Bash: _('executar um comando'),
    Edit: _('editar um arquivo'),
    MultiEdit: _('editar um arquivo'),
    Write: _('criar um arquivo'),
    NotebookEdit: _('editar um notebook'),
    Read: _('ler um arquivo'),
    WebFetch: _('acessar uma página'),
    WebSearch: _('pesquisar na web'),
    Task: _('iniciar um subagente'),
    Agent: _('iniciar um subagente'),
};

function basename(p) {
    return (p ?? '').replace(/\/+$/, '').split('/').pop() || '';
}

/** A short, readable summary of what the tool wants to do. */
function describe(toolName, input = {}) {
    if (!input || typeof input !== 'object')
        return '';
    if (input.command)
        return `$ ${input.command}`;
    if (input.file_path)
        return input.file_path + (input.old_string ? `\n− ${String(input.old_string).split('\n')[0]}\n+ ${String(input.new_string ?? '').split('\n')[0]}` : '');
    if (input.url)
        return input.url;
    if (input.query)
        return input.query;
    if (input.description)
        return input.description;
    if (input.prompt)
        return input.prompt;
    const json = JSON.stringify(input);
    return json.length > 2 ? json : toolName;
}

function writeAtomic(path, text) {
    const tmp = `${path}.tmp`;
    GLib.file_set_contents(tmp, encoder.encode(text));
    Gio.File.new_for_path(tmp).move(Gio.File.new_for_path(path), Gio.FileCopyFlags.OVERWRITE, null, null);
}

export class PromptService {
    constructor(island, settings) {
        this._island = island;
        this._settings = settings;
        this._known = new Map(); // id -> prompt
        this._cancellable = new Gio.Cancellable();
        for (const dir of [PROMPTS, RESPONSES])
            GLib.mkdir_with_parents(dir, 0o700);
        // tell hooks someone is listening
        writeAtomic(PIDFILE, String(new Gio.Credentials().get_unix_pid()));

        this._monitor = Gio.File.new_for_path(PROMPTS).monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
        this._monitor.set_rate_limit(100);
        this._monitor.connect('changed', () => this._scanSoon());
        // safety net for missed events and dead hooks
        this._pollId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 2, () => {
            this._scan();
            return GLib.SOURCE_CONTINUE;
        });
        this._scan();
    }

    get pending() {
        return [...this._known.values()];
    }

    _scanSoon() {
        if (this._soonId)
            return;
        this._soonId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 60, () => {
            this._soonId = 0;
            this._scan();
            return GLib.SOURCE_REMOVE;
        });
    }

    async _scan() {
        if (this._scanning)
            return;
        this._scanning = true;
        try {
            const seen = new Set();
            for (const f of await listDir(PROMPTS, this._cancellable)) {
                if (!f.name.endsWith('.json'))
                    continue;
                const id = f.name.slice(0, -5);
                seen.add(id);
                if (this._known.has(id))
                    continue;
                let p;
                try {
                    // eslint-disable-next-line no-await-in-loop
                    p = JSON.parse(await readText(f.path, this._cancellable));
                } catch {
                    continue; // half written; next scan
                }
                if (p.pid && !GLib.file_test(`/proc/${p.pid}`, GLib.FileTest.EXISTS)) {
                    this._delete(f.path);
                    continue;
                }
                p.id = id;
                this._known.set(id, p);
                this._present(p);
            }
            for (const [id, p] of this._known) {
                const dead = p.pid && !GLib.file_test(`/proc/${p.pid}`, GLib.FileTest.EXISTS);
                if (!seen.has(id) || dead)
                    this._forget(id, dead);
            }
        } catch (e) {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                console.warn(`[ilha] prompts: ${e.message}`);
        } finally {
            this._scanning = false;
        }
    }

    _forget(id, deleteFile = false) {
        const p = this._known.get(id);
        this._known.delete(id);
        for (const tid of p?._toastIds ?? [])
            this._island.removeToast(tid);
        if (deleteFile)
            this._delete(GLib.build_filenamev([PROMPTS, `${id}.json`]));
        this._syncQueue();
    }

    /** Several requests waiting: each toast says "1 de N"; the next shows once one is answered. */
    _syncQueue() {
        const pending = [...this._known.values()];
        pending.forEach((p, i) => {
            const t = p._toast;
            if (!t)
                return;
            const subtitle = [t._baseSubtitle, queueLabel(i, pending.length)].filter(Boolean).join(' · ');
            if (subtitle === t.subtitle)
                return;
            t.subtitle = subtitle;
            this._island.refreshToast(t);
        });
    }

    _delete(path) {
        Gio.File.new_for_path(path).delete_async(GLib.PRIORITY_LOW, null, null);
    }

    _respond(p, response) {
        if (!this._known.has(p.id))
            return;
        try {
            writeAtomic(GLib.build_filenamev([RESPONSES, `${p.id}.json`]), JSON.stringify(response));
        } catch (e) {
            console.warn(`[ilha] resposta: ${e.message}`);
        }
        this._forget(p.id);
    }

    _toTerminal(p) {
        this._respond(p, {decision: 'terminal'});
        if (p.agent_pid)
            focusProcessWindow(p.agent_pid);
    }

    _present(p) {
        p._toastIds = [];
        try {
            global.display.get_sound_player().play_from_theme('dialog-question', _('Pergunta do agente'), null);
        } catch {}
        if (p.kind === 'question' && Array.isArray(p.questions) && p.questions.length)
            this._askQuestion(p, 0, {});
        else
            this._askPermission(p);
        this._syncQueue();
    }

    /** Show `t` for prompt `p`, remembering it so the queue position can be added later. */
    _show(p, t) {
        t._baseSubtitle = t.subtitle;
        p._toast = t;
        this._island.toast(t);
    }

    _who(p) {
        const tool = TOOLS[p.tool] ?? TOOLS.other;
        const where = p.session_title || basename(p.cwd);
        return {tool, name: tool.name, where};
    }

    _askPermission(p) {
        const {tool, name, where} = this._who(p);
        const verb = TOOL_VERB[p.tool_name] ?? fmt(_('usar {tool}'), {tool: p.tool_name ?? _('uma ferramenta')});
        const id = `prompt-${p.id}`;
        p._toastIds.push(id);
        const actions = [
            {label: _('Permitir'), style: 'primary', onClick: () => this._respond(p, {decision: 'allow'})},
        ];
        if (p.can_always)
            actions.push({label: _('Sempre'), onClick: () => this._respond(p, {decision: 'always'})});
        actions.push({label: _('Negar'), style: 'danger', onClick: () => this._respond(p, {decision: 'deny'})});
        actions.push({label: _('Terminal'), onClick: () => this._toTerminal(p)});
        this._show(p, {
            id,
            kind: 'banner',
            sticky: true,
            icon: 'dialog-question-symbolic',
            accent: tool.color,
            title: fmt(_('{agent} quer {action}'), {agent: name, action: verb}),
            subtitle: where ? fmt(_('em {place}'), {place: where}) : '',
            detail: describe(p.tool_name, p.tool_input).slice(0, 600),
            actions,
            onClose: () => this._toTerminal(p),
            tab: 'ai',
        });
    }

    _askQuestion(p, index, answers) {
        const q = p.questions[index];
        const {tool, name, where} = this._who(p);
        const id = `prompt-${p.id}-${index}`;
        p._toastIds.push(id);
        const total = p.questions.length;
        const next = picked => {
            answers[q.question] = picked.join(', ');
            if (index + 1 < total) {
                // keep the hook waiting and move to the next question
                GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                    if (!this._known.has(p.id))
                        return GLib.SOURCE_REMOVE; // answered elsewhere meanwhile
                    this._askQuestion(p, index + 1, answers);
                    this._syncQueue();
                    return GLib.SOURCE_REMOVE;
                });
            } else {
                this._respond(p, {decision: 'answer', answers});
            }
            return false;
        };
        this._show(p, {
            id,
            kind: 'banner',
            sticky: true,
            icon: 'dialog-question-symbolic',
            accent: tool.color,
            title: q.question,
            subtitle: `${name}${where ? ` · ${where}` : ''}${total > 1 ? ` · ${index + 1}/${total}` : ''}${q.multiSelect ? ` · ${_('várias opções')}` : ''}`,
            choices: {
                options: (q.options ?? []).map(o => ({label: o.label, description: o.description})),
                multi: Boolean(q.multiSelect),
                onSubmit: next,
            },
            actions: [{label: _('Responder no terminal'), onClick: () => this._toTerminal(p)}],
            onClose: () => this._toTerminal(p),
            tab: 'ai',
        });
    }

    destroy() {
        this._cancellable.cancel();
        if (this._pollId)
            GLib.source_remove(this._pollId);
        if (this._soonId)
            GLib.source_remove(this._soonId);
        this._monitor?.cancel();
        for (const id of [...this._known.keys()])
            this._forget(id);
        // hooks still waiting see the island is gone and step aside
        try {
            Gio.File.new_for_path(PIDFILE).delete(null);
        } catch {}
    }
}
