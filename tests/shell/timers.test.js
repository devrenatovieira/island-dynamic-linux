// wait: 9000
// Timers: several countdowns at once, a stopwatch, the island shows the one
// that ends first, finished extras leave the list with a toast, and Pomodoro
// "Foco" holds Do Not Disturb only while it runs.
(() => {
    const {GLib, Gio} = imports.gi;
    const ext = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux');
    const isl = ext.stateObj._island;
    const set = isl.settings;
    const svc = isl.services.timer;
    const notif = new Gio.Settings({schema_id: 'org.gnome.desktop.notifications'});
    globalThis.__result = 'pendente';
    const check = (cond, msg) => {
        if (!cond)
            throw new Error(msg);
    };
    const pause = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => r() ?? GLib.SOURCE_REMOVE));
    const toasts = () => [isl._toast, ...isl._toastQueue].filter(Boolean);
    const run = async () => {
        check(svc, 'serviço de timer não existe');
        check(set.get_boolean('timer-focus-dnd'), 'timer-focus-dnd deveria vir ligado');
        notif.set_boolean('show-banners', true);

        // the old single-timer API still works
        svc.start(0.05, 'Rápido'); // 3 s
        check(svc.running && svc.active && svc.label === 'Rápido', 'start não iniciou');
        check(isl.hasActivity('timer'), 'sem atividade do timer');
        svc.keepAndNew();
        check(svc.extras.length === 1 && !svc.active, `keepAndNew: ${svc.extras.length} extras, ativo=${svc.active}`);
        check(isl.hasActivity('timer'), 'atividade sumiu ao mover o timer para a lista');

        svc.start(25, 'Foco');
        check(svc.focusDnd && !notif.get_boolean('show-banners'), 'Foco não ligou o Não perturbe');
        check(isl._activities.get('timer') && svc._shown === svc.extras[0], 'a ilha não mostra o que acaba primeiro');

        svc.toggleStopwatch();
        check(isl.hasActivity('stopwatch'), 'sem atividade do cronômetro');
        await pause(1300);
        check(svc.stopwatchSeconds >= 1, `cronômetro parado: ${svc.stopwatchSeconds}`);

        // the tab lists the extra timer and the stopwatch
        isl.expand('timer');
        await pause(500);
        const page = isl._views.expanded._page('timer');
        check(page._extras.get_n_children() === 1, `linhas de timers extras: ${page._extras.get_n_children()}`);
        check(page._swTime.text !== '', 'tempo do cronômetro vazio');
        isl.collapse();

        await pause(2500);
        check(svc.extras.length === 0, 'timer extra não saiu da lista ao terminar');
        check(toasts().some(t => t.title === 'Rápido concluído'), 'sem aviso de timer concluído');
        check(svc.running && svc.label === 'Foco', 'o Foco parou junto');

        svc.pause();
        check(!svc.focusDnd && notif.get_boolean('show-banners'), 'pausar o Foco não devolveu os banners');
        svc.start();
        check(!notif.get_boolean('show-banners'), 'retomar o Foco não religou');
        set.set_boolean('timer-focus-dnd', false);
        check(notif.get_boolean('show-banners'), 'desligar a opção não devolveu os banners');
        set.set_boolean('timer-focus-dnd', true);
        svc.reset();
        check(notif.get_boolean('show-banners'), 'zerar não devolveu os banners');
        check(!isl.hasActivity('timer'), 'atividade ficou após zerar');

        svc.resetStopwatch();
        check(!isl.hasActivity('stopwatch'), 'cronômetro zerado ainda aparece');
    };
    const finish = r => {
        try {
            svc.reset();
            svc.resetStopwatch();
            for (const t of [...svc.extras])
                svc.removeExtra(t);
        } catch {}
        set.reset('timer-focus-dnd');
        set.reset('timer-last-minutes');
        isl.collapse();
        globalThis.__result = r;
    };
    run().then(() => finish('ok'), e => finish(e.message));
    return 'started';
})()
