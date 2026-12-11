// wait: 1500
(() => {
    const {GLib} = imports.gi;
    const isl = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux').stateObj._island;
    const walk = (a, out = []) => {
        out.push(a);
        for (const c of a.get_children())
            walk(c, out);
        return out;
    };
    const texts = a => walk(a).filter(x => x.clutter_text && typeof x.text === 'string').map(x => x.text);
    globalThis.__result = 'pendente';
    isl.expand('controls', {modal: false});
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 600, () => {
        try {
            const tab = isl._views.expanded._pages.get('controls');
            const grid = walk(tab.actor).find(a => a.has_style_class_name?.('dil-tiles'));
            const order = grid.get_children().map(t => texts(t)[0]);
            const want = ['Wi-Fi', 'Bluetooth', 'Saída de áudio', 'Microfone'];
            if (JSON.stringify(order.slice(0, 4)) !== JSON.stringify(want))
                throw new Error(`ordem: ${JSON.stringify(order)}`);
            tab._openSub('mic');
            if (tab._subTitle.text !== 'Microfone')
                throw new Error(`subpágina: ${tab._subTitle.text}`);
            tab._closeSub();
            tab._openSub('audio');
            if (tab._subTitle.text !== 'Saída de áudio')
                throw new Error(`subpágina: ${tab._subTitle.text}`);
            tab._closeSub();
            globalThis.__result = 'ok';
        } catch (e) {
            globalThis.__result = e.message;
        }
        isl.collapse();
        return GLib.SOURCE_REMOVE;
    });
    return 'started';
})()
