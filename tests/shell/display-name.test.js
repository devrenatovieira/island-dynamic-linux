// wait: 1200
(() => {
    const {GLib} = imports.gi;
    const isl = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux').stateObj._island;
    const idle = isl._views.idle._signature;
    const footer = isl._views.expanded._signature;
    globalThis.__result = 'pendente';
    isl.settings.set_string('display-name', '  Teste  ');
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
        try {
            if (idle.text !== 'Teste' || !idle.visible)
                throw new Error(`idle: "${idle.text}" visível=${idle.visible}`);
            if (footer?.text !== 'Teste' || !footer.visible)
                throw new Error(`rodapé: "${footer?.text}"`);
            isl.settings.set_string('display-name', '');
            if (idle.visible || footer.visible)
                throw new Error('nome vazio ainda visível');
            globalThis.__result = 'ok';
        } catch (e) {
            globalThis.__result = e.message;
        }
        return GLib.SOURCE_REMOVE;
    });
    return 'started';
})()
