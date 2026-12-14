// SPDX-License-Identifier: GPL-3.0-or-later
import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {buildBackup, parseBackup} from './lib/backup.js';
import {HELPER} from './lib/battery.js';
import {_, fmt, ngettext} from './lib/i18n.js';
import {CUSTOM_ID, copyCustomImage, normalizeDisplayName, parseManifest} from './lib/profile.js';
import {DEFAULT_ACTION_ICON, addAction, normalizeActions, removeAction} from './lib/quickactions.js';
import {wrappedPage} from './wrappedPage.js';

const TAB_LABELS = {
    home: _('Início'), media: _('Música'), apps: _('Apps e janelas'), controls: _('Controles'),
    ai: _('Inteligência artificial'), notifications: _('Notificações'), timer: _('Timer'),
    clipboard: _('Área de transferência'),
};

function switchRow(settings, key, title, subtitle = '') {
    const row = new Adw.SwitchRow({title, subtitle});
    settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
    return row;
}

function comboRow(settings, key, title, options, subtitle = '') {
    const model = new Gtk.StringList();
    for (const [, label] of options)
        model.append(label);
    const row = new Adw.ComboRow({title, subtitle, model});
    const sync = () => {
        const i = options.findIndex(([v]) => v === settings.get_string(key));
        row.selected = Math.max(0, i);
    };
    sync();
    settings.connect(`changed::${key}`, sync);
    row.connect('notify::selected', () => settings.set_string(key, options[row.selected][0]));
    return row;
}

function spinRow(settings, key, title, lower, upper, step, subtitle = '') {
    const row = Adw.SpinRow.new_with_range(lower, upper, step);
    row.title = title;
    row.subtitle = subtitle;
    settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
    return row;
}

/**
 * Battery protection: stop charging at a limit and run on the charger while
 * the battery rests. Switching it on the first time installs the small root
 * helper (one password prompt); after that the island changes it freely.
 */
function batteryGroup(settings, extensionPath) {
    const group = new Adw.PreferencesGroup({
        title: _('Bateria'),
        description: _('Na tomada, o notebook usa só a energia do carregador e a bateria fica em repouso'),
    });
    const supported = ['BAT0', 'BAT1', 'BAT2', 'BATT', 'BATC'].some(n =>
        GLib.file_test(`/sys/class/power_supply/${n}/charge_control_end_threshold`, GLib.FileTest.EXISTS));
    if (!supported) {
        group.add(new Adw.ActionRow({title: _('Este computador não permite limitar a carga da bateria')}));
        return group;
    }
    const row = new Adw.SwitchRow({title: _('Proteger bateria'),
        subtitle: _('Para de carregar no limite; a primeira vez pede a senha de administrador')});
    row.active = settings.get_boolean('battery-protect');
    let busy = false;
    row.connect('notify::active', () => {
        if (busy || row.active === settings.get_boolean('battery-protect'))
            return;
        if (!row.active || GLib.file_test(HELPER, GLib.FileTest.IS_EXECUTABLE)) {
            settings.set_boolean('battery-protect', row.active);
            return;
        }
        // first time: install the helper (pkexec asks for the password)
        busy = true;
        const dir = GLib.build_filenamev([extensionPath, 'helpers', 'battery']);
        try {
            const proc = Gio.Subprocess.new(['pkexec', '/bin/bash', `${dir}/setup.sh`, 'install', dir], Gio.SubprocessFlags.NONE);
            proc.wait_check_async(null, (p, res) => {
                let ok = false;
                try {
                    ok = p.wait_check_finish(res);
                } catch {}
                busy = false;
                if (ok)
                    settings.set_boolean('battery-protect', true);
                else
                    row.active = false;
            });
        } catch {
            busy = false;
            row.active = false;
        }
    });
    settings.connect('changed::battery-protect', () => {
        if (!busy)
            row.active = settings.get_boolean('battery-protect');
    });
    group.add(row);
    group.add(spinRow(settings, 'battery-charge-end', _('Para de carregar em (%)'), 50, 100, 1, _('100 = carga completa')));
    group.add(spinRow(settings, 'battery-charge-start', _('Volta a carregar abaixo de (%)'), 40, 99, 1,
        _('Dell aceita de 50 a 95, sempre 5 abaixo do limite')));
    group.add(switchRow(settings, 'battery-rest-toast', _('Avisar quando a bateria entra em repouso')));
    group.add(switchRow(settings, 'controls-battery-tile', _('Botão nos Controles')));
    return group;
}

