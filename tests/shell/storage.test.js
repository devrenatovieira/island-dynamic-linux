// wait: 2500
(() => {
    const {GLib} = imports.gi;
    const isl = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux').stateObj._island;
    globalThis.__result = 'pendente';
    isl.expand('home', {modal: false});
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1200, () => {
        try {
            const home = isl._views.expanded._pages.get('home');
            const st = home._storage;
            if (!st)
                throw new Error('sem bloco de armazenamento');
            const kids = home.actor.get_children();
            const statsAt = kids.findIndex(k => k.has_style_class_name?.('dil-stats'));
            if (kids.indexOf(st.actor) !== statsAt + 1)
                throw new Error('armazenamento não está logo abaixo de CPU/memória/rede');
            if (!/%$/.test(st.value.text))
                throw new Error(`valor do disco principal: "${st.value.text}"`);
            if (!/livres de/.test(st.sub.text))
                throw new Error(`resumo: "${st.sub.text}"`);
            if (st.details.visible)
                throw new Error('detalhes já abertos');
            st.button.emit('clicked', 1);
            if (!st.details.visible || st.details.get_n_children() < 1)
                throw new Error('clique não expandiu os detalhes');
            st.button.emit('clicked', 1);
            if (st.details.visible)
                throw new Error('segundo clique não recolheu');
            globalThis.__result = 'ok';
        } catch (e) {
            globalThis.__result = e.message;
        }
        isl.collapse();
        return GLib.SOURCE_REMOVE;
    });
    return 'started';
})()
