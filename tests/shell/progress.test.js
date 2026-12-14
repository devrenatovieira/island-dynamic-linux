// wait: 5000
// App progress: a LauncherEntry signal on the session bus becomes an activity
// with a ring, updates move it, hiding it removes it; a finished download
// toasts with "Abrir" and "Mostrar na pasta".
(() => {
    const {GLib, Gio} = imports.gi;
    const ext = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux');
    const isl = ext.stateObj._island;
    const set = isl.settings;
    const svc = isl.services.progress;
    globalThis.__result = 'pendente';
    const check = (cond, msg) => {
        if (!cond)
            throw new Error(msg);
    };
    const pause = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => r() ?? GLib.SOURCE_REMOVE));
    const APP = 'org.gnome.Nautilus.desktop';
    const ID = `progress:${APP}`;
    const send = props => Gio.DBus.session.emit_signal(null, '/com/canonical/unity/launcherentry/1',
        'com.canonical.Unity.LauncherEntry', 'Update',
        new GLib.Variant('(sa{sv})', [`application://${APP}`, props]));
    const toasts = () => [isl._toast, ...isl._toastQueue].filter(Boolean);
    const run = async () => {
        check(svc, 'serviço de progresso não existe');
        send({'progress': new GLib.Variant('d', 0.3), 'progress-visible': new GLib.Variant('b', true)});
        await pause(300);
        check(isl.hasActivity(ID), 'sinal D-Bus não criou a atividade');
        check(Math.abs(svc.stateOf(APP).progress - 0.3) < 1e-6, `progresso: ${svc.stateOf(APP)?.progress}`);
        send({'progress': new GLib.Variant('d', 0.6)});
        await pause(300);
        check(Math.abs(svc.stateOf(APP).progress - 0.6) < 1e-6, 'atualização não chegou');
        send({'progress-visible': new GLib.Variant('b', false)});
        await pause(300);
        check(!isl.hasActivity(ID), 'esconder o progresso não tirou a atividade');

        set.set_boolean('enable-progress', false);
        send({'progress': new GLib.Variant('d', 0.1), 'progress-visible': new GLib.Variant('b', true)});
        await pause(300);
        check(!isl.hasActivity(ID), 'desligado e ainda mostra');
        set.reset('enable-progress');

        svc.downloadFinished(Gio.File.new_for_path('/tmp/relatorio.pdf'));
        const t = toasts().find(x => x.title === 'Download concluído');
        check(t && t.subtitle === 'relatorio.pdf', 'sem aviso de download concluído');
        check(t.actions.map(a => a.label).join('|') === 'Abrir|Mostrar na pasta', `ações: ${t.actions.map(a => a.label)}`);
        isl.removeToast(t.id);

        // the Downloads folder: a browser's .part renamed to the final name
        const dir = GLib.dir_make_tmp('dil-dl-XXXXXX');
        const orig = GLib.get_user_special_dir;
        GLib.get_user_special_dir = () => dir;
        try {
            svc._unwatchDownloads();
            svc._watchDownloads();
        } finally {
            GLib.get_user_special_dir = orig;
        }
        check(svc._monitor, 'pasta Downloads não é vigiada');
        const part = Gio.File.new_for_path(`${dir}/foto.jpg.part`);
        part.replace_contents('x', null, false, 0, null);
        await pause(300);
        part.move(Gio.File.new_for_path(`${dir}/foto.jpg`), 0, null, null);
        await pause(1000);
        const d = toasts().find(x => x.title === 'Download concluído' && x.subtitle === 'foto.jpg');
        check(d, 'renomear .part para o nome final não avisou');
        isl.removeToast(d.id);
        svc._unwatchDownloads();
        Gio.File.new_for_path(`${dir}/foto.jpg`).delete(null);
        Gio.File.new_for_path(dir).delete(null);
    };
    const finish = r => {
        set.reset('enable-progress');
        globalThis.__result = r;
    };
    run().then(() => finish('ok'), e => finish(e.message));
    return 'started';
})()
