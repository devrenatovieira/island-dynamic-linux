// wait: 4000
// Only real images become a site's icon; an HTML "soft 404" never does.
(() => {
    const {GLib, Soup} = imports.gi;
    const ext = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux');
    globalThis.__result = 'pendente';
    const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13]);
    const server = new Soup.Server({});
    server.add_handler('/favicon.ico', (srv, msg) => {
        const host = msg.get_uri().get_host();
        if (host === 'localhost')
            msg.set_response('image/x-icon', Soup.MemoryUse.COPY, PNG);
        else
            msg.set_response('text/html', Soup.MemoryUse.COPY, new TextEncoder().encode('<!DOCTYPE html><html>oi</html>'));
        msg.set_status(200, null);
    });
    server.listen_local(0, 0);
    const port = server.get_uris()[0].get_port();
    import(`file://${ext.path}/lib/utils.js`).then(async ({resolveFavicon}) => {
        const html = await resolveFavicon({host: '127.0.0.1', origin: `http://127.0.0.1:${port}`});
        if (html !== null)
            throw new Error(`HTML virou ícone: ${html}`);
        const png = await resolveFavicon({host: 'localhost', origin: `http://localhost:${port}`});
        if (!png || !GLib.file_test(png, GLib.FileTest.EXISTS))
            throw new Error('PNG não foi guardado');
        if (png.includes('localhost'))
            throw new Error(`nome do site legível no cache: ${png}`);
        GLib.unlink(png);
    }).then(() => {
        globalThis.__result = 'ok';
    }, e => {
        globalThis.__result = e.message;
    }).finally(() => server.disconnect());
    return 'started';
})()
