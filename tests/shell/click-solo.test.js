// wait: 4000
// A click on something with its own tab (status icons, an activity, the
// bubble) opens only that page, without the tab bar; a click on the plain
// island opens it whole; with click-opens-solo off every click opens it whole.
(() => {
    const {GLib} = imports.gi;
    const ext = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux');
    const isl = ext.stateObj._island;
    const set = isl.settings;
    const exp = isl._views.expanded;
    const KEYS = ['click-opens-solo', 'enable-ai', 'enable-sentinel'];
    globalThis.__result = 'pendente';
    const check = (cond, msg) => {
        if (!cond)
            throw new Error(msg);
    };
    const pause = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => r() ?? GLib.SOURCE_REMOVE));
    const noToasts = () => {
        isl._toastQueue = [];
        if (isl._toast)
            isl.removeToast(isl._toast.id);
    };
    const close = async () => {
        isl.collapse();
        await pause(200);
    };
    const run = async () => {
        for (const k of ['enable-ai', 'enable-sentinel'])
            set.set_boolean(k, false);
        await pause(300);
        check(set.get_boolean('click-opens-solo'), 'click-opens-solo deveria vir ligada');

        // the status icons in the pill: only the controls page
        noToasts();
        isl._pressTab = 'controls';
        isl._onPrimary();
        await pause(200);
        check(isl.expanded && exp.currentTab === 'controls', `abriu na aba errada: ${exp.currentTab}`);
        check(!exp._tabBar.visible, 'barra de abas apareceu num clique de atividade');
        await close();

        // the bubble of an activity: only its page
        isl.onBubbleClicked({tab: 'timer'});
        await pause(200);
        check(exp.currentTab === 'timer' && !exp._tabBar.visible, 'bolha não abriu só o timer');
        await close();

        // the plain island (nothing on it): the whole island
        noToasts();
        if (!isl._topActivity()) {
            isl._onPrimary();
            await pause(200);
            check(isl.expanded && exp._tabBar.visible, 'clique na ilha vazia escondeu as abas');
            await close();
        }

        // switched off: whole island on that tab
        set.set_boolean('click-opens-solo', false);
        noToasts();
        isl._pressTab = 'controls';
        isl._onPrimary();
        await pause(200);
        check(exp.currentTab === 'controls' && exp._tabBar.visible, 'desligado e ainda abriu sozinho');
        await close();

        // opening whole after a solo page brings the tab bar back
        set.set_boolean('click-opens-solo', true);
        isl.onBubbleClicked({tab: 'controls'});
        await pause(150);
        await close();
        isl.expand('home');
        await pause(150);
        check(exp._tabBar.visible, 'barra de abas não voltou depois do modo solo');
        await close();
    };
    const finish = r => {
        isl.collapse();
        for (const k of KEYS)
            set.reset(k);
        globalThis.__result = r;
    };
    run().then(() => finish('ok'), e => finish(e.message));
    return 'started';
})()