/** Screen picker: '' follows the primary screen, otherwise a connector (DP-1, eDP-1…). */
function monitorRow(settings) {
    const options = [['', _('Tela principal (segue a principal do sistema)')]];
    const monitors = Gdk.Display.get_default()?.get_monitors();
    for (let i = 0; i < (monitors?.get_n_items() ?? 0); i++) {
        const m = monitors.get_item(i);
        const connector = m.get_connector?.() ?? '';
        if (!connector)
            continue;
        const geo = m.get_geometry();
        const name = m.get_description?.() || m.get_model?.() || connector;
        options.push([connector, `${name} — ${connector} (${geo.width}×${geo.height})`]);
    }
    const current = settings.get_string('monitor');
    if (current && !options.some(([c]) => c === current))
        options.push([current, fmt(_('{screen} (desconectada agora)'), {screen: current})]);
    return comboRow(settings, 'monitor', _('Tela'), options, _('Ou arraste a ilha até a outra tela'));
}

/** Name on the island: saved (trimmed, max 24) when applied. */
function nameRow(settings) {
    const row = new Adw.EntryRow({title: _('Nome na ilha'), show_apply_button: true});
    row.text = settings.get_string('display-name');
    row.connect('apply', () => {
        row.text = normalizeDisplayName(row.text);
        settings.set_string('display-name', row.text);
    });
    return row;
}

/** Picture-card gallery of every character plus "Minha imagem…". */
function characterGallery(settings, dir, window) {
    let manifest;
    try {
        const [, bytes] = dir.get_child('characters.json').load_contents(null);
        manifest = parseManifest(new TextDecoder().decode(bytes));
    } catch {
        manifest = parseManifest('');
    }
    const flow = new Gtk.FlowBox({
        selection_mode: Gtk.SelectionMode.SINGLE, max_children_per_line: 4, min_children_per_line: 3,
        homogeneous: true, row_spacing: 12, column_spacing: 12,
        margin_top: 12, margin_bottom: 12, margin_start: 12, margin_end: 12,
    });
    const card = (picture, title) => {
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 6, margin_top: 8, margin_bottom: 8});
        box.append(picture);
        box.append(new Gtk.Label({label: title, css_classes: ['caption']}));
        const child = new Gtk.FlowBoxChild({child: box});
        flow.append(child);
        return child;
    };
    const image = path => {
        const img = Gtk.Image.new_from_file(path);
        img.pixel_size = 64;
        return img;
    };
    const ids = new Map();
    for (const c of manifest)
        ids.set(card(image(dir.get_child(c.file).get_path()), c.name), c.id);

    const customImage = new Gtk.Image({icon_name: 'list-add-symbolic', pixel_size: 64});
    const syncCustom = () => {
        const path = settings.get_string('character-image');
        if (path && GLib.file_test(path, GLib.FileTest.EXISTS))
            customImage.set_from_file(path);
        else
            customImage.icon_name = 'list-add-symbolic';
        customImage.pixel_size = 64;
    };
    syncCustom();
    const customChild = card(customImage, _('Minha imagem…'));
    ids.set(customChild, CUSTOM_ID);

    let syncing = false;
    const sync = () => {
        const id = settings.get_string('character');
        const child = [...ids].find(([, v]) => v === id)?.[0] ?? flow.get_child_at_index(0);
        syncing = true;
        flow.select_child(child);
        syncing = false;
    };
    const pick = () => {
        const filters = new Gio.ListStore({item_type: Gtk.FileFilter});
        const filter = new Gtk.FileFilter({name: _('Imagens PNG ou SVG')});
        filter.add_mime_type('image/png');
        filter.add_mime_type('image/svg+xml');
        filters.append(filter);
        const dialog = new Gtk.FileDialog({title: _('Escolha a imagem do mascote'), filters, default_filter: filter});
        dialog.open(window, null, (d, res) => {
            try {
                const path = copyCustomImage(d.open_finish(res), GLib.get_user_data_dir());
                settings.set_string('character-image', path);
                settings.set_string('character', CUSTOM_ID);
            } catch (e) {
                if (!e.matches?.(Gtk.DialogError, Gtk.DialogError.DISMISSED))
                    console.warn(`[ilha] imagem: ${e.message}`);
            }
            sync();
        });
    };
    flow.connect('child-activated', (f, child) => {
        if (syncing)
            return;
        if (child === customChild)
            pick();
        else
            settings.set_string('character', ids.get(child));
    });
    const handlers = [
        settings.connect('changed::character', sync),
        settings.connect('changed::character-image', syncCustom),
    ];
    flow.connect('destroy', () => handlers.forEach(h => settings.disconnect(h)));
    sync();
    return flow;
}

