// wait: 6000
(() => {
    const {GLib} = imports.gi;
    const isl = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux').stateObj._island;
    const check = (cond, msg) => {
        if (!cond)
            throw new Error(msg);
    };
    globalThis.__result = 'pendente';
    isl.settings.set_boolean('enable-ai', false);
    isl.settings.set_boolean('enable-sentinel', false);
    isl._toastQueue.length = 0;
    if (isl._toast)
        isl.dismissToast();
    const LONG = 'Sessão com um nome bem comprido que não cabe na pílula';
    isl.setActivity('test', {priority: 99, tab: 'ai', center: LONG, marquee: true});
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
            }
            return GLib.SOURCE_REMOVE;
        });
    };
    step(1500, () => {
        const m = isl._views.live._center;
        check(m.text === LONG, `texto: ${m.text}`);
        const [w] = m.get_transformed_size();
        check(w > 40 && w <= 140, `largura do letreiro: ${w}`);
        check(m.scrolling, 'nome longo não está rolando');
    });
    step(1800, () => {
        globalThis.__x1 = isl._views.live._center._track.translation_x;
    });
    step(700, () => {
        const x2 = isl._views.live._center._track.translation_x;
        check(x2 < globalThis.__x1, `não andou: ${globalThis.__x1} → ${x2}`);
        // the pill hides the sign while open: the loop must stop, not spin
        isl.expand('home', {modal: false});
    });
    step(600, () => {
        check(!isl._views.live._center.scrolling, 'continuou rolando escondido');
        isl.collapse();
    });
    step(600, () => {
        check(isl._views.live._center.scrolling, 'não voltou a rolar ao reaparecer');
        isl.setActivity('test', {priority: 99, tab: 'ai', center: 'Curto', marquee: true, _dirty: true});
    });
    step(800, () => {
        const m = isl._views.live._center;
        check(m.text === 'Curto' && !m.scrolling, 'nome curto rolando');
        check(m._track.translation_x === 0, 'nome curto deslocado');
        isl.removeActivity('test');
        isl.settings.reset('enable-ai');
        isl.settings.reset('enable-sentinel');
        globalThis.__result = 'ok';
    });
    return 'started';
})()
