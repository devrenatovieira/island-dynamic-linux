#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Asks, once, for the name shown on the island and offers to log out so the
# freshly installed extension loads. Used by `make install`.
#   tools/ask-name.sh <schemadir> [NAME]
# NAME given: saved without asking ("__skip__": do nothing, for tests).
# No name saved yet: a zenity dialog in a graphical session, else a terminal
# prompt; with neither (no display, no tty) it quietly does nothing.
set -euo pipefail

SCHEMADIR=$1
ARG=${2-}
SCHEMA=org.gnome.shell.extensions.island-dynamic-linux

[ "$ARG" = "__skip__" ] && exit 0

# trimmed, one line, at most 24 characters, as a GVariant string literal
literal() {
    python3 -I -c '
import sys
s = " ".join(sys.argv[1].split())[:24].strip()
print("\x27" + s.replace("\\", "\\\\").replace("\x27", "\\\x27") + "\x27")' "$1"
}
save() { gsettings --schemadir "$SCHEMADIR" set "$SCHEMA" display-name "$(literal "$1")"; }

if [ -n "$ARG" ]; then
    save "$ARG"
    exit 0
fi

current=$(gsettings --schemadir "$SCHEMADIR" get "$SCHEMA" display-name 2>/dev/null || echo "''")
[ "$current" != "''" ] && exit 0

graphical=0
if [ -n "${WAYLAND_DISPLAY:-}${DISPLAY:-}" ] && command -v zenity >/dev/null; then
    graphical=1
fi

name=""
if [ $graphical = 1 ]; then
    name=$(zenity --entry --title 'Ilha Dinâmica' \
        --text 'Nome que vai aparecer na ilha (dá para mudar depois no app "Personalizar Ilha"):' 2>/dev/null) || name=""
elif [ -t 0 ]; then
    read -r -p 'Nome que vai aparecer na ilha (ENTER para pular): ' name || name=""
else
    exit 0
fi

[ -n "$name" ] && save "$name"

echo "Para ativar a ilha, saia e entre na sessão (Wayland) e rode: make enable"
if [ $graphical = 1 ] && zenity --question --title 'Ilha Dinâmica' \
    --text 'Sair da sessão agora para ativar a ilha?\n\nSalve seus trabalhos antes.' 2>/dev/null; then
    gnome-session-quit --logout
fi
