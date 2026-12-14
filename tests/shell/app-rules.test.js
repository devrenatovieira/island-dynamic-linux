// wait: 4000
// Per-app notification rules: a muted app only lands in the notification
// centre, a pinned one stays on the island; every app is remembered for prefs.
(() => {
    const {GLib} = imports.gi;
    const isl = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux').stateObj._island;
    const set = isl.settings;
    const notifs = isl.services.notifications;
    globalThis.__result = 'pendente';
    const check = (cond, msg) => {
        if (!cond)
            throw new Error(msg);
    };
    const pause = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => r() ?? GLib.SOURCE_REMOVE));
    set.set_boolean('enable-ai', false);
    set.set_boolean('enable-sentinel', false);
    const clear = () => {
        isl._toastQueue.length = 0;
        if (isl._toast)
            isl.dismissToast();
    };
    const mk = title => {
        const source = new __MT.Source({title, iconName: 'dialog-information-symbolic'});
        __M.messageTray.add(source);
        return source;
    };
    const run = async () => {
        const muted = mk('AppSilenciado');
        const pinned = mk('AppFixado');
        set.set_value('notification-app-rules', new GLib.Variant('a{ss}', {AppSilenciado: 'mute', AppFixado: 'pin'}));
        clear();
        await pause(200);
        muted.addNotification(new __MT.Notification({source: muted, title: 'calado', body: 'b'}));
        await pause(300);
        check(isl._toast?.title !== 'calado' && !isl._toastQueue.some(t => t.title === 'calado'), 'app silenciado apareceu na ilha');
        check(notifs.items.some(i => i.title === 'calado'), 'app silenciado sumiu também da central');
        pinned.addNotification(new __MT.Notification({source: pinned, title: 'fixo', body: 'b'}));
        await pause(300);
        check(isl._toast?.title === 'fixo' && isl._toast.sticky, `app fixado não ficou: ${isl._toast?.title} ${isl._toast?.sticky}`);
        const seen = set.get_strv('notification-seen-apps');
        check(seen[0] === 'AppFixado' && seen.includes('AppSilenciado'), `apps vistos: ${JSON.stringify(seen)}`);
        muted.destroy();
        pinned.destroy();
    };
    const finish = r => {
        clear();
        for (const k of ['notification-app-rules', 'notification-seen-apps', 'enable-ai', 'enable-sentinel'])
            set.reset(k);
        globalThis.__result = r;
    };
    run().then(() => finish('ok'), e => finish(e.message));
    return 'started';
})()
