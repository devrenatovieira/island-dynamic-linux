// SPDX-License-Identifier: GPL-3.0-or-later
// AI agents on this machine: what is running, what is working, what needs
// you, and how many tokens went through today.
//
// Live state comes from three places, none of which needs configuration:
//   1. Claude Code writes ~/.claude/sessions/<pid>.json with a status field.
//   2. Any tool can report through `island-agent` (tools/island-agent), which
//      writes $XDG_RUNTIME_DIR/island-dynamic-linux/agents/<id>.json.
//   3. A light /proc scan recognises other agent CLIs (Codex, Gemini, Aider,
//      OpenCode, Ollama...). Codex is "working" while its rollout file grows.
// Usage is aggregated by helpers/ai_usage.py in a subprocess.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import {pickAgent, ROTATE_SEC, rotationOrder} from '../lib/agentrotation.js';
import {usageBadge} from '../lib/countdown.js';
import {finishSubtitle, gitDiffCommand, parseShortstat, TERMINALS, terminalArgv} from '../lib/gitstat.js';
import {alertText, usageAlerts} from '../lib/usagealerts.js';
import {_, fmt, ngettext} from '../lib/i18n.js';
import {focusProcessWindow, label, listDir, readText, readTextSync, spawnCapture, spawnDetached} from '../lib/utils.js';
import {PulseDot, Sparkle, Spinner} from '../lib/widgets.js';

export const TOOLS = {
    claude: {name: 'Claude', color: '#d97757'},
    codex: {name: 'Codex', color: '#10a37f'},
    gemini: {name: 'Gemini', color: '#4f8df7'},
    aider: {name: 'Aider', color: '#3ccf5a'},
    opencode: {name: 'OpenCode', color: '#f5a742'},
    ollama: {name: 'Ollama', color: '#e5e5ea'},
    cursor: {name: 'Cursor', color: '#8c8cff'},
    copilot: {name: 'Copilot', color: '#a371f7'},
    goose: {name: 'Goose', color: '#c7c7cc'},
    qwen: {name: 'Qwen', color: '#7b6cff'},
    other: {name: _('IA'), color: '#bf5af2'},
};

// executable / script names -> tool id
const PROCESS_MATCH = [
    [/(^|\/)codex$/, 'codex'],
    [/(^|\/)gemini(\.js)?$/, 'gemini'],
    [/(^|\/)aider$/, 'aider'],
    [/(^|\/)opencode$/, 'opencode'],
    [/(^|\/)cursor-agent$/, 'cursor'],
    [/(^|\/)copilot$/, 'copilot'],
    [/(^|\/)goose$/, 'goose'],
    [/(^|\/)qwen$/, 'qwen'],
];

const HOME = GLib.get_home_dir();
const CLAUDE_SESSIONS = GLib.build_filenamev([HOME, '.claude', 'sessions']);
const CODEX_SESSIONS = GLib.build_filenamev([HOME, '.codex', 'sessions']);
const AGENT_DIR = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'island-dynamic-linux', 'agents']);
// written by `island-agent --statusline` after every Claude Code answer
const CLAUDE_LIMITS = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'island-dynamic-linux', 'claude-limits.json']);
const LIMITS_MIN_GAP_SEC = 30;
const STALE_MS = 2 * 3600 * 1000;
// an agent that just finished says so on the pill for a moment ("Claude concluiu"),
// then the pill shrinks back and the music (or whatever was there) returns
const DONE_MS = 6000;
// with nobody working, open sessions leave just the AI icon, below everything else
const IDLE_PRIORITY = 5;
const DONE_PRIORITY = 45;

function basename(p) {
    return (p ?? '').replace(/\/+$/, '').split('/').pop() || '';
}

function alive(pid) {
    return pid > 0 && GLib.file_test(`/proc/${pid}`, GLib.FileTest.EXISTS);
}

