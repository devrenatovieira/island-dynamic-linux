// wait: 8000
// A photo sent as pixel data (image-data hint → GdkPixbuf, portal → BytesIcon)
// fills the toast circle as a cover background, like a file avatar, instead of
// a square icon on the accent colour.
(() => {
    const {GLib, GdkPixbuf} = imports.gi;
    const isl = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux').stateObj._island;
    const set = isl.settings;
    globalThis.__result = 'pendente';
    const check = (cond, msg) => {
        if (!cond)
            throw new Error(msg);
    };
    const pause = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => r() ?? GLib.SOURCE_REMOVE));
    set.set_boolean('enable-ai', false);
    set.set_boolean('enable-sentinel', false);
    const pix = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, false, 8, 96, 64);
    pix.fill(0x30c060ff);
    const source = new __MT.Source({title: 'AppFoto', iconName: 'dialog-information-symbolic'});
    __M.messageTray.add(source);
    const run = async () => {
        isl._toastQueue.length = 0;
        if (isl._toast)
            isl.dismissToast();
        source.addNotification(new __MT.Notification({source, title: 'Foto', body: 'oi', gicon: pix}));
        for (let i = 0; i < 30 && !isl._toast?.image; i++)
            await pause(100);
        const t = isl._toast;
        check(t?.title === 'Foto', `toast errado: ${t?.title}`);
        check(t.image && GLib.file_test(t.image, GLib.FileTest.EXISTS), `foto não salva: ${t.image}`);
        const view = isl._views.toast;
        check(!view._icon.visible, 'ícone quadrado ainda visível sobre a cor de destaque');
        const style = view._iconBin.get_style() ?? '';
        check(style.includes('background-size: cover') && style.includes(t.image), `fundo sem a foto: ${style}`);
        const [w, h] = GdkPixbuf.Pixbuf.get_file_info(t.image).slice(1);
        check(w === 96 && h === 64, `imagem salva com ${w}x${h}`);
    };
    const finish = r => {
        source.destroy();
        globalThis.__result = r;
    };
    run().then(() => finish('ok'), e => finish(e.message));
    return 'started';
})()
