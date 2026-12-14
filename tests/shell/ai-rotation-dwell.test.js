// wait: 25000
// Several agents take turns on the pill; an agent with a long, scrolling name
// stays until its name has gone by once, a short one for the minimum time.
(() => {
    const {GLib} = imports.gi;
    const isl = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux').stateObj._island;
    const ai = isl.services.ai;
    globalThis.__result = 'pendente';
    const check = (cond, msg) => {
        if (!cond)
            throw new Error(msg);
    };
    const pause = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => r() ?? GLib.SOURCE_REMOVE));
    const center = () => isl._activities.get('ai')?.center;
    const LONG = 'Refatorando o módulo de autenticação inteiro com testes novos';
    // the real 3 s poll (or one already in flight) would replace the fake sessions
    const realApply = ai._apply;
    ai._apply = () => {};
    const run = async () => {
        isl.settings.set_boolean('enable-sentinel', false);
        isl._toastQueue.length = 0;
        if (isl._toast)
            isl.dismissToast();
        ai.sessions = [
            {key: 'a', tool: 'claude', state: 'busy', title: LONG, since: Date.now()},
            {key: 'b', tool: 'claude', state: 'busy', title: 'curto', since: Date.now()},
        ];
        ai._signature = null;
        ai._shownKey = null;
        ai._syncActivity(true);
        await pause(1500);
        const lap = isl.liveTextLapMs;
        const m = isl._views.live._center;
        check(lap > 4000, `nome longo devia rolar devagar, volta de ${lap} ms; view=${isl._view === isl._views.live} texto=${m.text} rolando=${m.scrolling} mapped=${m.mapped} toast=${isl._toast?.title} top=${isl._topActivity()?.id}`);
        await pause(3000); // 4.5 s: past the minimum, but the name has not gone by
        check(center() === LONG, `trocou antes do nome passar inteiro: ${center()}`);
        await pause(lap - 4500 + 1600 + 1000);
        check(center() === 'curto', `não trocou depois da volta: ${center()}`);
        await pause(5200); // a short name: the minimum time, then back
        check(center() === LONG, `nome curto não voltou para o próximo: ${center()}`);
    };
    const finish = r => {
        ai._apply = realApply;
        ai.sessions = [];
        ai._signature = null;
        ai._syncActivity(true);
        isl.settings.reset('enable-sentinel');
        globalThis.__result = r;
    };
    run().then(() => finish('ok'), e => finish(e.message));
    return 'started';
})()
