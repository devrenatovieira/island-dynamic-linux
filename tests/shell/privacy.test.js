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
    };
    const finish = r => {
        set.reset('enable-privacy');
        globalThis.__result = r;
    };
    run().then(() => finish('ok'), e => finish(e.message));
    return 'started';
})()
