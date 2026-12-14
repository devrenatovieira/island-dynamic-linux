// wait: 30000
// Sound from an app without MPRIS shows on the pill; with a player playing
// too, the pill takes turns between them, each with its whole name; the
// browser's own stream for the MPRIS video is not counted twice.
(() => {
    const {GLib} = imports.gi;
    const isl = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux').stateObj._island;
    const media = isl.services.media;
    const sounds = media._sounds;
    globalThis.__result = 'pendente';
    const check = (cond, msg) => {
        if (!cond)
            throw new Error(msg);
    };
    const pause = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => r() ?? GLib.SOURCE_REMOVE));
    const spec = () => isl._activities.get('media');
    const stream = o => ({index: 1, app: '', title: '', pid: 999999, binary: '', appId: '', iconName: '',
        corked: false, muted: false, role: '', ...o});
    // no sound server in the test shell: the watcher's list is faked
    let fake = [];
    Object.defineProperty(sounds, 'audible', {get: () => fake, configurable: true});
    const setSounds = list => {
        fake = list;
        sounds.emit('changed');
    };
    const GAME = stream({index: 7, app: 'Steam', binary: 'steam', title: 'Jogo legal'});
    const YT = stream({index: 8, app: 'Firefox', binary: 'firefox', title: 'Vídeo de teste - YouTube'});

    const run = async () => {
        isl.settings.set_boolean('enable-ai', false);
        isl.settings.set_boolean('enable-sentinel', false);
        isl._toastQueue.length = 0;
        if (isl._toast)
            isl.dismissToast();

        setSounds([GAME]);
        await pause(300);
        check(spec()?.center === 'Jogo legal · Steam', `som sem MPRIS não apareceu: ${spec()?.center}`);
        check(spec().marquee, 'nome inteiro devia rolar');
        check(media.otherSounds.length === 1, 'lista de outros sons');

        isl.settings.set_boolean('media-any-audio', false);
        await pause(200);
        // the watcher stops; the faked list stays, so only the key is checked here
        check(!sounds._running, 'watcher devia parar com a opção desligada');
        isl.settings.reset('media-any-audio');

        GLib.spawn_command_line_async('gjs -m @ROOT@/tests/shell/fake-mpris.js');
        await pause(2500);
        check(media.active?.status === 'Playing', 'player falso não tocou');
        setSounds([GAME, YT]); // Firefox's own stream is the MPRIS video
        await pause(300);
        check(media.otherSounds.length === 1 && media.otherSounds[0].index === 7, `stream do vídeo contado em dobro: ${JSON.stringify(media.otherSounds.map(s => s.index))}`);
        check(media.sources.length === 2, `fontes: ${media.sources.length}`);
        // watch the pill for 10 s: both take turns, each for the minimum 4 s or more
        const seen = [];
        for (let i = 0; i < 40; i++) {
            const c = spec()?.center;
            if (seen.at(-1)?.c !== c)
                seen.push({c, at: Date.now()});
            await pause(250);
        }
        const names = new Set(seen.map(x => x.c));
        check(names.has('Vídeo de teste') && names.has('Jogo legal · Steam') && names.size === 2,
            `não alternou: ${seen.map(x => x.c).join(' → ')}`);
        for (let i = 1; i < seen.length - 1; i++)
            check(seen[i + 1].at - seen[i].at >= 3500, `trocou rápido demais: ${seen[i + 1].at - seen[i].at} ms`);

        isl.settings.set_boolean('media-rotate', false);
        await pause(300);
        const fixed = spec()?.center;
        await pause(5500);
        check(spec()?.center === fixed, 'rodízio desligado não devia alternar');
        isl.settings.reset('media-rotate');

        setSounds([]);
        await pause(300);
        check(media.sources.length === 1 && spec(), 'só o player devia ficar');
    };
    const finish = r => {
        delete sounds.audible;
        sounds.emit('changed');
        for (const k of ['enable-ai', 'enable-sentinel', 'media-any-audio', 'media-rotate'])
            isl.settings.reset(k);
        GLib.spawn_command_line_async('pkill -f tests/shell/fake-mpris.js');
        globalThis.__result = r;
    };
    run().then(() => finish('ok'), e => finish(e.message));
    return 'started';
})()
