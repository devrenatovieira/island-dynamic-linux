// wait: 3000
// Text size: "Muito grande" scales the island's letters by 1.3 and widens the
// open island; back to "Normal" everything returns to the design sizes.
(() => {
    const {GLib} = imports.gi;
    const isl = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux').stateObj._island;
    const set = isl.settings;
    const svc = isl.services.textsize;
    const exp = isl._views.expanded;
    globalThis.__result = 'pendente';
    const check = (cond, msg) => {
        if (!cond)
            throw new Error(msg);
    };
    const pause = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => r() ?? GLib.SOURCE_REMOVE));
    const fontPx = actor => actor.get_theme_node().get_font().get_size() / 1024 * 96 / 72;
    const run = async () => {
        check(svc, 'serviço de tamanho do texto não existe');
        check(set.get_string('text-size') === 'normal' && svc.scale === 1, 'deveria começar no normal');
        isl.expand('home', {modal: false});
        await pause(400);
        const title = exp._title;
        const base = fontPx(title);
        const width = exp.actor.width;

        set.set_string('text-size', 'larger');
        await pause(400);
        check(svc.scale === 1.3, `escala ${svc.scale}`);
        const big = fontPx(title);
        check(Math.abs(big / base - 1.3) < 0.05, `título não cresceu 30%: ${base.toFixed(1)} → ${big.toFixed(1)}`);
        check(exp.actor.width > width * 1.2, `ilha aberta não alargou: ${width} → ${exp.actor.width}`);

        set.set_string('text-size', 'normal');
        await pause(400);
        check(svc.scale === 1 && Math.abs(fontPx(title) - base) < 0.1, 'voltar ao normal não restaurou o título');
        check(Math.abs(exp.actor.width - width) < 2, 'voltar ao normal não restaurou a largura');
    };
    const finish = r => {
        isl.collapse();
        set.reset('text-size');
        globalThis.__result = r;
    };
    run().then(() => finish('ok'), e => finish(e.message));
    return 'started';
})()
