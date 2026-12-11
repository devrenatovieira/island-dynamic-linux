// wait: 4000
(() => {
    const {GLib} = imports.gi;
    const isl = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux').stateObj._island;
    const check = (cond, msg) => {
        if (!cond)
            throw new Error(msg);
    };
    globalThis.__result = 'pendente';
    for (const k of ['enable-ai', 'enable-sentinel'])
        isl.settings.set_boolean(k, false);
    isl.settings.set_int('island-opacity', 100);
    isl._toastQueue.length = 0;
    if (isl._toast)
        isl.dismissToast();
    const bg = () => isl._bg.get_style() ?? '';
    isl.setActivity('test', {priority: 99, tab: 'media', accent: '#ff8040', center: 'música'});
    let t = 0;
    const step = (ms, fn) => {
        t += ms;
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, t, () => {
            if (globalThis.__result !== 'pendente')
                return GLib.SOURCE_REMOVE;
            try {
                fn();
            } catch (e) {
                globalThis.__result = e.message;
                isl.removeActivity('test');
            }
            return GLib.SOURCE_REMOVE;
        });
    };
    step(700, () => {
        check(bg().includes('rgba(89,45,22,1)'), `pílula de música sem a cor da capa: ${bg()}`);
        isl.expand('media', {modal: false});
    });
    step(700, () => {
        check(bg().includes('rgba(89,45,22,1)'), `aba Música sem a cor: ${bg()}`);
        isl.expand('home', {modal: false});
    });
    step(700, () => {
        check(bg().includes('rgba(0,0,0,1)'), `aba Início tingida: ${bg()}`);
        isl.collapse();
        isl.settings.set_boolean('media-tint', false);
    });
    step(700, () => {
        check(bg().includes('rgba(0,0,0,1)'), `opção desligada mas tingida: ${bg()}`);
        isl.removeActivity('test');
        for (const k of ['enable-ai', 'enable-sentinel', 'island-opacity', 'media-tint'])
            isl.settings.reset(k);
        globalThis.__result = 'ok';
    });
    return 'started';
})()