function normalizeState(s) {
    s = String(s ?? '').toLowerCase();
    if (['busy', 'running', 'working', 'thinking', 'active', 'generating'].includes(s))
        return 'busy';
    // Claude Code says "shell" while it sits at the prompt with a background
    // command running: nobody is working and nobody needs you
    if (['idle', 'done', 'finished', 'ready', 'stopped', 'completed', 'shell'].includes(s))
        return 'idle';
    if (!s)
        return 'idle';
    return 'waiting'; // permission prompts, questions, anything that wants you
}

export class AiService extends EventEmitter {
    constructor(island, settings, extensionPath) {
        super();
        this._island = island;
        this._settings = settings;
        this._helper = GLib.build_filenamev([extensionPath, 'helpers', 'ai_usage.py']);
        this.sessions = [];
        this.usage = null;
        this.usageError = null;
        this.usageAt = 0;
        this._prev = new Map();
        this._cancellable = new Gio.Cancellable();
        this._monitors = [];
        this._procCache = [];
        this._procAt = 0;
        this._procBusy = false;
        this._signature = '';
        this._first = true;
        this._alertState = null; // plan-limit thresholds already announced
        this._shownKey = null; // agent on the pill while several work
        this._rotateId = 0;
        this._done = null; // {tool, at}: the agent that finished last, for DONE_MS
        this._doneId = 0;

        GLib.mkdir_with_parents(AGENT_DIR, 0o700);
        this._watch(CLAUDE_SESSIONS);
        this._watch(AGENT_DIR);
        this._watchLimits();

        this._pollId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 3, () => {
            this._refresh();
            return GLib.SOURCE_CONTINUE;
        });
        this._refresh();

