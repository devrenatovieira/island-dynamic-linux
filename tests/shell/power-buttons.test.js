// wait: 1200
(() => {
    const {GLib} = imports.gi;
    const isl = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux').stateObj._island;
    const walk = (a, out = []) => {
        out.push(a);
        for (const c of a.get_children())
            walk(c, out);
        return out;
    };
    const iconName = i => i.gicon?.get_names?.()[0] ?? i.icon_name ?? '';
    const texts = a => walk(a).filter(x => x.constructor.name === 'St_Label' || x.text !== undefined && x.clutter_text).map(x => x.text);
    globalThis.__result = 'pendente';
    isl.expand('controls', {modal: false});
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 600, () => {
        try {
            const view = isl._views.expanded;
            const actions = walk(view.actor).find(a => a.has_style_class_name?.('dil-actions'));
            if (!actions)
                throw new Error('sem .dil-actions');
            const buttons = actions.get_children();
            const find = name => buttons.find(b => texts(b).includes(name));
            for (const name of ['Bloquear', 'Suspender', 'Reiniciar', 'Desligar']) {
                if (!find(name))
                    throw new Error(`botão sem rótulo: ${name}`);
            }
            const moon = walk(find('Suspender')).some(a => iconName(a) === 'weather-clear-night-symbolic');
            if (!moon)
                throw new Error('Suspender sem ícone de lua');
            const pillMoon = walk(view._powerBar).some(a => iconName(a) === 'weather-clear-night-symbolic');
            if (!pillMoon)
                throw new Error('barra de energia sem lua');
            globalThis.__result = 'ok';
        } catch (e) {
            globalThis.__result = e.message;
        }
        isl.collapse();
        return GLib.SOURCE_REMOVE;
    });
    return 'started';
})()
