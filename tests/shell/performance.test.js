// wait: 45000
// The island must stay light: at rest it asks for no frames, while music
// plays the equalizer redraws only a few times a second (unless the user
// picks "smooth"), and the agent process scan never blocks the compositor.
(() => {
    const {GLib} = imports.gi;
    const isl = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux').stateObj._island;
    const set = isl.settings;
    const ai = isl.services.ai;
    globalThis.__result = 'pendente';
    const check = (cond, msg) => {
        if (!cond)
            throw new Error(msg);
    };
    const pause = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => r() ?? GLib.SOURCE_REMOVE));
    let frames = 0;
    const paintId = global.stage.connect('after-paint', () => frames++);
    const fps = async (ms = 3000) => {
        frames = 0;
        await pause(ms);
        return frames / ms * 1000;
    };
    const tmp = GLib.dir_make_tmp('dil-perf-XXXXXX');
    const fakeCodex = `${tmp}/codex`;
    let fakePid = 0;

    const run = async () => {
        set.set_boolean('enable-sentinel', false);
        set.set_boolean('enable-ai', false);
        isl._toastQueue.length = 0;
        if (isl._toast)
            isl.dismissToast();
        await pause(2500);
        const rest = await fps();
        check(rest < 1, `parada devia ficar sem redesenhar: ${rest.toFixed(1)} fps`);

        GLib.spawn_command_line_async('gjs -m @ROOT@/tests/shell/fake-mpris.js');
        await pause(4000);
        check(isl._activities.has('media'), 'música não apareceu');
        const light = await fps();
        check(light > 3 && light < 14, `equalizador leve devia ficar em ~10 fps: ${light.toFixed(1)}`);
        set.set_string('live-animations', 'off');
        await pause(500);
        const still = await fps();
        check(still < 1, `animações paradas ainda redesenham: ${still.toFixed(1)} fps`);
        set.set_string('live-animations', 'smooth');
        await pause(500);
        const smooth = await fps();
        check(smooth > 20, `suave devia ficar perto de 30 fps: ${smooth.toFixed(1)}`);
        set.reset('live-animations');

        // a fake agent CLI: found by the scan, which never stalls the shell
        // a copy of `sleep` named codex: its process name is what the scan sees
        imports.gi.Gio.File.new_for_path(GLib.find_program_in_path('sleep'))
            .copy(imports.gi.Gio.File.new_for_path(fakeCodex), imports.gi.Gio.FileCopyFlags.OVERWRITE, null, null);
        GLib.chmod(fakeCodex, 0o755);
        const [, pid] = GLib.spawn_async(tmp, [fakeCodex, '60'], null, GLib.SpawnFlags.DO_NOT_REAP_CHILD, null);
        fakePid = pid;
        GLib.spawn_command_line_async('pkill -f tests/shell/fake-mpris.js');
        await pause(1500);
        set.set_boolean('enable-ai', true);
        await pause(1500);
        // the scan must not run on the main thread: the call returns at once and
        // the reads finish in GLib's I/O threads (spawning `ps` blocked ~20 ms;
        // a loaded test machine makes "longest stall" too noisy to assert on)
        ai._procAt = 0;
        ai._procBusy = false;
        const t0 = GLib.get_monotonic_time();
        ai._processSessions();
        const syncMs = (GLib.get_monotonic_time() - t0) / 1000;
        check(syncMs < 5, `a varredura travou o shell por ${syncMs.toFixed(1)} ms`);
        await pause(1500);
        check(ai._procCache.some(s => s.tool === 'codex' && s.pid === fakePid), `codex falso não encontrado: ${JSON.stringify(ai._procCache)}`);
    };
    const finish = r => {
        global.stage.disconnect(paintId);
        if (fakePid)
            GLib.spawn_command_line_async(`kill ${fakePid}`);
        GLib.spawn_command_line_async('pkill -f tests/shell/fake-mpris.js');
        for (const k of ['enable-sentinel', 'enable-ai', 'live-animations'])
            set.reset(k);
        globalThis.__result = r;
    };
    run().then(() => finish('ok'), e => finish(e.message));
    return 'started';
})()
