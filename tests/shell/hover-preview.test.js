// wait: 9000
(() => {
    const {Clutter, GLib, Pango} = imports.gi;
    const isl = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux').stateObj._island;
    const notifs = isl.services.notifications;
    const delay = isl.settings.get_int('hover-delay');
    const ptr = global.stage.context.get_backend().get_default_seat()
        .create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    const move = (x, y) => ptr.notify_absolute_motion(GLib.get_monotonic_time(), x, y);
    const center = () => {
        const [x, y] = isl.actor.get_transformed_position();
        const [w, h] = isl.actor.get_transformed_size();
        return [x + w / 2, y + h / 2];
    };
    const after = (ms, fn) => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        if (globalThis.__result !== 'pendente')
            return GLib.SOURCE_REMOVE; // an earlier step already failed
        try {
            fn();
        } catch (e) {
            globalThis.__result = `${e.message}`;
        }
        return GLib.SOURCE_REMOVE;
    });
    const check = (cond, msg) => {
        if (!cond)
            throw new Error(msg);
    };
    const source = new __MT.Source({title: 'Teste', iconName: 'dialog-information-symbolic'});
    __M.messageTray.add(source);
    const notify = (title, critical = false) => {
        const n = new __MT.Notification({source, title, body: 'x'.repeat(400)});
        if (critical)
            n.urgency = __MT.Urgency.CRITICAL;
        source.addNotification(n);
        return n;
    };

    globalThis.__result = 'pendente';
    // real agents and the system watcher on this machine would queue their own notices
    isl.settings.set_boolean('enable-ai', false);
    isl.settings.set_boolean('enable-sentinel', false);
    move(5, 880);
    isl._toastQueue.length = 0; // e.g. the shell's own "unsafe mode" notice
    if (isl._toast)
        isl.dismissToast();
    // 1) normal notification: preview on hover, gone on leave, kept in history
    notify('Normal');
    after(300, () => {
        check(isl._toast?.title === 'Normal', `toast não apareceu: ${isl._toast?.title}`);
        move(...center());
    });
    after(300 + delay + 500, () => {
        check(isl._previewing === true, 'prévia não abriu');
        check(!isl._expanded, 'ilha expandiu em vez de prévia');
        const view = isl._views.toast;
        check(view.actor.has_style_class_name('dil-toast-preview'), 'sem classe de prévia');
        check(view._subtitle.clutter_text.ellipsize === Pango.EllipsizeMode.NONE, 'corpo ainda cortado');
        move(5, 880);
    });
    after(300 + delay + 1200, () => {
        check(isl._toast === null, `não sumiu ao sair: ${isl._toast?.title}`);
        check(!isl._previewing, 'prévia ficou ligada');
        check(notifs.items.some(i => i.title === 'Normal'), 'sumiu do histórico');
        // 2) critical: preview closes on leave but the toast stays
        notify('Critica', true);
    });
    const t2 = 300 + delay + 1200;
    after(t2 + 300, () => {
        check(isl._toast?.title === 'Critica', 'crítica não apareceu');
        move(...center());
    });
    after(t2 + 300 + delay + 500, () => {
        check(isl._previewing === true, 'prévia da crítica não abriu');
        move(5, 880);
    });
    after(t2 + 300 + delay + 1200, () => {
        check(isl._toast?.title === 'Critica', 'crítica sumiu ao sair');
        check(!isl._previewing, 'prévia da crítica ficou ligada');
        isl.dismissToast();
        // 3) a non-notification banner keeps the old behaviour: no preview
        isl.toast({id: 'ia', kind: 'banner', title: 'IA', subtitle: 'terminou', duration: 60000});
        move(...center());
    });
    const t3 = t2 + 300 + delay + 1200;
    after(t3 + delay + 500, () => {
        check(!isl._previewing, 'banner de IA abriu prévia');
        move(5, 880);
        isl.settings.reset('enable-ai');
        isl.settings.reset('enable-sentinel');
        globalThis.__result = 'ok';
    });
    return 'started';
})()
