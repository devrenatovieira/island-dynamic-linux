// wait: 14000
(() => {
    const {Clutter, Gio, GLib} = imports.gi;
    const isl = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux').stateObj._island;
    const delay = isl.settings.get_int('hover-delay');
    const ptr = global.stage.context.get_backend().get_default_seat()
        .create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    const move = (x, y) => ptr.notify_absolute_motion(GLib.get_monotonic_time(), x, y);
    const centerOf = a => {
        const [x, y] = a.get_transformed_position();
        const [w, h] = a.get_transformed_size();
        return [x + w / 2, y + h / 2];
    };
    const check = (cond, msg) => {
        if (!cond)
            throw new Error(msg);
    };
    let t = 0;
    const step = (ms, fn) => {
        t += ms;
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, t, () => {
            if (globalThis.__result !== 'pendente')
                return GLib.SOURCE_REMOVE;
            try {
                fn();
            } catch (e) {
                globalThis.__result = e.message;
            }
            return GLib.SOURCE_REMOVE;
        });
    };
    const position = () => {
        const r = Gio.DBus.session.call_sync('org.mpris.MediaPlayer2.firefox.instance_1_1', '/org/mpris/MediaPlayer2',
            'org.freedesktop.DBus.Properties', 'Get', new GLib.Variant('(ss)', ['org.mpris.MediaPlayer2.Player', 'Position']),
            null, Gio.DBusCallFlags.NONE, 1000, null);
        return Number(r.deepUnpack()[0].deepUnpack());
    };
    const iconOf = button => button.child?.gicon?.get_names?.()[0] ?? '';

    globalThis.__result = 'pendente';
    const favDir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'island-dynamic-linux', 'favicons']);
    GLib.mkdir_with_parents(favDir, 0o700);
    // the cache names files by a hash of the host (no readable list of sites)
    const favName = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, 'youtube.com', -1).slice(0, 32);
    Gio.File.new_for_path('@ROOT@/extension/characters/grumete.png')
        .copy(Gio.File.new_for_path(`${favDir}/${favName}.ico`), Gio.FileCopyFlags.OVERWRITE, null, null);
    move(5, 880);
    // real agents and the system watcher on this machine would cover the music
    isl.settings.set_boolean('enable-ai', false);
    isl.settings.set_boolean('enable-sentinel', false);
    isl._toastQueue.length = 0;
    if (isl._toast)
        isl.dismissToast();
    GLib.spawn_command_line_async('gjs -m @ROOT@/tests/shell/fake-mpris.js');

    step(2500, () => {
        const p = isl.services.media.active;
        check(p, 'player não detectado');
        check(p.site?.host === 'youtube.com', `site: ${JSON.stringify(p.site)}`);
        check(p.siteIcon?.endsWith(`/favicons/${favName}.ico`), `ícone do site: ${p.siteIcon}`);
        isl.expand('media', {modal: false});
    });
    step(600, () => {
        const tab = isl._views.expanded._pages.get('media');
        check(iconOf(tab._next) === 'media-seek-forward-symbolic', `próximo: ${iconOf(tab._next)}`);
        check(iconOf(tab._prev) === 'media-seek-backward-symbolic', `anterior: ${iconOf(tab._prev)}`);
        check(tab._next.reactive, 'avançar desativado');
        globalThis.__pos0 = position();
        tab._next.emit('clicked', 1);
    });
    step(500, () => {
        const d = position() - globalThis.__pos0;
        check(d > 8e6 && d < 13e6, `avançar 10 s moveu ${d / 1e6}s`);
        isl._views.expanded._pages.get('media')._prev.emit('clicked', 1);
    });
    step(500, () => {
        const d = position() - globalThis.__pos0;
        check(Math.abs(d) < 3e6, `voltar 10 s: diferença ${d / 1e6}s`);
        // dragging the seek bar works without a track id too
        isl.services.media.active.seekTo(120);
    });
    step(500, () => {
        check(Math.abs(position() - 120e6) < 3e6, `barra de progresso foi para ${position() / 1e6}s`);
        isl.collapse();
    });
    // pointer on the music icon: only the music part opens
    step(3500, () => {
        isl._toastQueue.length = 0;
        if (isl._toast)
            isl.dismissToast();
    });
    step(300, () => {
        check(isl._views.live.actor.mapped && isl._topActivity()?.tab === 'media', `pílula não está mostrando a música: view=${isl._view?.constructor?.name} top=${isl._topActivity()?.tab} toast=${isl._toast?.title} expanded=${isl._expanded}`);
        move(...centerOf(isl._views.live._left));
    });
    step(delay + 600, () => {
        check(isl._expanded, 'hover no ícone não abriu');
        const ex = isl._views.expanded;
        check(ex.currentTab === 'media', `aba: ${ex.currentTab}`);
        check(!ex._tabBar.visible, 'barra de abas visível no modo só música');
        move(5, 880);
    });
    step(1400, () => {
        check(!isl._expanded, 'não fechou ao sair');
        move(...centerOf(isl._views.live._right));
    });
    step(delay + 600, () => {
        const ex = isl._views.expanded;
        check(isl._expanded && ex.currentTab === 'home', `hover fora do ícone: ${ex.currentTab}`);
        check(ex._tabBar.visible, 'barra de abas sumiu no hover normal');
        move(5, 880);
        isl.settings.reset('enable-ai');
        isl.settings.reset('enable-sentinel');
        globalThis.__result = 'ok';
    });
    return 'started';
})()
