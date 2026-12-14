// wait: 12000
// The music position bar: while dragging the clock shows the target time and
// the song only moves on release; the mouse wheel seeks once it stops; with
// the bar focused, the arrow keys jump 5 s instead of switching tabs.
(() => {
    const {Clutter, Gio, GLib} = imports.gi;
    const isl = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux').stateObj._island;
    globalThis.__result = 'pendente';
    const check = (cond, msg) => {
        if (!cond)
            throw new Error(msg);
    };
    const pause = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => r() ?? GLib.SOURCE_REMOVE));
    const position = () => {
        const r = Gio.DBus.session.call_sync('org.mpris.MediaPlayer2.firefox.instance_1_1', '/org/mpris/MediaPlayer2',
            'org.freedesktop.DBus.Properties', 'Get', new GLib.Variant('(ss)', ['org.mpris.MediaPlayer2.Player', 'Position']),
            null, Gio.DBusCallFlags.NONE, 1000, null);
        return Number(r.deepUnpack()[0].deepUnpack()) / 1e6;
    };
    const near = (a, b, tol = 3) => Math.abs(a - b) <= tol;
    const key = sym => ({get_key_symbol: () => sym});
    const run = async () => {
        isl.settings.set_boolean('enable-ai', false);
        isl.settings.set_boolean('enable-sentinel', false);
        isl._toastQueue.length = 0;
        if (isl._toast)
            isl.dismissToast();
        GLib.spawn_command_line_async('gjs -m @ROOT@/tests/shell/fake-mpris.js');
        await pause(2500);
        const p = isl.services.media.active;
        check(p?.canSeek && p.length === 300, `player: ${p?.length}`);
        isl.expand('media', {modal: false});
        await pause(700);
        const tab = isl._views.expanded._pages.get('media');
        const bar = tab._seek;
        check(bar.reactive, 'barra sem reação');
        check(bar.get_height() >= 20, `área de clique baixa: ${bar.get_height()}`);

        // drag: the clock follows, the song waits for the release
        const before = position();
        bar.emit('drag-begin');
        bar.value = 0.5;
        check(tab._elapsed.text === '2:30' && tab._elapsed.has_style_class_name('dil-media-time-scrub'), `relógio ao arrastar: ${tab._elapsed.text}`);
        check(tab._remaining.text === '-2:30', `restante ao arrastar: ${tab._remaining.text}`);
        await pause(700);
        check(near(position(), before, 1.5), 'música andou antes de soltar');
        check(bar.value === 0.5, 'barra voltou sozinha durante o arraste');
        bar.emit('drag-end');
        await pause(400);
        check(near(position(), 150), `soltar não levou a 2:30: ${position()}`);
        check(!tab._elapsed.has_style_class_name('dil-media-time-scrub'), 'destaque ficou depois de soltar');

        // wheel (value changes without a drag): seeks once it stops
        bar.value = 0.25;
        await pause(100);
        check(near(position(), 150), 'rolagem buscou antes de parar');
        await pause(500);
        check(near(position(), 75), `rolagem não levou a 1:15: ${position()}`);

        // arrows with the bar focused: ±5 s, the tab stays
        bar.grab_key_focus();
        const p0 = position();
        check(isl._views.expanded.handleKey(key(Clutter.KEY_Right)), 'seta não foi tratada');
        await pause(300);
        check(near(position() - p0, 5, 1.5), `seta → andou ${position() - p0}s`);
        check(isl._views.expanded.currentTab === 'media', `seta trocou de aba: ${isl._views.expanded.currentTab}`);
        global.stage.set_key_focus(null);
        check(isl._views.expanded.handleKey(key(Clutter.KEY_Right)) && isl._views.expanded.currentTab !== 'media', 'sem foco na barra a seta devia trocar de aba');
    };
    const finish = r => {
        isl.collapse();
        GLib.spawn_command_line_async('pkill -f tests/shell/fake-mpris.js');
        isl.settings.reset('enable-ai');
        isl.settings.reset('enable-sentinel');
        globalThis.__result = r;
    };
    run().then(() => finish('ok'), e => finish(e.message));
    return 'started';
})()
