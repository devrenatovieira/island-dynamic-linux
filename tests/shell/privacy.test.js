// wait: 2500
// Privacy indicator: a screen-sharing handle puts a purple dot on the island
// until it stops; switching the option off hides it; the camera monitor is
// used where the Shell has one.
(() => {
    const {GLib, GObject, Shell} = imports.gi;
    const ext = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux');
    const isl = ext.stateObj._island;
    const set = isl.settings;
    const svc = isl.services.privacy;
    globalThis.__result = 'pendente';
    const check = (cond, msg) => {
        if (!cond)
            throw new Error(msg);
    };
    const pause = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => r() ?? GLib.SOURCE_REMOVE));
    const FakeHandle = GObject.registerClass({GTypeName: 'DilTestFakeRemoteHandle', Signals: {stopped: {}}}, class extends GObject.Object {});
    const run = async () => {
        check(svc, 'serviço de privacidade não existe');
        check(set.get_boolean('enable-privacy'), 'enable-privacy deveria vir ligado');
        check(Boolean(Shell.CameraMonitor) === Boolean(svc._camera), 'monitor de câmera não criado');
        check(!isl.hasActivity('privacy'), 'indicador aparece sem nada em uso');

        const h = new FakeHandle();
        svc._onHandle(h);
        await pause(100);
        check(svc.state.screen && isl.hasActivity('privacy'), 'compartilhar a tela não mostrou o indicador');
        check(isl._activities.get('privacy').accent === '#bf5af2', 'ponto da tela não é roxo');

        set.set_boolean('enable-privacy', false);
        check(!isl.hasActivity('privacy'), 'desligado e ainda aparece');
        set.set_boolean('enable-privacy', true);
        check(isl.hasActivity('privacy'), 'religar não voltou');

        h.emit('stopped');
        check(!svc.state.screen && !isl.hasActivity('privacy'), 'parar o compartilhamento não tirou o indicador');

        // a call: the mic in use shows the app and the time since it started
        const realOutputs = svc._micOutputs;
        svc._micOutputs = () => [{appId: 'zoom', name: 'Zoom'}];
        try {
            svc._sync();
            check(svc.state.mic[0] === 'Zoom' && isl.hasActivity('privacy'), 'microfone em uso não mostrou o indicador');
            check(/^0:0[0-9]$/.test(svc.callTime()), `tempo de chamada inesperado: "${svc.callTime()}"`);
            check(svc._tickId, 'relógio da chamada não está rodando');
            set.set_boolean('privacy-call-timer', false);
            check(!svc._tickId && isl.hasActivity('privacy'), 'desligar o tempo não parou o relógio');
            set.set_boolean('privacy-call-timer', true);
            check(svc._tickId, 'religar o tempo não voltou');
        } finally {
            svc._micOutputs = realOutputs;
            svc._sync();
        }
        check(!svc._tickId && !isl.hasActivity('privacy'), 'fim da chamada não tirou o relógio');
    };
    const finish = r => {
        set.reset('enable-privacy');
        set.reset('privacy-call-timer');
        globalThis.__result = r;
    };
    run().then(() => finish('ok'), e => finish(e.message));
    return 'started';
})()
