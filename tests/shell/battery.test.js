// wait: 6000
// Battery protection on the island: the Controls tile says what the battery
// is doing (resting on the charger, charging to the limit…) and can be
// switched off in Personalizar Ilha. The helper is never installed in the
// test shell, so nothing here touches the real battery; it is faked below.
(() => {
    const {GLib} = imports.gi;
    const isl = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux').stateObj._island;
    const power = isl.services.power;
    const set = isl.settings;
    globalThis.__result = 'pendente';
    const check = (cond, msg) => {
        if (!cond)
            throw new Error(msg);
    };
    const pause = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => r() ?? GLib.SOURCE_REMOVE));
    const walk = (a, out = []) => {
        out.push(a);
        for (const c of a.get_children())
            walk(c, out);
        return out;
    };
    const texts = a => walk(a).filter(x => x.clutter_text && typeof x.text === 'string').map(x => x.text);
    const fake = (name, get) => Object.defineProperty(power, name, {get, configurable: true});
    let state = 4; // UPower: fully charged, on the charger
    let helper = false;
    fake('protectionSupported', () => true);
    fake('helperInstalled', () => helper);
    fake('state', () => state);
    power._syncProtection = async () => {}; // never pkexec in a test

    const tileTexts = () => {
        const tab = isl._views.expanded._pages.get('controls');
        const grid = walk(tab.actor).find(a => a.has_style_class_name?.('dil-tiles'));
        return grid.get_children().filter(t => t.visible).map(texts).find(t => t[0] === 'Proteger bateria') ?? null;
    };
    const run = async () => {
        isl.expand('controls', {modal: false});
        await pause(600);
        isl._views.expanded._pages.get('controls')._layoutTiles();
        check(tileTexts(), 'botão Proteger bateria não aparece');
        check(tileTexts()[1].startsWith('Toque para ativar'), `sem ajudante: ${tileTexts()}`);

        helper = true;
        set.set_boolean('battery-protect', true);
        power.emit('changed');
        await pause(200);
        check(power.batteryMode === 'rest', `modo: ${power.batteryMode}`);
        check(tileTexts()[1] === 'Em repouso · na tomada', `repouso: ${tileTexts()}`);

        state = 1;
        power.emit('changed');
        await pause(200);
        check(tileTexts()[1] === 'Carregando até 100%', `carregando: ${tileTexts()}`);
        state = 2;
        power.emit('changed');
        await pause(200);
        check(tileTexts()[1] === 'Volta a carregar abaixo de 95%', `na bateria: ${tileTexts()}`);

        set.set_boolean('controls-battery-tile', false);
        await pause(200);
        check(!tileTexts(), 'botão devia sumir com a opção desligada');
    };
    const finish = r => {
        for (const n of ['protectionSupported', 'helperInstalled', 'state'])
            delete power[n];
        delete power._syncProtection;
        for (const k of ['battery-protect', 'controls-battery-tile'])
            set.reset(k);
        isl.collapse();
        globalThis.__result = r;
    };
    run().then(() => finish('ok'), e => finish(e.message));
    return 'started';
})()
