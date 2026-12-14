// wait: 6000
// Every feature of this round can be switched off from "Personalizar Ilha".
(() => {
    const {GLib} = imports.gi;
    const ext = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux');
    const isl = ext.stateObj._island;
    const set = isl.settings;
    const KEYS = ['notification-hover-preview', 'media-hover-solo', 'web-video-seek', 'web-site-icon',
        'home-storage', 'marquee-names', 'ai-usage-countdown', 'controls-audio-tiles', 'tab-switch-on-hover'];
    const check = (cond, msg) => {
        if (!cond)
            throw new Error(msg);
    };
    globalThis.__result = 'pendente';
    for (const k of ['enable-ai', 'enable-sentinel'])
        set.set_boolean(k, false);
    isl._toastQueue.length = 0;
    if (isl._toast)
        isl.dismissToast();
    const finish = r => {
        isl.removeActivity('test');
        isl.collapse();
        for (const k of [...KEYS, 'enable-ai', 'enable-sentinel']) {
            if (set.settings_schema.has_key(k))
                set.reset(k);
        }
        globalThis.__result = r;
    };
    const run = async () => {
        const pause = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => r() ?? GLib.SOURCE_REMOVE));
        for (const k of KEYS)
            check(set.settings_schema.has_key(k) && set.get_boolean(k), `chave ${k} ausente ou desligada por padrão`);
        for (const k of KEYS)
            set.set_boolean(k, false);
        await pause(300);

        // hover preview: back to the old behaviour
        const saved = isl._toast;
        isl._toast = {kind: 'banner', source: 'notification'};
        const pol = isl._toastHoverPolicy();
        isl._toast = saved;
        check(!pol.preview, 'prévia no hover continua ligada');

        // music-only hover
        isl.setActivity('test', {priority: 99, tab: 'media', hoverTab: 'media', center: 'x'});
        await pause(500);
        const live = isl._views.live;
        const orig = live.pointerOnLeft;
        live.pointerOnLeft = () => true;
        const solo = isl._hoverSoloTab();
        live.pointerOnLeft = orig;
        check(solo === null, `hover exclusivo de música continua: ${solo}`);

        // web video ±10 s and site icon
        const mediaTab = isl._views.expanded._page('media');
        check(mediaTab._mode({canNext: false, canPrevious: false, canSeek: true}) === 'none', 'pulo de 10 s continua');
        const {Player} = await import(`file://${ext.path}/services/media.js`);
        const p = Object.create(Player.prototype);
        Object.defineProperty(p, 'site', {value: {host: 'youtube.com', origin: 'https://www.youtube.com'}});
        Object.assign(p, {_siteHost: null, siteIcon: null, _cancellable: null, _opts: {siteIcons: () => set.get_boolean('web-site-icon')}});
        p._syncSiteIcon();
        check(p._siteHost === null && p.siteIcon === null, 'ícone do site continua sendo buscado');

        // marquee
        isl.setActivity('test', {priority: 99, tab: 'ai', center: 'Sessão com um nome bem comprido que não cabe na pílula', marquee: true, _dirty: true});
        await pause(1800);
        check(!live._center.scrolling, 'letreiro continua rolando');

        // storage card and audio tiles
        isl.expand('home', {modal: false});
        await pause(600);
        // tab switching on hover: off means only a click selects
        const exp = isl._views.expanded;
        const savedTrail = exp._trail;
        exp._trail = [[0, 0], [1, 0]];
        exp._onTabHover('controls');
        exp._trail = savedTrail;
        check(exp.currentTab === 'home', `hover ainda troca de aba: ${exp.currentTab}`);
        check(!isl._views.expanded._page('home')._storage.actor.visible, 'armazenamento continua visível');
        isl.expand('controls', {modal: false});
        await pause(600);
        const c = isl._views.expanded._page('controls');
        check(!c._out.actor.visible && !c._mic.actor.visible, 'blocos de áudio continuam visíveis');
        check(c._dnd.actor.get_parent().layout_manager.get_child_at(0, 1) === c._dnd.actor, 'grade ficou com buraco');
        isl.collapse();

        // usage countdown
        const ai = isl.services.ai;
        const now = Math.floor(Date.now() / 1000);
        ai.usage = {tools: [], limits: {claude: {windows: [{id: 'five_hour', percent: 30, resets_at: now + 3600 * 3 + 960}]}}};
        ai.sessions = [{key: 'k', tool: 'claude', state: 'busy', title: 't', since: Date.now()}];
        ai._signature = null;
        ai._syncActivity(true);
        isl.removeActivity('test');
        await pause(500);
        const texts = [];
        const walk = a => {
            if (a instanceof imports.gi.St.Label)
                texts.push(a.text);
            a.get_children?.().forEach(walk);
        };
        walk(live._right.child);
        ai.sessions = [];
        ai._signature = null;
        ai._syncActivity(true);
        check(texts.includes('5h 30%'), `contagem continua: ${JSON.stringify(texts)}`);
    };
    run().then(() => finish('ok'), e => finish(e.message));
    return 'started';
})()
