// wait: 1500
// A sign destroyed right after a layout must not run anything afterwards.
(() => {
    const {GLib, St} = imports.gi;
    const ext = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux');
    globalThis.__result = 'pendente';
    import(`file://${ext.path}/lib/widgets.js`).then(({Marquee}) => {
        const box = new St.BoxLayout({width: 80, height: 20});
        global.stage.add_child(box);
        const m = new Marquee({text: 'um texto bem comprido que não cabe em oitenta pixels'});
        box.add_child(m);
        let ranAfterDestroy = false;
        m._restart = () => {
            ranAfterDestroy = true;
        };
        m.connect('destroy', () => {
            m._restart = () => {
                ranAfterDestroy = true;
            };
        });
        box.get_stage().ensure_redraw?.();
        box.allocate_preferred_size?.(0, 0);
        m.allocate_preferred_size?.(0, 0); // plan changes inside allocate: an idle gets queued
        box.destroy();
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
            globalThis.__result = ranAfterDestroy ? 'callback rodou depois do destroy' : 'ok';
            return GLib.SOURCE_REMOVE;
        });
    }).catch(e => {
        globalThis.__result = e.message;
    });
    return 'started';
})()
