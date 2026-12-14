// wait: 15000
// Clipboard images: a copied picture must stay valid after the clipboard
// changes and memory is collected. Opening the history page with an image in
// it used to crash the whole shell (SIGSEGV in clipboard.js add_child), which
// ends the Wayland session: the user is thrown back to the login screen.
(() => {
    const {GLib, GdkPixbuf, St} = imports.gi;
    const System = imports.system;
    const ext = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux');
    const isl = ext.stateObj._island;
    const svc = isl.services.clipboard;
    const clip = St.Clipboard.get_default();
    const CB = St.ClipboardType.CLIPBOARD;
    globalThis.__result = 'pendente';
    const check = (cond, msg) => {
        if (!cond)
            throw new Error(msg);
    };
    const pause = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => r() ?? GLib.SOURCE_REMOVE));
    // a real PNG made here: no dependency on files of the machine
    const pix = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, false, 8, 128, 128);
    pix.fill(0x3478f6ff);
    const png = new GLib.Bytes(pix.save_to_bufferv('png', [], [])[1]);
    const run = async () => {
        svc.clear();
        clip.set_content(CB, 'image/png', png);
        for (let i = 0; i < 40 && svc.items[0]?.kind !== 'image'; i++)
            await pause(100); // the read is async: slower on a busy machine
        check(svc.items[0]?.kind === 'image', `imagem não entrou: ${svc.items[0]?.kind}`);
        const size = png.get_size();
        // churn: new copies, garbage collection, pages built and torn down
        for (let round = 0; round < 6; round++) {
            clip.set_text(CB, `texto ${round}`);
            await pause(150);
            System.gc();
            await pause(50);
            svc.open();
            await pause(300);
            const img = svc.items.find(i => i.kind === 'image');
            check(img && img.bytes.get_size() === size, `bytes da imagem mudaram: ${img?.bytes.get_size()} != ${size}`);
            isl.collapse();
            await pause(200);
        }
        // picking it puts the same picture back on the clipboard
        const img = svc.items.find(i => i.kind === 'image');
        isl.settings.set_boolean('clipboard-paste-on-select', false);
        svc.pick(img);
        await pause(300);
        // read inside the callback: St frees the bytes right after it returns
        const got = await new Promise(r => clip.get_content(CB, 'image/png', (_c, b) => r(b?.get_size() ?? 0)));
        check(got === size, `imagem de volta com ${got} bytes`);
    };
    const finish = r => {
        isl.settings.reset('clipboard-paste-on-select');
        isl.collapse();
        globalThis.__result = r;
    };
    run().then(() => finish('ok'), e => finish(e.message));
    return 'started';
})()
