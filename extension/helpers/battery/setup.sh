#!/bin/bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Installs (or removes) the battery helper and its polkit action. Run as
# root, through pkexec: `pkexec bash setup.sh install <this folder>`.
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin

LIBEXEC=/usr/local/libexec/island-dynamic-linux
HELPER=$LIBEXEC/battery-helper
POLICY=/usr/share/polkit-1/actions/io.github.devrenatovieira.IslandDynamicLinux.battery.policy

[ "$(id -u)" = 0 ] || { echo "rode como root (pkexec)" >&2; exit 1; }

case "${1:-}" in
install)
    src=${2:?pasta do ajudante}
    [ -f "$src/battery-helper" ] && [ -f "$src/io.github.devrenatovieira.IslandDynamicLinux.battery.policy" ] \
        || { echo "arquivos do ajudante não encontrados em $src" >&2; exit 1; }
    install -d -m 755 -o root -g root "$LIBEXEC"
    install -m 755 -o root -g root "$src/battery-helper" "$HELPER"
    install -m 644 -o root -g root "$src/io.github.devrenatovieira.IslandDynamicLinux.battery.policy" "$POLICY"
    echo "ajudante de bateria instalado"
    ;;
uninstall)
    rm -f "$HELPER" "$POLICY"
    rmdir "$LIBEXEC" 2>/dev/null || true
    echo "ajudante de bateria removido"
    ;;
*)
    echo "uso: $0 install <pasta> | uninstall" >&2
    exit 1
    ;;
esac
