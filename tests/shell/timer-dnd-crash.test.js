// The shell went down while Foco held Do Not Disturb: on the next start the
// banners come back; Foco marks the hold while it runs and clears it after.
(() => {
    const {Gio} = imports.gi;
    const isl = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux').stateObj._island;
    const set = isl.settings;
    const notif = new Gio.Settings({schema_id: 'org.gnome.desktop.notifications'});
    const Timer = isl.services.timer.constructor;
    try {
        notif.set_boolean('show-banners', false);
        set.set_boolean('timer-dnd-held', true);
        const fresh = new Timer(isl, set);
        fresh.destroy();
        if (!notif.get_boolean('show-banners'))
            return 'banners não voltaram depois da queda';
        if (set.get_boolean('timer-dnd-held'))
            return 'marca de Não perturbe ficou gravada';
        const t = isl.services.timer;
        t.start(25, t.constructor.FOCUS_LABEL ?? 'Foco');
        const held = set.get_boolean('timer-dnd-held') && !notif.get_boolean('show-banners');
        t.reset();
        if (!held)
            return 'Foco não marcou o Não perturbe';
        if (set.get_boolean('timer-dnd-held') || !notif.get_boolean('show-banners'))
            return 'Foco não devolveu o Não perturbe';
        return 'ok';
    } catch (e) {
        return e.message;
    } finally {
        notif.reset('show-banners');
        set.reset('timer-dnd-held');
    }
})()
