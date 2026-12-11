// wait: 2000
(() => {
    const {GLib} = imports.gi;
    const isl = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux').stateObj._island;
    globalThis.__result = 'pendente';
    isl.settings.set_boolean('enable-sentinel', false);
    isl._toastQueue.length = 0;
    if (isl._toast)
        isl.dismissToast();
    const ai = isl.services.ai;
    const now = Math.floor(Date.now() / 1000);
    ai._stopPolling?.();
    ai.usage = {tools: [], limits: {claude: {windows: [{id: 'five_hour', percent: 30, resets_at: now + 3 * 3600 + 15 * 60 + 30}]}}};
    ai.sessions = [{key: 'k', tool: 'claude', state: 'busy', title: 'teste', since: Date.now()}];
    ai._signature = null;
    ai._syncActivity(true);
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 800, () => {
        try {
            const right = isl._views.live._right.child;
            const texts = [];
            const walk = a => {
                if (a.text !== undefined && a instanceof imports.gi.St.Label)
                    texts.push(a.text);
                a.get_children?.().forEach(walk);
            };
            walk(right);
            if (!texts.includes('3h15 30%'))
                throw new Error(`selo: ${JSON.stringify(texts)}`);
            globalThis.__result = 'ok';
        } catch (e) {
            globalThis.__result = e.message;
        }
        ai.sessions = [];
        ai._signature = null;
        ai._syncActivity(true);
        isl.settings.reset('enable-sentinel');
        return GLib.SOURCE_REMOVE;
    });
    return 'started';
})()