/** Quick actions (name, command, icon) for the Controls tab: add and remove. */
function quickActionsGroup(settings) {
    const group = new Adw.PreferencesGroup({
        title: _('Ações rápidas'),
        description: _('Pílulas na aba Controles que rodam um comando seu (com sh -c). Sem nenhuma, a fileira some.'),
    });
    const tuples = () => settings.get_value('quick-actions').deepUnpack();
    const save = list => settings.set_value('quick-actions', new GLib.Variant('a(sss)', list));
    const name = new Adw.EntryRow({title: _('Nome')});
    const command = new Adw.EntryRow({title: _('Comando (ex.: gnome-terminal)')});
    const icon = new Adw.EntryRow({title: fmt(_('Ícone (opcional, ex.: {icon})'), {icon: DEFAULT_ACTION_ICON})});
    const addRow = new Adw.ActionRow({title: _('Adicionar ação')});
    const add = new Gtk.Button({label: _('Adicionar'), valign: Gtk.Align.CENTER, css_classes: ['suggested-action']});
    add.connect('clicked', () => {
        const list = addAction(tuples(), {name: name.text, command: command.text, icon: icon.text});
        if (!list)
            return;
        save(list);
        name.text = command.text = icon.text = '';
    });
    addRow.add_suffix(add);
    for (const r of [name, command, icon, addRow])
        group.add(r);
    const rows = [];
    const rebuild = () => {
        for (const r of rows)
            group.remove(r);
        rows.length = 0;
        const raw = tuples();
        // indexes follow the stored list, so a skipped (invalid) entry never shifts a removal
        raw.forEach((t, i) => {
            const [a] = normalizeActions([t]);
            if (!a)
                return;
            const row = new Adw.ActionRow({title: GLib.markup_escape_text(a.name, -1), subtitle: GLib.markup_escape_text(a.command, -1)});
            row.add_prefix(new Gtk.Image({icon_name: a.icon}));
            const remove = new Gtk.Button({icon_name: 'user-trash-symbolic', valign: Gtk.Align.CENTER, css_classes: ['flat'], tooltip_text: _('Remover')});
            remove.connect('clicked', () => save(removeAction(tuples(), i)));
            row.add_suffix(remove);
            group.add(row);
            rows.push(row);
        });
    };
    rebuild();
    const id = settings.connect('changed::quick-actions', rebuild);
    group.connect('destroy', () => settings.disconnect(id));
    return group;
}

