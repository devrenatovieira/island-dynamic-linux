// SPDX-License-Identifier: GPL-3.0-or-later
// Personalizar Ilha → "Retrospectiva": the user's own Claude recap. The
// headline numbers show right here; the full animated story opens in the
// browser. It is built on this computer by the bundled MIT generator
// (extension/wrapped, by Nate Herk) from ~/.claude; nothing is uploaded.

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {_, fmt} from './lib/i18n.js';
import {latestYear, summarize} from './lib/wrapped.js';

Gio._promisify(Gio.File.prototype, 'load_contents_async');
Gio._promisify(Gio.File.prototype, 'enumerate_children_async');
Gio._promisify(Gio.FileEnumerator.prototype, 'next_files_async');
Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async');

const OUT_DIR = GLib.build_filenamev([GLib.get_home_dir(), 'claude-wrapped']);

async function listNames(dir) {
    try {
        const en = await Gio.File.new_for_path(dir).enumerate_children_async('standard::name', Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, null);
        const names = [];
        for (let batch; (batch = await en.next_files_async(50, GLib.PRIORITY_DEFAULT, null)).length;)
            names.push(...batch.map(i => i.get_name()));
        return names;
    } catch {
        return []; // never generated yet
    }
}

export function wrappedPage(extensionPath, window) {
    const page = new Adw.PreferencesPage({title: _('Retrospectiva'), icon_name: 'starred-symbolic'});
    const summary = new Adw.PreferencesGroup();
    page.add(summary);
    const actions = new Adw.PreferencesGroup({
        title: _('Sua história com o Claude'),
        description: _('Montada no seu computador a partir do histórico do Claude Code (~/.claude). Nada é enviado.'),
    });
    page.add(actions);

    let rows = [];
    let htmlPath = null;
    const clearRows = () => {
        rows.forEach(r => summary.remove(r));
        rows = [];
    };
    const addRow = row => {
        rows.push(row);
        summary.add(row);
    };

    const openRow = new Adw.ActionRow({title: _('Abrir retrospectiva completa'), subtitle: _('A história animada, com trilha sonora, no navegador'), activatable: true});
    openRow.add_suffix(new Gtk.Image({icon_name: 'adw-external-link-symbolic'}));
    openRow.connect('activated', () => {
        if (htmlPath)
            Gio.AppInfo.launch_default_for_uri(Gio.File.new_for_path(htmlPath).get_uri(), null);
    });
    actions.add(openRow);

    const genRow = new Adw.ActionRow({title: _('Gerar / atualizar'), subtitle: _('Lê o histórico de novo; leva até alguns minutos em históricos grandes')});
    const spinner = new Gtk.Spinner({valign: Gtk.Align.CENTER});
    const genButton = new Gtk.Button({label: _('Gerar'), valign: Gtk.Align.CENTER});
    genRow.add_suffix(spinner);
    genRow.add_suffix(genButton);
    actions.add(genRow);

    const node = GLib.find_program_in_path('node');
    if (!node) {
        genButton.sensitive = false;
        genRow.subtitle = _('Precisa do Node.js 18 ou mais novo (instale o pacote nodejs)');
    }

    const load = async () => {
        const year = latestYear(await listNames(OUT_DIR));
        clearRows();
        htmlPath = year ? GLib.build_filenamev([OUT_DIR, `claude-wrapped-${year}.html`]) : null;
        openRow.sensitive = Boolean(htmlPath);
        genButton.label = year ? _('Atualizar') : _('Gerar');
        if (!year) {
            summary.title = _('Sua retrospectiva');
            summary.description = _('Ainda não existe. Clique em Gerar para montar a sua.');
            return;
        }
        let data = null;
        try {
            const [bytes] = await Gio.File.new_for_path(GLib.build_filenamev([OUT_DIR, `claude-wrapped-${year}.json`])).load_contents_async(null);
            data = JSON.parse(new TextDecoder().decode(bytes));
        } catch (e) {
            summary.title = _('Sua retrospectiva');
            summary.description = fmt(_('Não foi possível ler o resumo: {error}'), {error: e.message});
            return;
        }
        const s = summarize(data);
        summary.title = s.title;
        summary.description = s.personality ? `${s.personality.name} — ${s.personality.tagline}` : '';
        for (const [label, value] of s.rows) {
            const row = new Adw.ActionRow({title: label});
            row.add_suffix(new Gtk.Label({label: value, css_classes: ['dim-label'], selectable: true}));
            addRow(row);
        }
    };

    genButton.connect('clicked', async () => {
        genButton.sensitive = false;
        spinner.start();
        const script = GLib.build_filenamev([extensionPath, 'wrapped', 'scripts', 'wrapped.mjs']);
        try {
            const proc = Gio.Subprocess.new([node, script, '--no-open', '--out', OUT_DIR],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
            const [, , stderr] = await proc.communicate_utf8_async(null, null);
            if (!proc.get_successful()) {
                const last = (stderr ?? '').trim().split('\n').pop() || _('erro desconhecido');
                window.add_toast(new Adw.Toast({title: fmt(_('Não foi possível gerar: {error}'), {error: last}), timeout: 6}));
            } else {
                window.add_toast(new Adw.Toast({title: _('Retrospectiva pronta'), timeout: 3}));
            }
        } catch (e) {
            window.add_toast(new Adw.Toast({title: fmt(_('Não foi possível gerar: {error}'), {error: e.message}), timeout: 6}));
        }
        spinner.stop();
        genButton.sensitive = true;
        await load();
    });

    load().catch(e => console.error(`[ilha] retrospectiva: ${e.message}`));
    return page;
}
