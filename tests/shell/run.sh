#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Runs tests/shell/*.test.js inside an isolated headless GNOME Shell.
# Each test is a JS expression evaluated via org.gnome.Shell.Eval that must
# return 'ok'. A first line "// wait: <ms>" makes it async: the runner waits,
# then reads globalThis.__result (the test must set it to 'ok' or an error).
# @ROOT@ in a test is replaced by the repository path.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
UUID=dynamic-island@island-dynamic-linux
TMP=$(mktemp -d)
cleanup() {
    if [ -n "${KEEP_LOGS:-}" ]; then # e.g. KEEP_LOGS=/some/dir to inspect shell and prefs output
        mkdir -p "$KEEP_LOGS"; cp "$TMP"/*.log "$KEEP_LOGS"/ 2>/dev/null || true
    fi
    fusermount3 -u "$TMP/run/doc" 2>/dev/null || fusermount -u "$TMP/run/doc" 2>/dev/null || true
    rm -rf "$TMP" 2>/dev/null || true
}
trap cleanup EXIT
mkdir -p "$TMP/data" "$TMP/cfg/glib-2.0/settings" "$TMP/run" "$TMP/cache"
chmod 700 "$TMP/run"

make -s -C "$ROOT" install XDG_DATA_HOME="$TMP/data" NAME=__skip__ BATTERY=__skip__ >/dev/null
cp -r "$ROOT/tests/shell/helper@island-dynamic-linux" "$TMP/data/gnome-shell/extensions/"
printf "[org/gnome/shell]\nenabled-extensions=['helper@island-dynamic-linux', '%s']\ndisable-user-extensions=false\n" "$UUID" \
    > "$TMP/cfg/glib-2.0/settings/keyfile"

if [ $# -eq 0 ]; then
    # the whole suite: one fresh shell per test, so no test sees state (activities,
    # toasts, timers still running) left behind by another
    cleanup
    trap - EXIT
    status=0
    for t in "$ROOT"/tests/shell/*.test.js; do
        bash "$0" "$t" || status=1
    done
    exit $status
fi
TESTS=()
for t in "$@"; do TESTS+=("$(realpath "$t")"); done

mkdir -p "$TMP/home"
# a private HOME: no real agent sessions (~/.claude, ~/.codex) or notes leak into the tests
export HOME="$TMP/home" XDG_DATA_HOME="$TMP/data" XDG_CONFIG_HOME="$TMP/cfg" XDG_RUNTIME_DIR="$TMP/run" XDG_CACHE_HOME="$TMP/cache" GSETTINGS_BACKEND=keyfile
# the tests compare Portuguese text: the source language, shown for any 'pt'
# locale. Pinned so a C/en machine (CI) doesn't get the English translation.
export LANG=pt_BR.UTF-8 LANGUAGE=pt_BR
export TMP UUID ROOT
dbus-run-session -- bash -c '
    gnome-shell --headless --wayland --no-x11 --virtual-monitor 1600x900 >"$TMP/shell.log" 2>&1 &
    SHELL_PID=$!
    eval_js() {
        gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell \
            --method org.gnome.Shell.Eval "$1" 2>&1 || true
    }
    for _ in $(seq 100); do
        [ "$(eval_js "globalThis.__M?.extensionManager?.lookup(\"$UUID\")?.state === 1 ? \"up\" : \"no\"")" = "(true, '\''\"up\"'\'')" ] && break
        sleep 0.2
    done
    fail=0
    for t in "$@"; do
        name=$(basename "$t")
        eval_js "globalThis.__result = \"pendente\"" >/dev/null # never read a result left by the previous test
        out=$(eval_js "$(sed "s|@ROOT@|$ROOT|g" "$t")")
        wait_ms=$(sed -n "1s|^// wait: *\([0-9]*\).*|\1|p" "$t")
        if [ -n "$wait_ms" ]; then
            # wait for the test to finish (it sets __result), at most wait_ms + 20 s;
            # a fixed sleep let a slow test run on into the next one
            deadline=$(( $(date +%s%3N) + wait_ms + 20000 ))
            while :; do
                out=$(eval_js "globalThis.__result")
                [ "$out" != "(true, '\''\"pendente\"'\'')" ] && break
                [ "$(date +%s%3N)" -ge "$deadline" ] && break
                sleep 0.2
            done
        fi
        if [ "$out" = "(true, '\''\"ok\"'\'')" ]; then
            echo "PASS $name"
        else
            echo "FAIL $name: $out"
            fail=1
        fi
    done
    if grep -q "JS ERROR" "$TMP/shell.log"; then
        echo "--- JS errors in shell log:"; grep -A3 "JS ERROR" "$TMP/shell.log" | head -40
        fail=1
    fi
    kill $SHELL_PID 2>/dev/null; wait $SHELL_PID 2>/dev/null || true
    exit $fail
' _ "${TESTS[@]}" 2>"$TMP/session.log"