        this._usageTimerId = 0;
        this._scheduleUsage(20);
        settings.connectObject(
            'changed::enable-ai', () => this._refresh(),
            'changed::ai-usage-interval', () => this._scheduleUsage(5),
            'changed::ai-usage-countdown', () => this._syncActivity(this._lastEnabled),
            'changed::ai-rotate-agents', () => this._syncActivity(this._lastEnabled),
            'changed::ai-idle-icon', () => this._syncActivity(this._lastEnabled),
            this);
    }

    get busyCount() {
        return this.sessions.filter(s => s.state === 'busy').length;
    }

    get waitingCount() {
        return this.sessions.filter(s => s.state === 'waiting').length;
    }

    _watch(path) {
        try {
            const mon = Gio.File.new_for_path(path).monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
            mon.set_rate_limit(250);
            mon.connect('changed', () => this._refreshSoon());
            this._monitors.push(mon);
        } catch {
            // directory may not exist (Claude not installed); polling covers it
        }
    }

    /** Fresh plan limits from Claude Code's status line: refresh usage shortly (at most every 30 s). */
    _watchLimits() {
        try {
            const mon = Gio.File.new_for_path(CLAUDE_LIMITS).monitor_file(Gio.FileMonitorFlags.WATCH_MOVES, null);
            mon.connect('changed', (_m, _f, _o, event) => {
                if (event === Gio.FileMonitorEvent.CHANGES_DONE_HINT || event === Gio.FileMonitorEvent.RENAMED ||
                    event === Gio.FileMonitorEvent.MOVED_IN || event === Gio.FileMonitorEvent.CREATED)
                    this._limitsChanged();
            });
            this._monitors.push(mon);
        } catch {
            // no runtime dir: the periodic refresh still runs
        }
    }

    _limitsChanged() {
        if (this._limitsId)
            return;
        const since = (Date.now() - this.usageAt) / 1000;
        const delay = Math.max(2, Math.ceil(LIMITS_MIN_GAP_SEC - since));
        this._limitsId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, delay, () => {
            if (this._usageBusy)
                return GLib.SOURCE_CONTINUE; // a refresh is running: try again after it
            this._limitsId = 0;
            this.refreshUsage();
            return GLib.SOURCE_REMOVE;
        });
    }

    _refreshSoon() {
        if (this._soonId)
            return;
        this._soonId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
            this._soonId = 0;
            this._refresh();
            return GLib.SOURCE_REMOVE;
        });
    }

    async _refresh() {
        if (this._refreshing) {
            this._again = true;
            return;
        }
        this._refreshing = true;
        try {
            const claude = await this._claudeSessions();
            const reported = await this._reportedSessions();
            // A Claude Code hook (island-agent --hook --tool claude) reports the
            // same session: fold it in, it knows when Claude is waiting on you.
            const rest = reported.filter(r => {
                if (r.tool !== 'claude')
                    return true;
                const twin = claude.find(c => r.key === `agent:claude-${c.sessionId}` || (r.pid && r.pid === c.pid));
                if (!twin)
                    return false; // Claude lists its live sessions itself: no twin means a stale record
                if (r.state === 'waiting' && r.since >= twin.since) {
                    twin.state = 'waiting';
                    twin.detail = r.detail;
                    twin.since = r.since;
                }
                return false;
            });
            this._apply([...claude, ...rest, ...this._processSessions()]);
        } catch (e) {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                console.warn(`[ilha] IA: ${e.message}`);
        } finally {
            this._refreshing = false;
            if (this._again) {
                this._again = false;
                this._refreshSoon();
            }
        }
    }

    async _claudeSessions() {
        const out = [];
        for (const f of await listDir(CLAUDE_SESSIONS, this._cancellable)) {
            if (!f.name.endsWith('.json'))
                continue;
            try {
                // eslint-disable-next-line no-await-in-loop
                const d = JSON.parse(await readText(f.path, this._cancellable));
                if (!alive(d.pid))
                    continue;
                out.push({
                    key: `claude:${d.sessionId ?? d.pid}`,
                    sessionId: String(d.sessionId ?? '').replace(/[^A-Za-z0-9._-]/g, ''),
                    tool: 'claude',
                    title: d.name || basename(d.cwd) || 'Claude Code',
                    project: basename(d.cwd),
                    cwd: typeof d.cwd === 'string' ? d.cwd : '',
                    state: normalizeState(d.status),
                    rawState: d.status,
                    since: d.statusUpdatedAt ?? d.updatedAt ?? d.startedAt ?? Date.now(),
                    pid: d.pid,
                    kind: d.kind,
                });
            } catch {
                // being rewritten right now; next poll gets it
            }
        }
        return out;
    }

    async _reportedSessions() {
        const out = [];
        const now = Date.now();
        for (const f of await listDir(AGENT_DIR, this._cancellable)) {
            if (!f.name.endsWith('.json'))
                continue;
            try {
                // eslint-disable-next-line no-await-in-loop
                const d = JSON.parse(await readText(f.path, this._cancellable));
                const updated = Number(d.updated ?? f.mtime * 1000);
                if ((d.pid && !alive(d.pid)) || now - updated > STALE_MS) {
                    Gio.File.new_for_path(f.path).delete_async(GLib.PRIORITY_LOW, null, null);
                    continue;
                }
                const tool = TOOLS[d.tool] ? d.tool : 'other';
                out.push({
                    key: `agent:${d.id ?? f.name}`,
                    tool,
                    toolName: d.tool && !TOOLS[d.tool] ? d.tool : null,
                    title: d.title || basename(d.cwd) || TOOLS[tool].name,
                    project: basename(d.cwd),
                    cwd: typeof d.cwd === 'string' ? d.cwd : '',
                    state: normalizeState(d.state),
                    rawState: d.state,
                    detail: d.message ?? '',
                    since: updated,
                    pid: d.pid ?? 0,
                });
            } catch {}
        }
        return out;
    }

    /**
     * Agent CLIs found by a process scan, at most every 6 s. Every read is
     * asynchronous (GLib's I/O threads do the work): walking /proc with
     * blocking reads stalled the compositor 20-30 ms each time, and so does
     * spawning any child process from the shell.
     */
    _processSessions() {
        if (!this._settings.get_boolean('ai-process-scan'))
            return [];
        if (Date.now() - this._procAt >= 6000 && !this._procBusy) {
            this._procBusy = true;
            this._procAt = Date.now();
            this._scanProcesses()
                .catch(e => console.debug(`[ilha] IA /proc: ${e.message}`))
                .finally(() => {
                    this._procBusy = false;
                });
        }
        return this._procCache.map(s => ({...s, state: s.tool === 'codex' ? this._codexState() : s.state}));
    }

    async _scanProcesses() {
        const cancellable = this._cancellable;
        const read = path => readText(path, cancellable).catch(() => '');
        const pids = [];
        const en = await Gio.File.new_for_path('/proc').enumerate_children_async('standard::name',
            Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_LOW, cancellable);
        for (;;) {
            // eslint-disable-next-line no-await-in-loop
            const infos = await en.next_files_async(128, GLib.PRIORITY_LOW, cancellable);
            if (!infos.length)
                break;
            for (const info of infos) {
                const pid = Number(info.get_name());
                if (pid)
                    pids.push(pid);
            }
        }
        en.close_async(GLib.PRIORITY_LOW, null, null);
        const uid = `Uid:\t${new Gio.Credentials().get_unix_user()}`;
        const found = [];
        const CHUNK = 64; // a few reads in flight at a time, not hundreds
        for (let i = 0; i < pids.length; i += CHUNK) {
            // eslint-disable-next-line no-await-in-loop
            const batch = await Promise.all(pids.slice(i, i + CHUNK).map(async pid => {
                const comm = (await read(`/proc/${pid}/comm`)).trim();
                let tool = null;
                let isRunner = false;
                if (comm === 'ollama') {
                    const cmd = (await read(`/proc/${pid}/cmdline`)).split('\0');
                    tool = 'ollama';
                    isRunner = cmd.includes('runner');
                    if (!isRunner && cmd[1] !== 'serve')
                        return null;
                } else if (comm === 'node' || comm === 'bun' || comm === 'python3' || PROCESS_MATCH.some(([re]) => re.test(comm))) {
                    if (!(await read(`/proc/${pid}/status`)).includes(uid))
                        return null;
                    const argv = (await read(`/proc/${pid}/cmdline`)).split('\0').filter(Boolean);
                    const exe = comm === 'node' || comm === 'bun' || comm === 'python3' ? argv[1] ?? '' : argv[0] ?? comm;
                    tool = PROCESS_MATCH.find(([re]) => re.test(exe) || re.test(comm))?.[1] ?? null;
                }
                if (!tool)
                    return null;
                let cwd = '';
                try {
                    cwd = GLib.file_read_link(`/proc/${pid}/cwd`);
                } catch {}
                const stat = await read(`/proc/${pid}/stat`);
                const ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]) || 0;
                return {pid, ppid, tool, cwd, isRunner};
            }));
            found.push(...batch.filter(Boolean));
        }
        if (cancellable.is_cancelled())
            return;

        // drop children of the same tool (wrappers spawn workers)
        const foundPids = new Set(found.map(f => f.pid));
        const roots = found.filter(f => !foundPids.has(f.ppid));
        const now = Date.now();
        const before = new Map(this._procCache.map(c => [c.key, c]));
        const next = roots.map(f => {
            const key = `proc:${f.tool}:${f.pid}`;
            return {
                key,
                tool: f.tool,
                title: f.tool === 'ollama' ? (f.isRunner ? _('Modelo carregado') : _('Servidor local')) : basename(f.cwd) || TOOLS[f.tool].name,
                project: basename(f.cwd),
                cwd: f.cwd,
                state: f.tool === 'ollama' ? (f.isRunner ? 'busy' : 'idle') : 'idle',
                since: before.get(key)?.since ?? now,
                pid: f.pid,
                passive: f.tool === 'ollama',
            };
        });
        const sig = c => c.map(x => `${x.key}|${x.title}|${x.state}`).join(',');
        const changed = sig(next) !== sig(this._procCache);
        this._procCache = next;
        if (changed)
            this._refresh(); // show what the scan found now, not at the next poll
    }

    /** Codex is working while today's newest rollout file keeps growing. */
    _codexState() {
        const now = GLib.DateTime.new_now_local();
        let newest = 0;
        for (const d of [now, now.add_days(-1)]) {
            const dir = GLib.build_filenamev([CODEX_SESSIONS, d.format('%Y'), d.format('%m'), d.format('%d')]);
            try {
                const en = Gio.File.new_for_path(dir).enumerate_children('time::modified', Gio.FileQueryInfoFlags.NONE, null);
                let info;
                while ((info = en.next_file(null)))
                    newest = Math.max(newest, info.get_modification_date_time()?.to_unix() ?? 0);
                en.close(null);
            } catch {}
        }
        return Date.now() / 1000 - newest < 15 ? 'busy' : 'idle';
    }

    _apply(sessions) {
        const enabled = this._settings.get_boolean('enable-ai');
        sessions.sort((a, b) => {
            const rank = {waiting: 0, busy: 1, idle: 2};
            return rank[a.state] - rank[b.state] || (b.since ?? 0) - (a.since ?? 0);
        });
        this.sessions = sessions;

        // transitions -> toasts
        const next = new Map();
        for (const s of sessions) {
            const prev = this._prev.get(s.key);
            next.set(s.key, {state: s.state, since: prev?.state === s.state ? prev.since : Date.now()});
            if (!enabled || this._first || !prev || prev.state === s.state)
                continue;
            if (s.state === 'waiting') {
                this._toastWaiting(s);
            } else if (prev.state === 'busy' && s.state === 'idle' && !s.passive) {
                this._markDone(s);
                if (Date.now() - prev.since > 4000)
                    this._toastDone(s, Date.now() - prev.since).catch(e => console.warn(`[ilha] IA: ${e.message}`));
            }
        }
        this._prev = next;
        this._first = false;

        this._syncActivity(enabled);
        this.emit('changed');
    }

    /** "Claude concluiu" on the pill for DONE_MS, then the pill shrinks. */
    _markDone(s) {
        this._done = {tool: s.tool, at: Date.now()};
        if (this._doneId)
            GLib.source_remove(this._doneId);
        this._doneId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, DONE_MS, () => {
            this._doneId = 0;
            this._done = null;
            this._syncActivity(this._lastEnabled);
            return GLib.SOURCE_REMOVE;
        });
    }

    _isFocused(session) {
        const win = global.display.focus_window;
        if (!win || !session.pid)
            return false;
        const target = win.get_pid();
        let pid = session.pid;
        for (let i = 0; i < 24 && pid > 1; i++) {
            if (pid === target)
                return true;
            const stat = readTextSync(`/proc/${pid}/stat`);
            pid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]) || 0;
        }
        return false;
    }

    async _toastDone(s, ms) {
        if (!this._settings.get_boolean('ai-finish-toast') || this._isFocused(s))
            return;
        const mins = Math.round(ms / 60000);
        const stat = await this._diffStat(s.cwd);
        if (this._cancellable.is_cancelled())
            return;
        this._island.toast({
            id: `ai-${s.key}`,
            kind: 'banner',
            icon: 'object-select-symbolic',
            title: fmt(_('{agent} concluiu'), {agent: TOOLS[s.tool].name}),
            mood: 'happy',
            subtitle: finishSubtitle(stat, s.title, mins),
            accent: TOOLS[s.tool].color,
            duration: stat ? 8000 : 6000,
            actions: stat ? [{label: _('Ver diff'), onClick: () => this._openDiff(s.cwd)}] : undefined,
            onActivate: () => this.focus(s),
            tab: 'ai',
        });
    }

    /** `git diff --shortstat` of the session's folder, or null (not a repo, clean, no git, off). */
    async _diffStat(cwd) {
        if (!cwd || !this._settings.get_boolean('ai-finish-diff') || !GLib.path_is_absolute(cwd))
            return null;
        const git = GLib.find_program_in_path('git');
        if (!git)
            return null;
        try {
            // C locale for stable wording; no optional locks so the agent's own git never waits on us
            const out = await spawnCapture(['env', 'LC_ALL=C', git, '--no-optional-locks', '-C', cwd, 'diff', '--shortstat'],
                {timeoutSec: 5, cancellable: this._cancellable});
            return parseShortstat(out);
        } catch {
            return null;
        }
    }

    /** Open a terminal on `git diff` in `cwd`: the system default terminal, else GNOME's. */
    _openDiff(cwd) {
        this._island.collapse();
        const term = TERMINALS.find(t => GLib.find_program_in_path(t));
        if (!term || !spawnDetached(terminalArgv(term, gitDiffCommand(cwd))))
            this._island.toast({kind: 'banner', icon: 'dialog-warning-symbolic', title: _('Nenhum terminal encontrado'), subtitle: _('Instale gnome-terminal, kgx ou ptyxis'), duration: 3000});
    }

    _toastWaiting(s) {
        if (this._isFocused(s))
            return;
        // the question itself is already on the island with its buttons
        const prompts = this._island.services?.prompts?.pending ?? [];
        if (prompts.some(p => p.session_id && p.session_id === s.sessionId))
            return;
        this._island.toast({
            id: `ai-${s.key}`,
            kind: 'banner',
            icon: 'dialog-question-symbolic',
            title: fmt(_('{agent} precisa de você'), {agent: TOOLS[s.tool].name}),
            subtitle: s.detail || s.title,
            accent: '#ff9f0a',
            duration: 9000,
            onActivate: () => this.focus(s),
            tab: 'ai',
        });
    }

    /** Used share of the 5-hour window of `tool`, or null when unknown. */
    fiveHourPercent(tool) {
        const w = this.usage?.limits?.[tool]?.windows?.find(x => x.id === 'five_hour');
        return w && w.percent !== null && w.percent !== undefined ? Math.round(w.percent) : null;
    }

    /** When the 5-hour window renews (epoch seconds), or null. */
    fiveHourReset(tool) {
        return this.usage?.limits?.[tool]?.windows?.find(x => x.id === 'five_hour')?.resets_at ?? null;
    }

    _syncActivity(enabled, {advance = false} = {}) {
        this._lastEnabled = enabled;
        const order = rotationOrder(this.sessions);
        const waiting = order.filter(s => s.state === 'waiting');
        const total = order.length;
        // several agents: one at a time on the pill, moving on every few seconds
        const rotate = total > 1 && this._settings.get_boolean('ai-rotate-agents');
        const idx = pickAgent(order, this._shownKey, advance && rotate);
        const lead = rotate ? order[idx] : order[0];
        if (!rotate || lead.key !== this._shownKey)
            this._shownSince = Date.now();
        this._shownKey = rotate ? lead.key : null;
        this._syncRotation(enabled && rotate);
        const leadTool = lead?.tool;
        const five = leadTool ? this.fiveHourPercent(leadTool) : null;
        const resetsAt = leadTool ? this.fiveHourReset(leadTool) : null;
        // nobody working or waiting: "Claude concluiu" for a moment, then just the icon
        const idle = this.sessions.filter(s => s.state === 'idle' && !s.passive);
        const done = !total && this._done ? this._done : null;
        const idleIcon = !total && !done && idle.length > 0 && this._settings.get_boolean('ai-idle-icon');
        const sig = `${enabled}|${rotate ? lead.key : ''}|${order.map(s => s.key + s.state + s.title).join(',')}|${five}|${resetsAt}|${this._island.settings.get_boolean('ai-usage-countdown')}|${done?.tool ?? ''}${done?.at ?? ''}|${idleIcon ? idle[0].tool : ''}`;
        if (sig === this._signature)
            return;
        this._signature = sig;
        if (enabled && done) {
            this._showDone(done);
            return;
        }
        if (enabled && idleIcon) {
            this._showIdleIcon(idle[0]);
            return;
        }
        if (!enabled || !total) {
            this._island.removeActivity('ai');
            return;
        }
        const color = TOOLS[lead.tool].color;
        // the session's name only while it works; waiting says who and what
        const waitText = s => fmt(_('{agent} precisa de você'), {agent: TOOLS[s.tool].name});
        let center;
        if (rotate)
            center = lead.state === 'waiting' ? waitText(lead) : (lead.title ?? '').trim();
        else if (waiting.length)
            center = waiting.length > 1 ? fmt(ngettext('{n} aguardando', '{n} aguardando', waiting.length), {n: waiting.length}) : waitText(waiting[0]);
        else
            center = total > 1 ? fmt(ngettext('{n} agente', '{n} agentes', total), {n: total}) : (lead.title ?? '').trim();
        // the shown agent's own state; the summary shows whether anyone waits
        const leadWaiting = rotate ? lead.state === 'waiting' : waiting.length > 0;
        this._island.setActivity('ai', {
            priority: waiting.length ? 70 : 45,
            accent: color,
            glow: Boolean(waiting.length),
            tab: 'ai',
            center,
            marquee: true, // a long session name scrolls by like a shop sign
            left: () => new Sparkle({size: 16, color, animate: true}),
            right: () => {
                const state = leadWaiting
                    ? new PulseDot({size: 8, color: '#ff9f0a'})
                    : new Spinner({size: 14, color});
                if (five === null)
                    return state;
                // the 5-hour window at a glance, next to the activity
                const box = new St.BoxLayout({style_class: 'dil-live-ai-right', y_align: Clutter.ActorAlign.CENTER});
                // time left until the window renews, then the share used: "3h15 30%"
                const countdown = this._island.settings.get_boolean('ai-usage-countdown');
                const badge = () => usageBadge(five, countdown ? resetsAt : null, Math.floor(Date.now() / 1000));
                const pct = label(badge(), 'dil-live-usage', {ellipsize: false});
                pct.y_align = Clutter.ActorAlign.CENTER;
                let tick = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 30, () => {
                    const text = badge();
                    if (text.length !== pct.text.length)
                        this._island.relayout(); // "1h00" → "59m": the pill resizes
                    pct.text = text;
                    return GLib.SOURCE_CONTINUE;
                });
                pct.connect('destroy', () => {
                    GLib.source_remove(tick);
                    tick = 0;
                });
                pct.set_style(`color: ${five >= 90 ? '#ff453a' : five >= 70 ? '#ff9f0a' : 'rgba(255,255,255,0.75)'};`);
                box.add_child(pct);
                box.add_child(state);
                return box;
            },
            bubble: () => new Sparkle({size: 16, color, animate: true}),
        });
        this._island.refreshIndicators();
    }

    /** An agent just finished: its name and a check, no session name. */
    _showDone(done) {
        const color = TOOLS[done.tool].color;
        this._island.setActivity('ai', {
            priority: DONE_PRIORITY,
            accent: color,
            tab: 'ai',
            center: fmt(_('{agent} concluiu'), {agent: TOOLS[done.tool].name}),
            left: () => new Sparkle({size: 16, color, animate: false}),
            right: () => new St.Icon({icon_name: 'object-select-symbolic', icon_size: 14,
                style: 'color: #30d158;', y_align: Clutter.ActorAlign.CENTER}),
            bubble: () => new Sparkle({size: 16, color, animate: false}),
        });
        this._island.refreshIndicators();
    }

    /** Sessions open but nobody working: only the icon, and anything else goes first. */
    _showIdleIcon(session) {
        const color = TOOLS[session.tool].color;
        this._island.setActivity('ai', {
            priority: IDLE_PRIORITY,
            accent: color,
            tab: 'ai',
            left: () => new Sparkle({size: 16, color, animate: false}),
            bubble: () => new Sparkle({size: 16, color, animate: false}),
        });
        this._island.refreshIndicators();
    }

    /** The rotation timer runs only while two or more agents share the pill. */
    _syncRotation(on) {
        if (on && !this._rotateId) {
            // each agent stays at least ROTATE_SEC, and long enough for its
            // scrolling name to go by once (the lap is known only once shown)
            this._rotateId = GLib.timeout_add(GLib.PRIORITY_LOW, 1000, () => {
                const dwell = Math.max(ROTATE_SEC * 1000, this._island.liveTextLapMs + 600);
                if (Date.now() - this._shownSince >= dwell)
                    this._syncActivity(this._lastEnabled, {advance: true});
                return GLib.SOURCE_CONTINUE;
            });
        } else if (!on) {
            this._stopRotation();
        }
    }

    _stopRotation() {
        if (this._rotateId)
            GLib.source_remove(this._rotateId);
        this._rotateId = 0;
    }

    focus(session) {
        this._island.collapse();
        if (!session.pid || !focusProcessWindow(session.pid))
            this._island.toast({kind: 'banner', icon: 'dialog-information-symbolic', title: session.title, subtitle: _('Janela do terminal não encontrada'), duration: 2500});
    }

    // ------------------------------------------------------------ usage ---

    _scheduleUsage(firstDelaySec) {
        if (this._usageTimerId)
            GLib.source_remove(this._usageTimerId);
        this._usageTimerId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, firstDelaySec, () => {
            this.refreshUsage();
            this._usageTimerId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW,
                this._settings.get_int('ai-usage-interval') * 60, () => {
                    this.refreshUsage();
                    return GLib.SOURCE_CONTINUE;
                });
            return GLib.SOURCE_REMOVE;
        });
    }

    /** Refresh token usage unless it is fresher than `maxAgeSec`. */
    async refreshUsage(maxAgeSec = 0) {
        if (this._usageBusy || (maxAgeSec && Date.now() - this.usageAt < maxAgeSec * 1000))
            return;
        this._usageBusy = true;
        this.emit('usage-loading');
        try {
            const python = GLib.find_program_in_path('python3') ?? '/usr/bin/python3';
            const out = await spawnCapture([python, '-I', this._helper], {timeoutSec: 90, cancellable: this._cancellable, cwd: GLib.get_tmp_dir()});
            this.usage = JSON.parse(out);
            this.usageError = null;
            this.usageAt = Date.now();
        } catch (e) {
            if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                return;
            this.usageError = e.message;
        } finally {
            this._usageBusy = false;
        }
        this.emit('usage');
        this._checkAlerts();
        if (this._lastEnabled !== undefined)
            this._syncActivity(this._lastEnabled); // the pill shows the 5-hour share
    }

    /** A plan limit passed 80% or 95%: say so once per window. */
    _checkAlerts() {
        if (!this.usage?.limits)
            return;
        const {alerts, state} = usageAlerts(this.usage.limits, this._alertState ?? {});
        this._alertState = state;
        if (!this._settings.get_boolean('ai-usage-alerts') || !this._settings.get_boolean('enable-ai'))
            return;
        const now = Math.floor(Date.now() / 1000);
        for (const a of alerts) {
            const {title, subtitle} = alertText(a, now);
            this._island.toast({
                id: `ai-limit-${a.tool}-${a.windowId}`,
                kind: 'banner',
                icon: 'dialog-warning-symbolic',
                title,
                subtitle,
                accent: a.threshold >= 95 ? '#ff453a' : '#ff9f0a',
                duration: 7000,
                tab: 'ai',
            });
        }
    }

    destroy() {
        if (this._doneId)
            GLib.source_remove(this._doneId);
        this._doneId = 0;
        this._cancellable.cancel();
        this._stopRotation();
        for (const id of [this._pollId, this._usageTimerId, this._soonId, this._limitsId]) {
            if (id)
                GLib.source_remove(id);
        }
        for (const m of this._monitors)
            m.cancel();
        this._monitors = [];
        this._settings.disconnectObject(this);
        this._island.removeActivity('ai');
    }
}
