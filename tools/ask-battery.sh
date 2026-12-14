#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Asks, once, whether to protect the battery: stop charging at the limit and
# run on the charger while the battery rests. On yes it asks for the admin
# password (pkexec), installs the small root helper and switches it on; the
# island applies the limits itself. Used by `make install`.
#   tools/ask-battery.sh <schemadir> <helperdir> [ANSWER]
# ANSWER: "yes" / "no" without asking, "__skip__" to do nothing (tests).
set -euo pipefail

SCHEMADIR=$1
HELPERDIR=$2
ARG=${3-}
SCHEMA=org.gnome.shell.extensions.island-dynamic-linux
HELPER=/usr/local/libexec/island-dynamic-linux/battery-helper

[ "$ARG" = "__skip__" ] && exit 0

gs() { gsettings --schemadir "$SCHEMADIR" "$@"; }

# only laptops whose firmware can limit the charge
supported=0
for b in /sys/class/power_supply/BAT*; do
    [ -e "$b/charge_control_end_threshold" ] && supported=1
done
[ $supported = 1 ] || exit 0

if [ -x "$HELPER" ]; then
    # reinstall: keep the helper up to date, without a question
    if [ "$(gs get "$SCHEMA" battery-protect 2>/dev/null)" = "true" ] && ! cmp -s "$HELPERDIR/battery-helper" "$HELPER"; then
        pkexec /bin/bash "$HELPERDIR/setup.sh" install "$HELPERDIR" || true
    fi
    exit 0
fi

answer=$ARG
if [ -z "$answer" ]; then
    [ "$(gs get "$SCHEMA" battery-asked 2>/dev/null)" = "true" ] && exit 0
    text='Proteger a bateria?\n\nQuando o carregador estiver ligado, o notebook para de carregar em 100%, usa só a energia da tomada e deixa a bateria em repouso até você tirar o cabo. Só volta a carregar se ela cair abaixo de 95%.\n\nVai pedir a senha de administrador uma vez. Dá para mudar depois no app "Personalizar Ilha".'
    if [ -n "${WAYLAND_DISPLAY:-}${DISPLAY:-}" ] && command -v zenity >/dev/null; then
        if zenity --question --title 'Ilha Dinâmica' --text "$text" --ok-label 'Proteger' --cancel-label 'Agora não' 2>/dev/null; then
            answer=yes
        else
            answer=no
        fi
    elif [ -t 0 ]; then
        printf '%b\n' "$text"
        read -r -p 'Proteger a bateria? [s/N] ' r || r=""
        case "$r" in [sSyY]*) answer=yes ;; *) answer=no ;; esac
    else
        exit 0
    fi
fi
gs set "$SCHEMA" battery-asked true 2>/dev/null || true
[ "$answer" = yes ] || exit 0

if pkexec /bin/bash "$HELPERDIR/setup.sh" install "$HELPERDIR"; then
    gs set "$SCHEMA" battery-protect true
    # remember the firmware's own mode (to give it back later) and apply now,
    # without waiting for the island to load; polkit lets this one through
    prev=$(tr ' ' '\n' < "$(ls -d /sys/class/power_supply/BAT* | head -1)/charge_types" 2>/dev/null | sed -n 's/^\[\(.*\)\]$/\1/p' || true)
    [ -n "$prev" ] && [ "$prev" != Custom ] && gs set "$SCHEMA" battery-prev-type "$prev"
    start=$(gs get "$SCHEMA" battery-charge-start)
    end=$(gs get "$SCHEMA" battery-charge-end)
    pkexec "$HELPER" apply "$start" "$end" || echo "Os limites serão aplicados quando a ilha carregar."
    echo "Proteção da bateria ativada: para em ${end}%, volta abaixo de ${start}%"
else
    echo "Proteção da bateria não instalada (senha recusada?). Dá para ativar depois no Personalizar Ilha."
fi
