// wait: 9000
// Clipboard history: real copies, at most 7, a repeat moves up, secrets are
// skipped, Super+Alt+V opens the page alone (even with its tab off) and
// picking an item puts it back on the clipboard.
(() => {
    const {GLib, St} = imports.gi;
    const ext = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux');
    const isl = ext.stateObj._island;
    const set = isl.settings;
    const svc = isl.services.clipboard;
    const clip = St.Clipboard.get_default();
    const CB = St.ClipboardType.CLIPBOARD;
    globalThis.__result = 'pendente';
    const check = (cond, msg) => {
        if (!cond)
            throw new Error(msg);
    };
    const pause = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => r() ?? GLib.SOURCE_REMOVE));
    const copy = async text => {
        clip.set_text(CB, text);
        await pause(150);
    };
    const texts = () => svc.items.map(i => i.text);
    const run = async () => {
        check(svc, 'serviço de área de transferência não existe');
        check(set.get_strv('clipboard-shortcut')[0] === '<Super><Alt>v', 'atalho padrão não é Super+Alt+V');
        svc.clear();
        for (let i = 1; i <= 9; i++)
            await copy(`item ${i}`);
        check(svc.items.length === 7, `esperava 7 itens, veio ${svc.items.length}`);
        check(texts()[0] === 'item 9' && texts()[6] === 'item 3', `ordem errada: ${JSON.stringify(texts())}`);

        await copy('item 5');
        check(texts()[0] === 'item 5' && texts().filter(t => t === 'item 5').length === 1, `repetido não subiu: ${JSON.stringify(texts())}`);

        // a password manager's secret: real text plus the hint, like KeePassXC offers
        const sel = global.display.get_selection();
        const realMimes = sel.get_mimetypes;
        sel.get_mimetypes = type => [...realMimes.call(sel, type), 'x-kde-passwordManagerHint'];
        try {
            await copy('segredo-123');
        } finally {
            sel.get_mimetypes = realMimes;
        }
        check(texts()[0] === 'item 5' && !texts().includes('segredo-123'), `senha entrou no histórico: ${JSON.stringify(texts())}`);
        // the same text without the hint is kept: the hint is what skips it
        await copy('segredo-123');
        check(texts()[0] === 'segredo-123', 'texto comum não entrou');
        svc.remove(svc.items[0]);

        // shortcut: page alone, tab turned off
        set.set_strv('tabs', ['home', 'media']);
        await pause(200);
        svc.open();
        await pause(600);
        const exp = isl._views.expanded;
        check(isl.expanded && exp.currentTab === 'clipboard', `atalho abriu ${exp.currentTab}`);
        check(!exp._tabBar.visible, 'barra de abas visível no modo só histórico');
        const page = exp._page('clipboard');
        check(page.rows.length === svc.items.length && page.rows.length === 6, `página mostra ${page.rows.length} linhas para ${svc.items.length} itens`);

        // pick without pasting: back on the clipboard, island closes
        set.set_boolean('clipboard-paste-on-select', false);
        const want = svc.items[3].text;
        svc.pick(svc.items[3]);
        await pause(300);
        check(!isl.expanded, 'ilha não fechou ao escolher');
        const got = await new Promise(r => clip.get_text(CB, (_c, t) => r(t)));
        check(got === want && texts()[0] === want, `área de transferência: ${got}, topo: ${texts()[0]}`);

        // the virtual keyboard used to paste works in this shell
        svc._sendPaste(false);
        svc._sendPaste(true);

        // switching off clears the history
        set.set_boolean('enable-clipboard', false);
        check(svc.items.length === 0, 'desligar não limpou');
        await copy('depois de desligar');
        check(svc.items.length === 0, 'desligado e ainda guarda');
    };
    const finish = r => {
        for (const k of ['tabs', 'clipboard-paste-on-select', 'enable-clipboard'])
            set.reset(k);
        isl.collapse();
        globalThis.__result = r;
    };
    run().then(() => finish('ok'), e => finish(e.message));
    return 'started';
})()