export default class DynamicIslandPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const charDir = Gio.File.new_for_path(this.path).get_child('characters');
        window.set_default_size(640, 760);

        // ---------------------------------------------------------- Perfil
        const profile = new Adw.PreferencesPage({title: _('Perfil'), icon_name: 'avatar-default-symbolic'});
        const you = new Adw.PreferencesGroup({title: _('Você'), description: _('O nome aparece no meio da ilha. Deixe vazio para não mostrar nada.')});
        you.add(nameRow(settings));
        profile.add(you);
        const chars = new Adw.PreferencesGroup({
            title: _('Mascote'),
            description: _('Quem pula ao lado da ilha para te avisar. Escolha um personagem ou use uma imagem sua (PNG ou SVG).'),
        });
        chars.add(switchRow(settings, 'enable-mascot', _('Mostrar o mascote'), _('Clique nele para abrir o aviso')));
        chars.add(characterGallery(settings, charDir, window));
        profile.add(chars);
        window.add(profile);

        // ---------------------------------------------------------- Geral
        const general = new Adw.PreferencesPage({title: _('Geral'), icon_name: 'preferences-system-symbolic'});
        const place = new Adw.PreferencesGroup({title: _('Posição'), description: _('Onde a ilha mora na tela')});
        place.add(monitorRow(settings));
        place.add(comboRow(settings, 'position', _('Posição'), [
            ['panel', _('Dentro do painel superior')],
            ['below-panel', _('Flutuando abaixo do painel')],
            ['top-edge', _('Colada na borda (estilo notch)')],
            ['free', _('Livre: qualquer lugar da tela')],
        ]));
        const presets = new Adw.ActionRow({
            title: _('Mover para'),
            subtitle: _('Ou arraste a própria ilha com o mouse para onde quiser'),
        });
        const spots = [
            ['↖', 0.08, 0.04], ['↑', 0.5, 0.04], ['↗', 0.92, 0.04],
            ['↙', 0.08, 0.96], ['↓', 0.5, 0.96], ['↘', 0.92, 0.96],
        ];
        for (const [glyph, fx, fy] of spots) {
            const b = new Gtk.Button({label: glyph, valign: Gtk.Align.CENTER, css_classes: ['flat']});
            b.connect('clicked', () => {
                settings.set_double('free-x', fx);
                settings.set_double('free-y', fy);
                settings.set_string('position', 'free');
            });
            presets.add_suffix(b);
        }
        place.add(presets);
        place.add(spinRow(settings, 'vertical-offset', _('Ajuste vertical'), -20, 80, 1, _('Pixels a mais ou a menos')));
        place.add(comboRow(settings, 'idle-content', _('Em repouso mostrar'), [
            ['clock', _('Relógio')], ['clock-date', _('Data e relógio')], ['empty', _('Nada (só a pílula)')],
        ]));
        place.add(switchRow(settings, 'show-seconds', _('Mostrar segundos no relógio')));
        place.add(switchRow(settings, 'clock-in-live', _('Horário durante atividades'), _('Música, timer e agentes não escondem o relógio')));
        place.add(switchRow(settings, 'idle-status-icons', _('Wi-Fi, som e bateria na ilha'), _('Clique neles para abrir os controles')));
        place.add(switchRow(settings, 'hide-panel-clock', _('Esconder o relógio do painel'), _('A ilha assume o relógio quando está dentro do painel')));
        place.add(switchRow(settings, 'show-in-fullscreen', _('Mostrar sobre tela cheia'), _('Desligado: em jogos e vídeos o GNOME mostra seus avisos padrão')));
        general.add(place);

        const takeover = new Adw.PreferencesGroup({
            title: _('Substituir o painel do Ubuntu'),
            description: _('A ilha assume o canto superior direito e a central de notificações. Desligue para voltar ao padrão.'),
        });
        takeover.add(switchRow(settings, 'hide-system-icons', _('Ícones do sistema (Wi-Fi, som, bateria)'), _('Some do canto; Super+S abre os controles na ilha')));
        takeover.add(switchRow(settings, 'hide-tray-icons', _('Ícones de apps da bandeja'), _('Vão para a aba Início da ilha; o menu de cada um continua abrindo')));
        takeover.add(switchRow(settings, 'replace-date-menu', _('Central de notificações e calendário'), _('Clique no relógio, Super+V e botão direito abrem a central da ilha')));
        general.add(takeover);

        const behaviour = new Adw.PreferencesGroup({title: _('Comportamento')});
        behaviour.add(switchRow(settings, 'expand-on-hover', _('Abrir ao passar o mouse'), _('Um clique fixa aberta; avisos com botões não são cobertos')));
        behaviour.add(switchRow(settings, 'notification-hover-preview', _('Prévia da notificação no mouse'), _('Mostra o texto inteiro; some quando o mouse sai')));
        behaviour.add(switchRow(settings, 'tab-switch-on-hover', _('Passar o mouse nas abas troca de aba'), _('Desligado: clique na aba para selecioná-la')));
        behaviour.add(switchRow(settings, 'media-hover-solo', _('Mouse no ícone da música abre só o player'), _('Sem as outras abas, só a música')));
        behaviour.add(switchRow(settings, 'click-opens-solo', _('Clicar numa atividade abre só a tela dela'), _('Sem a barra de abas; desligado, abre a ilha inteira nessa aba')));
        behaviour.add(switchRow(settings, 'marquee-names', _('Nomes longos rolam como letreiro'), _('Desligado: o nome é cortado com reticências')));
        behaviour.add(switchRow(settings, 'home-storage', _('Armazenamento na aba Início'), _('Clique nele para ver todos os discos')));
        behaviour.add(switchRow(settings, 'home-recent-files', _('Arquivos recentes na aba Início'), _('Os últimos 5 abertos; um clique abre com o app padrão')));
        behaviour.add(switchRow(settings, 'home-note', _('Nota rápida na aba Início'), _('Salva só neste computador, em ~/.local/share/island-dynamic-linux/note.txt')));
        behaviour.add(switchRow(settings, 'show-logout', _('Botão Sair (encerrar sessão)'), _('Junto de Suspender, Reiniciar e Desligar; o GNOME pede confirmação')));
        behaviour.add(switchRow(settings, 'controls-audio-tiles', _('Saída de áudio e microfone nos controles'), _('Logo abaixo de Wi-Fi e Bluetooth')));
        behaviour.add(spinRow(settings, 'hover-delay', _('Atraso do hover (ms)'), 0, 2000, 50));
        behaviour.add(spinRow(settings, 'collapse-delay', _('Recolher após sair (ms)'), 0, 5000, 50));
        behaviour.add(comboRow(settings, 'scroll-action', _('Rolar sobre a ilha'), [
            ['volume', _('Muda o volume')], ['tracks', _('Troca de música')], ['none', _('Nada')],
        ]));
        behaviour.add(switchRow(settings, 'touchpad-swipe-tracks', _('Deslizar dois dedos troca de música'), _('No touchpad, na horizontal sobre a ilha recolhida; a rolagem vertical segue a opção acima')));
        general.add(behaviour);
        general.add(quickActionsGroup(settings));

        const keys = new Adw.PreferencesGroup({
            title: _('Atalhos'),
            description: _('Clique em qualquer parte: abre · Mouse em cima: abre (clique para fixar) · Botão do meio: tocar/pausar · Botão direito: notificações e agenda · Esc: fecha · ←/→: abas · 1–9: janela na aba Apps'),
        });
        for (const [key, title] of [['toggle-shortcut', _('Abrir/fechar a ilha')], ['apps-shortcut', _('Trocar de app')], ['assistant-shortcut', _('Check-up do mascote')], ['clipboard-shortcut', _('Histórico da área de transferência')]]) {
            const row = new Adw.EntryRow({title, show_apply_button: true});
            row.text = settings.get_strv(key)[0] ?? '';
            row.connect('apply', () => {
                const [ok] = Gtk.accelerator_parse(row.text);
                if (ok || !row.text)
                    settings.set_strv(key, row.text ? [row.text] : []);
            });
            keys.add(row);
        }
        general.add(keys);

        // export / import every preference as a JSON file
        const backup = new Adw.PreferencesGroup({title: _('Backup das configurações'), description: _('Leve sua ilha para outro computador')});
        const schema = settings.settings_schema;
        const say = title => window.add_toast(new Adw.Toast({title, timeout: 3}));
        const jsonFilter = new Gtk.FileFilter({name: _('Backup da Ilha (JSON)')});
        jsonFilter.add_pattern('*.json');
        const filters = new Gio.ListStore({item_type: Gtk.FileFilter});
        filters.append(jsonFilter);
        const exportRow = new Adw.ActionRow({title: _('Exportar'), subtitle: _('Salva todas as opções num arquivo .json')});
        const exportButton = new Gtk.Button({label: _('Exportar…'), valign: Gtk.Align.CENTER});
        exportButton.connect('clicked', () => {
            const dialog = new Gtk.FileDialog({title: _('Exportar configurações'), initial_name: 'ilha-dinamica.json', filters});
            dialog.save(window, null, (d, res) => {
                let file;
                try {
                    file = d.save_finish(res);
                } catch {
                    return; // cancelled
                }
                try {
                    const json = buildBackup(schema.list_keys(), k => settings.get_value(k).print(true));
                    file.replace_contents(new TextEncoder().encode(json), null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
                    say(_('Configurações exportadas'));
                } catch (e) {
                    say(fmt(_('Não foi possível exportar: {error}'), {error: e.message}));
                }
            });
        });
        exportRow.add_suffix(exportButton);
        backup.add(exportRow);
        const importRow = new Adw.ActionRow({title: _('Importar'), subtitle: _('Aplica as opções de um backup; valores inválidos são ignorados')});
        const importButton = new Gtk.Button({label: _('Importar…'), valign: Gtk.Align.CENTER});
        importButton.connect('clicked', () => {
            const dialog = new Gtk.FileDialog({title: _('Importar configurações'), filters});
            dialog.open(window, null, (d, res) => {
                let file;
                try {
                    file = d.open_finish(res);
                } catch {
                    return; // cancelled
                }
                try {
                    const [, bytes] = file.load_contents(null);
                    let applied = 0, skipped = 0;
                    for (const [key, text] of parseBackup(new TextDecoder().decode(bytes), schema.list_keys())) {
                        const info = schema.get_key(key);
                        let value = null;
                        try {
                            value = GLib.Variant.parse(info.get_value_type(), text, null, null);
                        } catch {}
                        if (value && info.range_check(value)) {
                            settings.set_value(key, value);
                            applied++;
                        } else {
                            skipped++;
                        }
                    }
                    say(skipped
                        ? fmt(ngettext('{applied} opção importada, {skipped} ignorada', '{applied} opções importadas, {skipped} ignoradas', applied), {applied, skipped})
                        : fmt(ngettext('{applied} opção importada', '{applied} opções importadas', applied), {applied}));
                } catch (e) {
                    say(e.message);
                }
            });
        });
        importRow.add_suffix(importButton);
        backup.add(importRow);
        general.add(backup);
        window.add(general);

        // ---------------------------------------------------------- Visual
        const look = new Adw.PreferencesPage({title: _('Visual'), icon_name: 'applications-graphics-symbolic'});
        const motion = new Adw.PreferencesGroup({title: _('Movimento e cor')});
        motion.add(comboRow(settings, 'motion', _('Animação de mola'), [
            ['smooth', _('Suave')], ['normal', _('Natural (recomendado)')], ['snappy', _('Rápida')],
        ], _('Física real: a ilha mantém o impulso quando muda de forma no meio do caminho')));
        motion.add(comboRow(settings, 'live-animations', _('Equalizador e brilho da IA'), [
            ['light', _('Leves (recomendado)')], ['smooth', _('Suaves')], ['off', _('Parados')],
        ], _('Leves redesenham poucas vezes por segundo e quase não gastam CPU; suaves gastam mais')));
        const colorRow = new Adw.ActionRow({title: _('Cor de destaque')});
        const rgba = new Gdk.RGBA();
        rgba.parse(settings.get_string('accent-color'));
        const color = new Gtk.ColorDialogButton({dialog: new Gtk.ColorDialog({with_alpha: false}), rgba, valign: Gtk.Align.CENTER});
        color.connect('notify::rgba', () => {
            const c = color.rgba;
            const hex = v => Math.round(v * 255).toString(16).padStart(2, '0');
            settings.set_string('accent-color', `#${hex(c.red)}${hex(c.green)}${hex(c.blue)}`);
        });
        colorRow.add_suffix(color);
        motion.add(colorRow);
        motion.add(switchRow(settings, 'media-glow', _('Brilho com a cor da capa'), _('A ilha ganha um halo na cor do álbum que está tocando')));
        motion.add(switchRow(settings, 'media-tint', _('Ilha na cor da capa'), _('Com música em destaque, o fundo da ilha fica num tom escuro da cor do álbum')));
        motion.add(spinRow(settings, 'island-opacity', _('Opacidade do fundo (%)'), 60, 100, 1));
        motion.add(comboRow(settings, 'text-size', _('Tamanho do texto'), [
            ['small', _('Pequeno')], ['normal', _('Normal')], ['large', _('Grande')], ['larger', _('Muito grande')],
        ], _('Vale para tudo na ilha; nos maiores, a ilha aberta fica mais larga')));
        motion.add(comboRow(settings, 'theme', _('Tema'), [
            ['classic', _('Clássico')], ['glass', _('Vidro (translúcido com desfoque)')],
            ['glow', _('Contorno brilhante')], ['minimal', _('Minimalista')],
        ], _('A cor da capa, a opacidade e a cor de destaque continuam valendo')));
        motion.add(switchRow(settings, 'motion-follow-system', _('Seguir "Reduzir animação" do sistema'), _('Com as animações do sistema desligadas, a ilha muda de forma na hora, sem quicar')));
        look.add(motion);

        const tabs = new Adw.PreferencesGroup({title: _('Abas da ilha expandida'), description: _('Ligue, desligue e reordene')});
        const tabRows = [];
        const rebuildTabs = () => {
            for (const r of tabRows)
                tabs.remove(r);
            tabRows.length = 0;
            const enabled = settings.get_strv('tabs');
            const all = [...enabled, ...Object.keys(TAB_LABELS).filter(t => !enabled.includes(t))];
            all.forEach(id => {
                const row = new Adw.ActionRow({title: TAB_LABELS[id]});
                const sw = new Gtk.Switch({active: enabled.includes(id), valign: Gtk.Align.CENTER});
                sw.connect('notify::active', () => {
                    const cur = settings.get_strv('tabs').filter(t => t !== id);
                    if (sw.active)
                        cur.push(id);
                    if (cur.length)
                        settings.set_strv('tabs', cur);
                    else
                        sw.active = true;
                });
                const up = new Gtk.Button({icon_name: 'go-up-symbolic', valign: Gtk.Align.CENTER, css_classes: ['flat'], sensitive: enabled.indexOf(id) > 0});
                up.connect('clicked', () => {
                    const cur = settings.get_strv('tabs');
                    const i = cur.indexOf(id);
                    if (i > 0) {
                        [cur[i - 1], cur[i]] = [cur[i], cur[i - 1]];
                        settings.set_strv('tabs', cur);
                    }
                });
                row.add_suffix(up);
                row.add_suffix(sw);
                tabs.add(row);
                tabRows.push(row);
            });
        };
        rebuildTabs();
        settings.connect('changed::tabs', rebuildTabs);
        look.add(tabs);
        window.add(look);

        // ------------------------------------------------------ Atividades
        const act = new Adw.PreferencesPage({title: _('Atividades'), icon_name: 'emblem-synchronizing-symbolic'});
        const live = new Adw.PreferencesGroup({title: _('Atividades ao vivo e avisos')});
        live.add(switchRow(settings, 'enable-sentinel', _('Mascote vigia o sistema'), _('Avisa de memória cheia, disco acabando, CPU quente ou travada e serviços com falha')));
        live.add(switchRow(settings, 'enable-media', _('Música'), _('Capa + equalizador enquanto toca (qualquer player MPRIS)')));
        live.add(switchRow(settings, 'track-change-toast', _('Avisar troca de faixa')));
        live.add(switchRow(settings, 'media-any-audio', _('Som de qualquer app'), _('Jogos, chamadas, páginas e players sem MPRIS também aparecem (precisa de pactl e parec)')));
        live.add(switchRow(settings, 'media-rotate', _('Várias coisas tocando: mostrar uma de cada vez'), _('A pílula mostra o nome inteiro de cada uma e passa para a próxima')));
        live.add(switchRow(settings, 'web-video-seek', _('Botões ±10 s em vídeos da web'), _('Quando o site não tem próxima/anterior')));
        live.add(switchRow(settings, 'web-site-icon', _('Ícone do site que está tocando'), _('Baixa o favicon do site uma vez e guarda')));
        live.add(switchRow(settings, 'enable-osd', _('Volume e brilho'), _('Substitui o pop-up padrão do GNOME')));
        live.add(switchRow(settings, 'enable-notifications', _('Notificações na ilha')));
        live.add(spinRow(settings, 'notification-timeout', _('Notificações somem após (ms)'), 0, 60000, 100, _('Mesmo com o mouse em cima ou urgentes; 0 = sem limite. Continuam na central')));
        live.add(switchRow(settings, 'replace-notification-banners', _('Substituir banners do GNOME'), _('Os banners padrão voltam automaticamente em tela cheia')));
        live.add(switchRow(settings, 'enable-battery', _('Bateria'), _('Carregador conectado, carga completa e bateria fraca')));
        live.add(switchRow(settings, 'enable-bluetooth', _('Bluetooth'), _('Fones e dispositivos conectando')));
        live.add(switchRow(settings, 'enable-network', _('Rede'), _('Conectou / ficou offline')));
        live.add(switchRow(settings, 'enable-recording', _('Gravação de tela'), _('Ponto vermelho com o tempo; clique para parar')));
        live.add(switchRow(settings, 'enable-timer', _('Timer')));
        live.add(switchRow(settings, 'timer-focus-dnd', _('Foco liga o Não perturbe'), _('Enquanto o Pomodoro Foco roda; depois volta como estava')));
        live.add(switchRow(settings, 'enable-privacy', _('Indicador de privacidade'), _('Ponto laranja (microfone), verde (câmera) e roxo (tela compartilhada) com o nome do app')));
        live.add(switchRow(settings, 'privacy-call-timer', _('Tempo de chamada'), _('Com o microfone ou a câmera em uso, mostra há quanto tempo a chamada está rolando')));
        live.add(switchRow(settings, 'enable-meetings', _('Próxima reunião'), _('Da agenda do GNOME; botão Entrar quando houver link do Meet, Teams ou Zoom')));
        live.add(spinRow(settings, 'meeting-lead-minutes', _('Mostrar a reunião antes (min)'), 1, 60, 1));
        live.add(switchRow(settings, 'enable-progress', _('Progresso de apps'), _('Downloads e cópias de arquivos com anel de progresso')));
        live.add(switchRow(settings, 'download-finished-toast', _('Avisar download concluído'), _('Com Abrir e Mostrar na pasta')));
        live.add(switchRow(settings, 'enable-clipboard', _('Histórico da área de transferência'), _('Super+Alt+V mostra os últimos 7 itens copiados; fica só na memória e ignora senhas')));
        live.add(switchRow(settings, 'clipboard-paste-on-select', _('Escolher um item já cola'), _('Desligado: só copia, e você cola com Ctrl+V')));
        live.add(switchRow(settings, 'clipboard-copy-toast', _('Aviso ao copiar'), _('A ilha mostra rapidamente o que foi copiado')));
        act.add(live);
        act.add(batteryGroup(settings, this.path));

        // per-app notification rules, for every app that has notified
        const rules = new Adw.PreferencesGroup({
            title: _('Notificações por app'),
            description: _('Silenciar: fica só na central. Fixar: o aviso fica na ilha até você responder.'),
        });
        const RULE_OPTIONS = [['normal', _('Normal')], ['mute', _('Silenciar')], ['pin', _('Fixar')]];
        let ruleRows = [];
        const rebuildRules = () => {
            ruleRows.forEach(r => rules.remove(r));
            ruleRows = [];
            const apps = settings.get_strv('notification-seen-apps');
            if (!apps.length) {
                const empty = new Adw.ActionRow({title: _('Nenhum app notificou ainda')});
                ruleRows.push(empty);
                rules.add(empty);
                return;
            }
            const current = settings.get_value('notification-app-rules').deepUnpack();
            for (const app of apps) {
                const model = new Gtk.StringList();
                RULE_OPTIONS.forEach(([, text]) => model.append(text));
                const row = new Adw.ComboRow({title: app, model});
                row.selected = Math.max(0, RULE_OPTIONS.findIndex(([v]) => v === (current[app] ?? 'normal')));
                row.connect('notify::selected', () => {
                    const next = settings.get_value('notification-app-rules').deepUnpack();
                    const value = RULE_OPTIONS[row.selected]?.[0] ?? 'normal';
                    if (value === 'normal')
                        delete next[app];
                    else
                        next[app] = value;
                    settings.set_value('notification-app-rules', new GLib.Variant('a{ss}', next));
                });
                ruleRows.push(row);
                rules.add(row);
            }
        };
        rebuildRules();
        settings.connect('changed::notification-seen-apps', rebuildRules);
        act.add(rules);

        const ai = new Adw.PreferencesGroup({
            title: _('Inteligência artificial'),
            description: _('Claude Code é detectado sozinho. Para outras IAs use tools/island-agent (veja o README). Tudo é lido localmente.'),
        });
        ai.add(switchRow(settings, 'enable-ai', _('Agentes de IA na ilha'), _('Mostra quando um agente está trabalhando ou esperando você')));
        ai.add(switchRow(settings, 'ai-usage-countdown', _('Tempo até renovar o limite de 5 h'), _('Na pílula: "3h15 30%" em vez de "5h 30%"')));
        ai.add(switchRow(settings, 'ai-finish-toast', _('Avisar quando um agente termina'), _('Não avisa se o terminal dele já está em foco')));
        ai.add(switchRow(settings, 'ai-finish-diff', _('Resumo do que mudou ao terminar'), _('"Terminou · 4 arquivos (+120 −30)" pelo git diff da pasta, com botão Ver diff')));
        ai.add(switchRow(settings, 'ai-usage-alerts', _('Avisar ao chegar perto do limite'), _('Ao passar de 80% e de 95% da janela de 5 h ou semanal; uma vez por janela')));
        ai.add(switchRow(settings, 'ai-cost', _('Custo estimado do dia'), _('Na aba IA: quanto os tokens de hoje custariam no preço de API')));
        ai.add(switchRow(settings, 'ai-rotate-agents', _('Vários agentes: mostrar um de cada vez'), _('A pílula alterna entre eles a cada 4 s; desligado mostra "N agentes"')));
        ai.add(switchRow(settings, 'ai-idle-icon', _('Agentes parados: só o ícone da IA'), _('Sem o nome da sessão; música e outras atividades ficam na frente')));
        ai.add(switchRow(settings, 'ai-process-scan', _('Detectar outras IAs pelos processos'), 'Codex, Gemini, Aider, OpenCode, Ollama, Cursor, Copilot, Goose, Qwen'));
        ai.add(spinRow(settings, 'ai-usage-interval', _('Atualizar uso de tokens a cada (min)'), 1, 120, 1));
        act.add(ai);
        window.add(act);

        // the user's own Claude recap (built locally by the bundled generator)
        window.add(wrappedPage(this.path, window));

        if (!settings.get_boolean('onboarded'))
            this._welcome(window, settings, charDir);
    }

    /** First run: name and character, then the usual pages. */
    _welcome(window, settings, charDir) {
        const name = nameRow(settings);
        const group = new Adw.PreferencesGroup();
        group.add(name);
        group.add(characterGallery(settings, charDir, window));
        const start = new Gtk.Button({label: _('Começar'), css_classes: ['suggested-action', 'pill'], halign: Gtk.Align.CENTER, margin_top: 18});
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 12, margin_bottom: 24, margin_start: 12, margin_end: 12});
        box.append(new Gtk.Image({icon_name: 'avatar-default-symbolic', pixel_size: 96, margin_top: 24, css_classes: ['dim-label']}));
        box.append(new Gtk.Label({label: _('Bem-vindo à Ilha Dinâmica'), css_classes: ['title-1'], wrap: true, justify: Gtk.Justification.CENTER}));
        box.append(new Gtk.Label({
            label: _('Escolha como a ilha vai te chamar e quem vai pular ao lado dela para te avisar das coisas. Dá para mudar tudo depois aqui mesmo.'),
            wrap: true, justify: Gtk.Justification.CENTER, css_classes: ['dim-label'],
        }));
        box.append(group);
        box.append(start);
        const view = new Adw.ToolbarView({content: new Gtk.ScrolledWindow({child: new Adw.Clamp({child: box}), vexpand: true})});
        view.add_top_bar(new Adw.HeaderBar());
        const page = new Adw.NavigationPage({title: _('Boas-vindas'), child: view});
        start.connect('clicked', () => {
            settings.set_string('display-name', normalizeDisplayName(name.text));
            settings.set_boolean('onboarded', true);
            window.pop_subpage();
        });
        window.push_subpage(page);
    }
}
