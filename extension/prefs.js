// SPDX-License-Identifier: GPL-3.0-or-later
import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {CUSTOM_ID, copyCustomImage, normalizeDisplayName, parseManifest} from './lib/profile.js';

const TAB_LABELS = {
    home: 'Início', media: 'Música', apps: 'Apps e janelas', controls: 'Controles',
    ai: 'Inteligência artificial', notifications: 'Notificações', timer: 'Timer',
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

/** Screen picker: '' follows the primary screen, otherwise a connector (DP-1, eDP-1…). */
function monitorRow(settings) {
    const options = [['', 'Tela principal (segue a principal do sistema)']];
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
        options.push([current, `${current} (desconectada agora)`]);
    return comboRow(settings, 'monitor', 'Tela', options, 'Ou arraste a ilha até a outra tela');
}

/** Name on the island: saved (trimmed, max 24) when applied. */
function nameRow(settings) {
    const row = new Adw.EntryRow({title: 'Nome na ilha', show_apply_button: true});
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
    const customChild = card(customImage, 'Minha imagem…');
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
        const filter = new Gtk.FileFilter({name: 'Imagens PNG ou SVG'});
        filter.add_mime_type('image/png');
        filter.add_mime_type('image/svg+xml');
        filters.append(filter);
        const dialog = new Gtk.FileDialog({title: 'Escolha a imagem do mascote', filters, default_filter: filter});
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

export default class DynamicIslandPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const charDir = Gio.File.new_for_path(this.path).get_child('characters');
        window.set_default_size(640, 760);

        // ---------------------------------------------------------- Perfil
        const profile = new Adw.PreferencesPage({title: 'Perfil', icon_name: 'avatar-default-symbolic'});
        const you = new Adw.PreferencesGroup({title: 'Você', description: 'O nome aparece no meio da ilha. Deixe vazio para não mostrar nada.'});
        you.add(nameRow(settings));
        profile.add(you);
        const chars = new Adw.PreferencesGroup({
            title: 'Mascote',
            description: 'Quem pula ao lado da ilha para te avisar. Escolha um personagem ou use uma imagem sua (PNG ou SVG).',
        });
        chars.add(switchRow(settings, 'enable-mascot', 'Mostrar o mascote', 'Clique nele para abrir o aviso'));
        chars.add(characterGallery(settings, charDir, window));
        profile.add(chars);
        window.add(profile);

        // ---------------------------------------------------------- Geral
        const general = new Adw.PreferencesPage({title: 'Geral', icon_name: 'preferences-system-symbolic'});
        const place = new Adw.PreferencesGroup({title: 'Posição', description: 'Onde a ilha mora na tela'});
        place.add(monitorRow(settings));
        place.add(comboRow(settings, 'position', 'Posição', [
            ['panel', 'Dentro do painel superior'],
            ['below-panel', 'Flutuando abaixo do painel'],
            ['top-edge', 'Colada na borda (estilo notch)'],
            ['free', 'Livre: qualquer lugar da tela'],
        ]));
        const presets = new Adw.ActionRow({
            title: 'Mover para',
            subtitle: 'Ou arraste a própria ilha com o mouse para onde quiser',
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
        place.add(spinRow(settings, 'vertical-offset', 'Ajuste vertical', -20, 80, 1, 'Pixels a mais ou a menos'));
        place.add(comboRow(settings, 'idle-content', 'Em repouso mostrar', [
            ['clock', 'Relógio'], ['clock-date', 'Data e relógio'], ['empty', 'Nada (só a pílula)'],
        ]));
        place.add(switchRow(settings, 'show-seconds', 'Mostrar segundos no relógio'));
        place.add(switchRow(settings, 'clock-in-live', 'Horário durante atividades', 'Música, timer e agentes não escondem o relógio'));
        place.add(switchRow(settings, 'idle-status-icons', 'Wi-Fi, som e bateria na ilha', 'Clique neles para abrir os controles'));
        place.add(switchRow(settings, 'hide-panel-clock', 'Esconder o relógio do painel', 'A ilha assume o relógio quando está dentro do painel'));
        place.add(switchRow(settings, 'show-in-fullscreen', 'Mostrar sobre tela cheia', 'Desligado: em jogos e vídeos o GNOME mostra seus avisos padrão'));
        general.add(place);

        const takeover = new Adw.PreferencesGroup({
            title: 'Substituir o painel do Ubuntu',
            description: 'A ilha assume o canto superior direito e a central de notificações. Desligue para voltar ao padrão.',
        });
        takeover.add(switchRow(settings, 'hide-system-icons', 'Ícones do sistema (Wi-Fi, som, bateria)', 'Some do canto; Super+S abre os controles na ilha'));
        takeover.add(switchRow(settings, 'hide-tray-icons', 'Ícones de apps da bandeja', 'Vão para a aba Início da ilha; o menu de cada um continua abrindo'));
        takeover.add(switchRow(settings, 'replace-date-menu', 'Central de notificações e calendário', 'Clique no relógio, Super+V e botão direito abrem a central da ilha'));
        general.add(takeover);

        const behaviour = new Adw.PreferencesGroup({title: 'Comportamento'});
        behaviour.add(switchRow(settings, 'expand-on-hover', 'Abrir ao passar o mouse', 'Um clique fixa aberta; avisos com botões não são cobertos'));
        behaviour.add(switchRow(settings, 'notification-hover-preview', 'Prévia da notificação no mouse', 'Mostra o texto inteiro; some quando o mouse sai'));
        behaviour.add(switchRow(settings, 'media-hover-solo', 'Mouse no ícone da música abre só o player', 'Sem as outras abas, só a música'));
        behaviour.add(switchRow(settings, 'marquee-names', 'Nomes longos rolam como letreiro', 'Desligado: o nome é cortado com reticências'));
        behaviour.add(switchRow(settings, 'home-storage', 'Armazenamento na aba Início', 'Clique nele para ver todos os discos'));
        behaviour.add(switchRow(settings, 'controls-audio-tiles', 'Saída de áudio e microfone nos controles', 'Logo abaixo de Wi-Fi e Bluetooth'));
        behaviour.add(spinRow(settings, 'hover-delay', 'Atraso do hover (ms)', 0, 2000, 50));
        behaviour.add(spinRow(settings, 'collapse-delay', 'Recolher após sair (ms)', 0, 5000, 50));
        behaviour.add(comboRow(settings, 'scroll-action', 'Rolar sobre a ilha', [
            ['volume', 'Muda o volume'], ['tracks', 'Troca de música'], ['none', 'Nada'],
        ]));
        general.add(behaviour);

        const keys = new Adw.PreferencesGroup({
            title: 'Atalhos',
            description: 'Clique em qualquer parte: abre · Mouse em cima: abre (clique para fixar) · Botão do meio: tocar/pausar · Botão direito: notificações e agenda · Esc: fecha · ←/→: abas · 1–9: janela na aba Apps',
        });
        for (const [key, title] of [['toggle-shortcut', 'Abrir/fechar a ilha'], ['apps-shortcut', 'Trocar de app'], ['assistant-shortcut', 'Check-up do mascote']]) {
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
        window.add(general);

        // ---------------------------------------------------------- Visual
        const look = new Adw.PreferencesPage({title: 'Visual', icon_name: 'applications-graphics-symbolic'});
        const motion = new Adw.PreferencesGroup({title: 'Movimento e cor'});
        motion.add(comboRow(settings, 'motion', 'Animação de mola', [
            ['smooth', 'Suave'], ['normal', 'Natural (recomendado)'], ['snappy', 'Rápida'],
        ], 'Física real: a ilha mantém o impulso quando muda de forma no meio do caminho'));
        const colorRow = new Adw.ActionRow({title: 'Cor de destaque'});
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
        motion.add(switchRow(settings, 'media-glow', 'Brilho com a cor da capa', 'A ilha ganha um halo na cor do álbum que está tocando'));
        motion.add(switchRow(settings, 'media-tint', 'Ilha na cor da capa', 'Com música em destaque, o fundo da ilha fica num tom escuro da cor do álbum'));
        motion.add(spinRow(settings, 'island-opacity', 'Opacidade do fundo (%)', 60, 100, 1));
        look.add(motion);

        const tabs = new Adw.PreferencesGroup({title: 'Abas da ilha expandida', description: 'Ligue, desligue e reordene'});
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
        const act = new Adw.PreferencesPage({title: 'Atividades', icon_name: 'emblem-synchronizing-symbolic'});
        const live = new Adw.PreferencesGroup({title: 'Atividades ao vivo e avisos'});
        live.add(switchRow(settings, 'enable-sentinel', 'Mascote vigia o sistema', 'Avisa de memória cheia, disco acabando, CPU quente ou travada e serviços com falha'));
        live.add(switchRow(settings, 'enable-media', 'Música', 'Capa + equalizador enquanto toca (qualquer player MPRIS)'));
        live.add(switchRow(settings, 'track-change-toast', 'Avisar troca de faixa'));
        live.add(switchRow(settings, 'web-video-seek', 'Botões ±10 s em vídeos da web', 'Quando o site não tem próxima/anterior'));
        live.add(switchRow(settings, 'web-site-icon', 'Ícone do site que está tocando', 'Baixa o favicon do site uma vez e guarda'));
        live.add(switchRow(settings, 'enable-osd', 'Volume e brilho', 'Substitui o pop-up padrão do GNOME'));
        live.add(switchRow(settings, 'enable-notifications', 'Notificações na ilha'));
        live.add(switchRow(settings, 'replace-notification-banners', 'Substituir banners do GNOME', 'Os banners padrão voltam automaticamente em tela cheia'));
        live.add(switchRow(settings, 'enable-battery', 'Bateria', 'Carregador conectado, carga completa e bateria fraca'));
        live.add(switchRow(settings, 'enable-bluetooth', 'Bluetooth', 'Fones e dispositivos conectando'));
        live.add(switchRow(settings, 'enable-network', 'Rede', 'Conectou / ficou offline'));
        live.add(switchRow(settings, 'enable-recording', 'Gravação de tela', 'Ponto vermelho com o tempo; clique para parar'));
        live.add(switchRow(settings, 'enable-timer', 'Timer'));
        act.add(live);

        const ai = new Adw.PreferencesGroup({
            title: 'Inteligência artificial',
            description: 'Claude Code é detectado sozinho. Para outras IAs use tools/island-agent (veja o README). Tudo é lido localmente.',
        });
        ai.add(switchRow(settings, 'enable-ai', 'Agentes de IA na ilha', 'Mostra quando um agente está trabalhando ou esperando você'));
        ai.add(switchRow(settings, 'ai-usage-countdown', 'Tempo até renovar o limite de 5 h', 'Na pílula: "3h15 30%" em vez de "5h 30%"'));
        ai.add(switchRow(settings, 'ai-finish-toast', 'Avisar quando um agente termina', 'Não avisa se o terminal dele já está em foco'));
        ai.add(switchRow(settings, 'ai-process-scan', 'Detectar outras IAs pelos processos', 'Codex, Gemini, Aider, OpenCode, Ollama, Cursor, Copilot, Goose, Qwen'));
        ai.add(spinRow(settings, 'ai-usage-interval', 'Atualizar uso de tokens a cada (min)', 1, 120, 1));
        act.add(ai);
        window.add(act);

        if (!settings.get_boolean('onboarded'))
            this._welcome(window, settings, charDir);
    }

    /** First run: name and character, then the usual pages. */
    _welcome(window, settings, charDir) {
        const name = nameRow(settings);
        const group = new Adw.PreferencesGroup();
        group.add(name);
        group.add(characterGallery(settings, charDir, window));
        const start = new Gtk.Button({label: 'Começar', css_classes: ['suggested-action', 'pill'], halign: Gtk.Align.CENTER, margin_top: 18});
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 12, margin_bottom: 24, margin_start: 12, margin_end: 12});
        box.append(new Gtk.Image({icon_name: 'avatar-default-symbolic', pixel_size: 96, margin_top: 24, css_classes: ['dim-label']}));
        box.append(new Gtk.Label({label: 'Bem-vindo à Ilha Dinâmica', css_classes: ['title-1'], wrap: true, justify: Gtk.Justification.CENTER}));
        box.append(new Gtk.Label({
            label: 'Escolha como a ilha vai te chamar e quem vai pular ao lado dela para te avisar das coisas. Dá para mudar tudo depois aqui mesmo.',
            wrap: true, justify: Gtk.Justification.CENTER, css_classes: ['dim-label'],
        }));
        box.append(group);
        box.append(start);
        const view = new Adw.ToolbarView({content: new Gtk.ScrolledWindow({child: new Adw.Clamp({child: box}), vexpand: true})});
        view.add_top_bar(new Adw.HeaderBar());
        const page = new Adw.NavigationPage({title: 'Boas-vindas', child: view});
        start.connect('clicked', () => {
            settings.set_string('display-name', normalizeDisplayName(name.text));
            settings.set_boolean('onboarded', true);
            window.pop_subpage();
        });
        window.push_subpage(page);
    }
}
