// wait: 14000
// Bloco 3: recent files and quick note on Home (typing digits/arrows in the
// note never switches tabs), a two-finger horizontal swipe changes exactly one
// track, quick actions run from Controls and copied files offer "Abrir".
(() => {
    const {Clutter, Gio, GLib, Meta, St} = imports.gi;
    const ext = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux');
    const isl = ext.stateObj._island;
    const set = isl.settings;
    const exp = isl._views.expanded;
    const media = isl.services.media;
    const seat = global.stage.context.get_backend().get_default_seat();
    const ptr = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    const kbd = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    const data = GLib.get_user_data_dir();
    const dir = GLib.build_filenamev([data, 'b3-test']);
    const notePath = GLib.build_filenamev([data, 'island-dynamic-linux', 'note.txt']);
    const KEYS = ['home-recent-files', 'home-note', 'touchpad-swipe-tracks', 'quick-actions', 'expand-on-hover', 'scroll-action', 'enable-ai', 'enable-sentinel'];
    globalThis.__result = 'pendente';
    const NL = String.fromCharCode(10), TAB = String.fromCharCode(9); // no backslash escapes: the runner passes the source through gdbus
    const check = (cond, msg) => {
        if (!cond)
            throw new Error(msg);
    };
    const pause = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => r() ?? GLib.SOURCE_REMOVE));
    const read = path => {
        try {
            return new TextDecoder().decode(GLib.file_get_contents(path)[1]);
        } catch {
            return null;
        }
    };
    const key = async sym => {
        const t = GLib.get_monotonic_time();
        kbd.notify_keyval(t, sym, Clutter.KeyState.PRESSED);
        kbd.notify_keyval(t + 1000, sym, Clutter.KeyState.RELEASED);
        await pause(60);
    };
    const savedActive = media?.active ?? null;

    const run = async () => {
        for (const k of ['enable-ai', 'enable-sentinel'])
            set.set_boolean(k, false);
        for (const k of ['home-recent-files', 'home-note', 'touchpad-swipe-tracks'])
            check(set.get_boolean(k), `${k} deveria vir ligada`);
        check(set.get_value('quick-actions').deepUnpack().length === 0, 'ações rápidas deveriam vir vazias');

        // ---- recent files: newest first, missing ones skipped
        GLib.mkdir_with_parents(dir, 0o755);
        const uri = name => Gio.File.new_for_path(GLib.build_filenamev([dir, name])).get_uri();
        for (const n of ['velho.txt', 'novo.txt'])
            GLib.file_set_contents(GLib.build_filenamev([dir, n]), 'x');
        const bm = (href, t) => `<bookmark href="${href}" added="${t}" modified="${t}" visited="${t}"></bookmark>`;
        GLib.file_set_contents(GLib.build_filenamev([data, 'recently-used.xbel']),
            `<?xml version="1.0"?><xbel version="1.0">${bm(uri('velho.txt'), '2024-01-01T00:00:00Z')}${bm(uri('sumiu.txt'), '2024-06-01T00:00:00Z')}${bm(uri('novo.txt'), '2024-03-01T00:00:00.5Z')}</xbel>`);
        GLib.mkdir_with_parents(GLib.path_get_dirname(notePath), 0o700);
        GLib.file_set_contents(notePath, 'nota antiga');
        isl.expand('home');
        await pause(700);
        const home = exp._page('home');
        check(exp.currentTab === 'home', `abriu ${exp.currentTab}`);
        const titles = home._recentList.get_children().map(r => r.child.get_children()[1].get_first_child().text);
        check(JSON.stringify(titles) === '["novo.txt","velho.txt"]', `recentes: ${JSON.stringify(titles)}`);
        check(home._recent.visible, 'cartão de recentes escondido');

        // ---- quick note: loaded on show, typing goes to the text, saved after a pause
        check(home._note.get_text() === 'nota antiga', `nota carregada: ${home._note.get_text()}`);
        home._note.clutter_text.grab_key_focus();
        check(isl._editableFocused(), 'nota sem foco');
        home._note.clutter_text.set_cursor_position(-1);
        await key(Clutter.KEY_1);
        await key(Clutter.KEY_Right);
        await key(Clutter.KEY_Tab);
        await key(Clutter.KEY_2);
        check(exp.currentTab === 'home', `tecla trocou para ${exp.currentTab}`);
        check(isl.expanded, 'digitar fechou a ilha');
        check([`nota antiga12`, `nota antiga1${TAB}2`].includes(home._note.get_text()), `texto digitado: ${JSON.stringify(home._note.get_text())}`);
        check(read(notePath) === 'nota antiga', 'salvou antes da pausa');
        await pause(1100);
        check(read(notePath) === home._note.get_text(), `nota salva: ${read(notePath)}`);
        home._note.set_text(`linha 1${NL}linha 2`);
        isl.collapse(); // hiding flushes a pending save
        await pause(300);
        check(read(notePath) === `linha 1${NL}linha 2`, `nota não salva ao fechar: ${read(notePath)}`);

        // switching the cards off
        set.set_boolean('home-recent-files', false);
        set.set_boolean('home-note', false);
        isl.expand('home');
        await pause(400);
        check(!home._recent.visible && !home._noteCard.visible, 'cartões continuam visíveis desligados');
        isl.collapse();
        await pause(300);

        // ---- swipe: one horizontal swipe = one track, vertical keeps scroll-action
        set.set_boolean('expand-on-hover', false);
        set.set_string('scroll-action', 'none');
        let next = 0, prev = 0;
        media.active = {next: () => next++, previous: () => prev++};
        const [ix, iy] = isl.actor.get_transformed_position();
        const [iw, ih] = isl.actor.get_transformed_size();
        ptr.notify_absolute_motion(GLib.get_monotonic_time(), ix + iw / 2, iy + ih / 2);
        await pause(200);
        const swipe = async (dx, dy, n) => {
            for (let i = 0; i < n; i++) {
                ptr.notify_scroll_continuous(GLib.get_monotonic_time(), dx, dy, Clutter.ScrollSource.FINGER,
                    i === n - 1 ? Clutter.ScrollFinishFlags.HORIZONTAL | Clutter.ScrollFinishFlags.VERTICAL : Clutter.ScrollFinishFlags.NONE);
                await pause(12);
            }
            await pause(80);
        };
        // the virtual touchpad speaks pixels; Clutter hands out 1 unit per 10 px
        await swipe(10, 0, 30);
        check(!isl.expanded, 'a rolagem abriu a ilha');
        check(next === 1 && prev === 0, `deslize longo: next=${next} prev=${prev}`);
        await pause(700); // cooldown
        await swipe(-10, 0, 8);
        check(next === 1 && prev === 1, `deslize para trás: next=${next} prev=${prev}`);
        await pause(700);
        await swipe(0, 10, 10);
        check(next === 1 && prev === 1, 'rolagem vertical trocou de faixa');
        set.set_boolean('touchpad-swipe-tracks', false);
        await pause(700);
        await swipe(10, 0, 10);
        check(next === 1 && prev === 1, 'desligado e ainda troca de faixa');
        media.active = savedActive;

        // ---- quick actions
        const flag = GLib.build_filenamev([dir, 'acao-rodou']);
        set.set_value('quick-actions', new GLib.Variant('a(sss)', [['Marcar', `touch '${flag}'`, ''], ['Quebrada', 'exit 3', 'dialog-error-symbolic'], ['', 'ignorada', '']]));
        isl.expand('controls');
        await pause(500);
        const controls = exp._page('controls');
        check(controls._quick.visible && controls._quick.get_n_children() === 2, `pílulas: ${controls._quick.get_n_children()}`);
        controls._quick.get_child_at_index(0).emit('clicked', 1);
        await pause(600);
        check(GLib.file_test(flag, GLib.FileTest.EXISTS), 'ação não rodou');
        check(!isl.expanded, 'ilha não fechou após a ação');
        isl._toastQueue.length = 0;
        if (isl._toast)
            isl.dismissToast();
        await pause(200);
        isl.expand('controls');
        await pause(300);
        controls._quick.get_child_at_index(1).emit('clicked', 1);
        await pause(800);
        const toasts = [isl._toast, ...isl._toastQueue].filter(Boolean);
        check(toasts.some(t => t.title === 'Quebrada falhou' && /3/.test(t.subtitle)), `sem aviso de falha: ${JSON.stringify(toasts.map(t => t.title))}`);
        set.reset('quick-actions');
        await pause(100);
        check(!controls._quick.visible, 'fileira visível sem ações');

        // ---- copied files offer "Abrir"
        const clipSvc = isl.services.clipboard;
        clipSvc.clear();
        const src = Meta.SelectionSourceMemory.new('x-special/gnome-copied-files',
            new GLib.Bytes(new TextEncoder().encode(['copy', uri('novo.txt'), uri('velho.txt')].join(NL))));
        global.display.get_selection().set_owner(Meta.SelectionType.SELECTION_CLIPBOARD, src);
        await pause(300);
        check(clipSvc.items[0]?.kind === 'files', `item copiado: ${clipSvc.items[0]?.kind}`);
        isl.expand('clipboard');
        await pause(400);
        const row = exp._page('clipboard').rows[0];
        const hasOpen = row.child.get_children().some(c => c instanceof St.Button && c.has_style_class_name('dil-clip-open'));
        check(hasOpen, 'arquivos copiados sem botão Abrir');
    };
    const finish = r => {
        if (media)
            media.active = savedActive;
        for (const k of KEYS)
            set.reset(k);
        isl._toastQueue.length = 0;
        isl.collapse();
        globalThis.__result = r;
    };
    run().then(() => finish('ok'), e => finish(e.message));
    return 'started';
})()
