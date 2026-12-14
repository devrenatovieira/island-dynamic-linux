#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Aggregate local AI CLI token usage for the Dynamic Island.

Runs outside GNOME Shell (parsing hundreds of MB of JSONL on the compositor
thread would freeze the desktop). It is incremental: per file it remembers the
byte offset it reached and hourly aggregates, so a refresh only reads what was
appended since the last run.

Sources (all local, nothing leaves the machine):
  * Claude Code  ~/.claude/projects/**/*.jsonl   (assistant messages with usage)
  * Codex CLI    ~/.codex/sessions/**/*.jsonl    (token_usage_record events)

Plan limits (5-hour and weekly windows) come from what the CLIs already
store locally: Claude Code's ``cachedUsageUtilization`` in ~/.claude.json
(refreshed whenever Claude Code fetches it, e.g. ``/usage``), the rate
limits Claude Code hands its status line (saved by ``island-agent
--statusline`` after every answer) plus any
"usage limit reached" answer in recent transcripts, and Codex's
``rate_limits`` records in its session files. No token is read, no request
is made.

Prints one JSON document on stdout.
"""

import datetime as dt
import glob
import json
import os
import re
import sys
import time

CACHE_VERSION = 3
WINDOW_DAYS = 8
HOME = os.path.expanduser("~")
CACHE_DIR = os.path.join(os.environ.get("XDG_CACHE_HOME") or os.path.join(HOME, ".cache"), "island-dynamic-linux")
CACHE_PATH = os.path.join(CACHE_DIR, "ai-usage-cache.json")

SOURCES = {
    "claude": {"name": "Claude Code", "root": os.path.join(HOME, ".claude", "projects")},
    "codex": {"name": "Codex", "root": os.path.join(HOME, ".codex", "sessions")},
}


def local_hour(ts):
    """ISO-8601 UTC timestamp -> local 'YYYY-MM-DDTHH' bucket key."""
    try:
        t = dt.datetime.fromisoformat(ts.replace("Z", "+00:00"))
    except (ValueError, AttributeError):
        return None
    return t.astimezone().strftime("%Y-%m-%dT%H")


def add(bucket, model, inp, out, cw, cr):
    row = bucket.setdefault(model or "?", [0, 0, 0, 0, 0])
    row[0] += inp
    row[1] += out
    row[2] += cw
    row[3] += cr
    row[4] += 1


def parse_claude_line(line, entry, seen):
    if '"usage"' not in line or '"assistant"' not in line:
        if entry.get("project") is None and '"cwd"' in line:
            try:
                entry["project"] = os.path.basename(json.loads(line).get("cwd", "").rstrip("/")) or None
            except ValueError:
                pass
        return
    try:
        d = json.loads(line)
    except ValueError:
        return
    if d.get("type") != "assistant":
        return
    msg = d.get("message") or {}
    usage = msg.get("usage") or {}
    if not usage:
        return
    key = f"{msg.get('id')}:{d.get('requestId')}"
    if key in seen:
        return
    seen.add(key)
    if entry.get("project") is None and d.get("cwd"):
        entry["project"] = os.path.basename(d["cwd"].rstrip("/")) or None
    hour = local_hour(d.get("timestamp"))
    if not hour:
        return
    add(entry["hours"].setdefault(hour, {}), msg.get("model"),
        int(usage.get("input_tokens") or 0), int(usage.get("output_tokens") or 0),
        int(usage.get("cache_creation_input_tokens") or 0), int(usage.get("cache_read_input_tokens") or 0))


def parse_codex_line(line, entry, seen):
    if '"token_usage_record"' not in line:
        if entry.get("project") is None and '"session_meta"' in line:
            try:
                p = json.loads(line).get("payload") or {}
                entry["project"] = os.path.basename((p.get("cwd") or "").rstrip("/")) or None
            except ValueError:
                pass
        return
    try:
        d = json.loads(line)
    except ValueError:
        return
    p = d.get("payload") or {}
    usage = p.get("usage") or {}
    key = p.get("response_id") or f"{p.get('turn_id')}:{d.get('ordinal')}"
    if key in seen:
        return
    seen.add(key)
    hour = local_hour(d.get("timestamp"))
    if not hour:
        return
    inp = int(usage.get("input_tokens") or 0)
    cached = int(usage.get("cached_input_tokens") or 0)
    out = int(usage.get("output_tokens") or 0)
    add(entry["hours"].setdefault(hour, {}), p.get("model"), max(0, inp - cached), out,
        int(usage.get("cache_write_input_tokens") or 0), cached)


PARSERS = {"claude": parse_claude_line, "codex": parse_codex_line}


def scan_files(root, cutoff):
    out = []
    for dirpath, _dirs, files in os.walk(root):
        for f in files:
            if not f.endswith(".jsonl"):
                continue
            path = os.path.join(dirpath, f)
            try:
                st = os.stat(path)
            except OSError:
                continue
            if st.st_mtime >= cutoff:
                out.append((path, st))
    return out


def update_file(tool, path, st, cache_files):
    entry = cache_files.get(path)
    if entry and (entry.get("ino") != st.st_ino or st.st_size < entry.get("offset", 0)):
        entry = None  # rotated or truncated
    if entry is None:
        entry = {"ino": st.st_ino, "offset": 0, "hours": {}, "ids": [], "project": None, "tool": tool}
    if entry["offset"] == st.st_size:
        cache_files[path] = entry
        return
    seen = set(entry.get("ids") or [])
    parse = PARSERS[tool]
    with open(path, "rb") as fh:
        fh.seek(entry["offset"])
        data = fh.read()
    # only consume complete lines; a writer may be mid-line
    last_nl = data.rfind(b"\n")
    if last_nl < 0:
        cache_files[path] = entry
        return
    chunk = data[: last_nl + 1].decode("utf-8", "replace")
    for line in chunk.splitlines():
        if line:
            parse(line, entry, seen)
    entry["offset"] += last_nl + 1
    entry["ids"] = list(seen)[-5000:]
    cache_files[path] = entry


def empty():
    return {"input": 0, "output": 0, "cache_write": 0, "cache_read": 0, "messages": 0, "total": 0}


def acc(target, row):
    target["input"] += row[0]
    target["output"] += row[1]
    target["cache_write"] += row[2]
    target["cache_read"] += row[3]
    target["messages"] += row[4]
    target["total"] += row[0] + row[1] + row[2] + row[3]


def summarize(tool, files):
    now = dt.datetime.now().astimezone()
    today = now.strftime("%Y-%m-%d")
    hours5 = {(now - dt.timedelta(hours=h)).strftime("%Y-%m-%dT%H") for h in range(5)}
    days = [(now - dt.timedelta(days=d)).strftime("%Y-%m-%d") for d in range(6, -1, -1)]
    day_totals = {d: 0 for d in days}
    res = {"today": empty(), "window5h": empty(), "week": empty()}
    models, projects, today_models = {}, {}, {}
    sessions_today = 0
    last_activity = None
    for entry in files:
        active_today = False
        for hour, per_model in entry["hours"].items():
            day = hour[:10]
            for model, row in per_model.items():
                if day in day_totals:
                    acc(res["week"], row)
                    day_totals[day] += sum(row[:4])
                    models[model] = models.get(model, 0) + sum(row[:4])
                if day == today:
                    acc(res["today"], row)
                    acc(today_models.setdefault(model, empty()), row)  # for the cost estimate
                    active_today = True
                    proj = entry.get("project") or "?"
                    projects[proj] = projects.get(proj, 0) + sum(row[:4])
                if hour in hours5:
                    acc(res["window5h"], row)
            if last_activity is None or hour > last_activity:
                last_activity = hour
        sessions_today += active_today
    res.update({
        "id": tool,
        "name": SOURCES[tool]["name"],
        "days": [{"date": d, "total": day_totals[d]} for d in days],
        "models": [{"name": m, "total": t} for m, t in sorted(models.items(), key=lambda x: -x[1])[:4]],
        "projects": [{"name": p, "total": t} for p, t in sorted(projects.items(), key=lambda x: -x[1])[:4]],
        "today_models": [dict(v, name=m) for m, v in sorted(today_models.items(), key=lambda x: -x[1]["total"])],
        "sessions_today": sessions_today,
        "last_activity": last_activity,
    })
    return res


def load_cache():
    try:
        with open(CACHE_PATH) as fh:
            c = json.load(fh)
        if c.get("version") == CACHE_VERSION:
            return c
    except (OSError, ValueError):
        pass
    return {"version": CACHE_VERSION, "files": {}}


def save_cache(cache):
    os.makedirs(CACHE_DIR, mode=0o700, exist_ok=True)
    tmp = CACHE_PATH + ".tmp"
    with open(tmp, "w") as fh:
        json.dump(cache, fh, separators=(",", ":"))
    os.replace(tmp, CACHE_PATH)


TAIL_BYTES = 512 * 1024
STATUSLINE_LIMITS = os.path.join(os.environ.get("XDG_RUNTIME_DIR") or os.path.join(HOME, ".cache"),
                                 "island-dynamic-linux", "claude-limits.json")
REJECTED_RE = re.compile(r'"rate_limit_info":\{"status":"rejected","resetsAt":(\d+),"rateLimitType":"(\w+)"')
WINDOW_LABELS = {"five_hour": "5 horas", "seven_day": "Semanal", "seven_day_opus": "Semanal (Opus)",
                 "seven_day_sonnet": "Semanal (Sonnet)"}


def iso_epoch(value):
    try:
        return int(dt.datetime.fromisoformat(str(value).replace("Z", "+00:00")).timestamp())
    except (TypeError, ValueError):
        return None


def read_tail(path, size=TAIL_BYTES):
    try:
        with open(path, "rb") as fh:
            fh.seek(0, os.SEEK_END)
            end = fh.tell()
            fh.seek(max(0, end - size))
            return fh.read().decode("utf-8", "replace")
    except OSError:
        return ""


def recent_files(pattern, max_age, now):
    out = []
    for path in glob.glob(pattern, recursive=True):
        try:
            mtime = os.stat(path).st_mtime
        except OSError:
            continue
        if now - mtime <= max_age:
            out.append((mtime, path))
    out.sort(reverse=True)
    return [p for _, p in out]


def window(wid, percent, resets_at, now, minutes=None):
    """One limit window; a window whose reset time has passed is reported as renewed."""
    renewed = resets_at is not None and resets_at <= now
    return {
        "id": wid,
        "label": WINDOW_LABELS.get(wid, wid),
        "percent": None if renewed or percent is None else round(float(percent), 1),
        "resets_at": resets_at,
        "renewed": renewed,
        "minutes": minutes,
    }


def claude_limits(now):
    windows = {}
    fetched = None
    try:
        with open(os.path.join(HOME, ".claude.json"), encoding="utf-8") as fh:
            cached = json.load(fh).get("cachedUsageUtilization") or {}
    except (OSError, ValueError):
        cached = {}
    util = cached.get("utilization") or {}
    if cached.get("fetchedAtMs"):
        fetched = int(cached["fetchedAtMs"] / 1000)
    for wid in ("five_hour", "seven_day", "seven_day_opus", "seven_day_sonnet"):
        w = util.get(wid)
        if not isinstance(w, dict):
            continue
        pct = w.get("utilization_precise", w.get("utilization"))
        windows[wid] = window(wid, pct, iso_epoch(w.get("resets_at")), now)
    # `island-agent --statusline` saves what Claude Code passes its status line
    # after every answer: fresher than the /usage cache whenever it is newer
    try:
        with open(STATUSLINE_LIMITS, encoding="utf-8") as fh:
            live = json.load(fh)
        live_at = int(live.get("fetched") or 0)
    except (OSError, ValueError, TypeError, AttributeError):
        live, live_at = {}, 0
    if live_at and live_at >= (fetched or 0):
        fetched = live_at
        for wid, w in (live.get("windows") or {}).items():
            if wid in WINDOW_LABELS and isinstance(w, dict):
                reset = w.get("resets_at")
                windows[wid] = window(wid, w.get("used_percentage"),
                                      int(reset) if isinstance(reset, (int, float)) else iso_epoch(reset), now)
    # a "usage limit reached" answer is fresher than the cache: that window is full
    blocked = {}
    for path in recent_files(os.path.join(HOME, ".claude", "projects", "**", "*.jsonl"), 7 * 86400, now)[:40]:
        for m in REJECTED_RE.finditer(read_tail(path, 256 * 1024)):
            reset, kind = int(m.group(1)), m.group(2)
            if reset > now and reset > blocked.get(kind, 0):
                blocked[kind] = reset
    for kind, reset in blocked.items():
        wid = kind if kind in WINDOW_LABELS else None
        if wid:
            windows[wid] = window(wid, 100, reset, now)
            windows[wid]["blocked"] = True
    if not windows:
        return None
    order = ["five_hour", "seven_day", "seven_day_opus", "seven_day_sonnet"]
    return {"name": "Claude", "fetched": fetched, "source": "Claude Code",
            "hint": "use island-agent --statusline no statusLine do Claude Code (ou rode /usage)",
            "windows": [windows[w] for w in order if w in windows]}


def codex_limits(now):
    for path in recent_files(os.path.join(HOME, ".codex", "sessions", "**", "*.jsonl"), 8 * 86400, now)[:20]:
        for line in reversed(read_tail(path).splitlines()):
            if '"rate_limits"' not in line:
                continue
            try:
                rec = json.loads(line)
            except ValueError:
                continue
            payload = rec.get("payload") or {}
            rl = payload.get("rate_limits") or (payload.get("info") or {}).get("rate_limits") or rec.get("rate_limits")
            if not isinstance(rl, dict):
                continue
            out = []
            for key in ("primary", "secondary"):
                w = rl.get(key)
                if not isinstance(w, dict):
                    continue
                minutes = w.get("window_minutes")
                wid = "five_hour" if minutes and minutes <= 600 else "seven_day"
                reset = w.get("resets_at")
                if reset is None and w.get("resets_in_seconds") is not None:
                    reset = now + int(w["resets_in_seconds"])
                out.append(window(wid, w.get("used_percent"), int(reset) if reset else None, now, minutes))
            if out:
                return {"name": "Codex", "fetched": iso_epoch(rec.get("timestamp")) or int(os.stat(path).st_mtime),
                        "source": "Codex", "hint": "atualiza a cada resposta do Codex", "windows": out}
    return None


def plan_limits():
    now = int(time.time())
    limits = {}
    for tool, fn in (("claude", claude_limits), ("codex", codex_limits)):
        try:
            got = fn(now)
        except Exception as exc:  # never let limits break the usage report
            got = {"name": tool, "error": str(exc), "windows": []}
        if got:
            limits[tool] = got
    return limits


def main():
    started = time.time()
    cutoff = started - WINDOW_DAYS * 86400
    cache = load_cache()
    files = cache["files"]
    oldest_hour = (dt.datetime.now() - dt.timedelta(days=WINDOW_DAYS)).strftime("%Y-%m-%dT%H")
    tools = []
    alive = set()
    for tool, src in SOURCES.items():
        if not os.path.isdir(src["root"]):
            continue
        tool_files = []
        for path, st in scan_files(src["root"], cutoff):
            try:
                update_file(tool, path, st, files)
            except OSError:
                continue
            entry = files[path]
            entry["hours"] = {h: v for h, v in entry["hours"].items() if h >= oldest_hour}
            alive.add(path)
            tool_files.append(entry)
        tools.append(summarize(tool, tool_files))
    cache["files"] = {p: e for p, e in files.items() if p in alive}
    try:
        save_cache(cache)
    except OSError:
        pass
    limits = plan_limits()
    json.dump({"generated": int(time.time()), "elapsed_ms": int((time.time() - started) * 1000), "tools": tools,
               "limits": limits},
              sys.stdout, separators=(",", ":"))


if __name__ == "__main__":
    main()
