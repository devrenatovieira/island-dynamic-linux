// wait: 9000
// Notifications are forced off the island after `notification-timeout`
// (default 5.9 s): even urgent ones and even while previewed under the
// pointer. They stay in the notification centre. A per-app "Fixar" is the
// only exception.
(() => {
    const {Clutter, GLib} = imports.gi;
    const isl = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux').stateObj._island;
    const set = isl.settings;
    const notifs = isl.services.notifications;
    globalThis.__result = 'pendente';
    const check = (cond, msg) => {
        if (!cond)
            throw new Error(msg);
    };
    const pause = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => r() ?? GLib.SOURCE_REMOVE));
    const ptr = global.stage.context.get_backend().get_default_seat()
        .create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    const move = (x, y) => ptr.notify_absolute_motion(GLib.get_monotonic_time(), x, y);
    const center = () => {
        const [x, y] = isl.actor.get_transformed_position();
        const [w, h] = isl.actor.get_transformed_size();
        return [x + w / 2, y + h / 2];
    };
    set.set_boolean('enable-ai', false);
    set.set_boolean('enable-sentinel', false);
    const clear = () => {
        isl._toastQueue.length = 0;
        if (isl._toast)
            isl.dismissToast();
    };
    const source = new __MT.Source({title: 'AppTempo', iconName: 'dialog-information-symbolic'});
    __M.messageTray.add(source);
    const notify = (title, critical = false) => {
        const n = new __MT.Notification({source, title, body: 'corpo'});
        if (critical)
            n.urgency = __MT.Urgency.CRITICAL;
        source.addNotification(n);
    };
    const run = async () => {
        check(set.get_int('notification-timeout') === 5900, `padrão: ${set.get_int('notification-timeout')}`);
        set.set_int('notification-timeout', 1500);
        move(5, 880);
        clear();
        await pause(200);

        // urgent, and the pointer resting on it (preview open): still gone
        notify('Urgente', true);
        await pause(200);
        check(isl._toast?.title === 'Urgente', 'urgente não apareceu');
        move(...center());
        await pause(1100);
        check(isl._toast?.title === 'Urgente', 'sumiu antes do tempo');
        await pause(700);
        check(isl._toast?.title !== 'Urgente', 'urgente com o mouse em cima não sumiu no limite');
        check(notifs.items.some(i => i.title === 'Urgente'), 'sumiu também da central');
        move(5, 880);
        await pause(300);

        // per-app "Fixar" stays
        set.set_value('notification-app-rules', new GLib.Variant('a{ss}', {AppTempo: 'pin'}));
        clear();
        notify('Fixa');
        await pause(2200);
        check(isl._toast?.title === 'Fixa', 'app fixado sumiu');
        clear();
        set.reset('notification-app-rules');

        // 0 = no limit: an urgent one stays as before
        set.set_int('notification-timeout', 0);
        notify('SemLimite', true);
        await pause(2200);
        check(isl._toast?.title === 'SemLimite' && isl._toast.sticky, 'sem limite: urgente não ficou');
    };
    const finish = r => {
        clear();
        move(5, 880);
        source.destroy();
        for (const k of ['notification-timeout', 'notification-app-rules', 'notification-seen-apps', 'enable-ai', 'enable-sentinel'])
            set.reset(k);
        globalThis.__result = r;
    };
    run().then(() => finish('ok'), e => finish(e.message));
    return 'started';
})()
