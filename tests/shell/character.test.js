// wait: 2500
(() => {
    const {GLib} = imports.gi;
    const isl = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux').stateObj._island;
    const m = isl._mascot;
    const s = isl.settings;
    const kind = () => m.body?.constructor?.name;
    globalThis.__result = 'pendente';
    try {
        s.set_string('character', 'robot');
        if (kind() !== 'ImageCharacter')
            throw new Error(`robot → ${kind()}`);
        const path = m.body._icon.gicon.get_file().get_path();
        if (!path.endsWith('/characters/robot.svg'))
            throw new Error(`robot path ${path}`);
        s.set_string('character-image', '/nao/existe.png');
        s.set_string('character', 'custom');
        if (kind() !== 'PirateArea')
            throw new Error(`custom inexistente → ${kind()}`);
        s.set_string('character', 'grumete');
        if (kind() !== 'PirateArea')
            throw new Error(`grumete → ${kind()}`);
        s.set_string('character', 'fox');
        isl._toastQueue.length = 0;
        if (isl._toast)
            isl.dismissToast();
        isl.toast({id: 'pc', kind: 'banner', title: 'Oi', subtitle: 'raposa', duration: 60000});
    } catch (e) {
        globalThis.__result = e.message;
        return 'started';
    }
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 900, () => {
        try {
            if (kind() !== 'ImageCharacter')
                throw new Error(`fox → ${kind()}`);
            if (!m.actor.visible || m.actor.opacity < 200)
                throw new Error(`mascote não apareceu (visible=${m.actor.visible}, opacity=${m.actor.opacity})`);
            isl.dismissToast();
            s.reset('character');
            s.reset('character-image');
            globalThis.__result = 'ok';
        } catch (e) {
            globalThis.__result = e.message;
        }
        return GLib.SOURCE_REMOVE;
    });
    return 'started';
})()
