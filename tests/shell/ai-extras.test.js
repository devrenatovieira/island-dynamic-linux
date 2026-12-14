// wait: 9000
// Bloco 4/4b: agents take turns on the pill, finish toast with git diff,
// plan-limit alerts, permission queue "1 de N", themes and reduced motion.
(() => {
    const {Gio, GLib} = imports.gi;
    const isl = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux').stateObj._island;
    const set = isl.settings;
    const ai = isl.services.ai;
    const prompts = isl.services.prompts;
    globalThis.__result = 'pendente';
    const check = (cond, msg) => {
        if (!cond)
            throw new Error(msg);
    };
    const pause = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => r() ?? GLib.SOURCE_REMOVE));
    const clearToasts = () => {
        isl._toastQueue.length = 0;
        while (isl._toast)
            isl.dismissToast();
    };
    const center = () => isl._activities.get('ai')?.center;
    const sh = argv => GLib.spawn_sync(null, argv, null, GLib.SpawnFlags.SEARCH_PATH, null);
    const tmp = GLib.dir_make_tmp('dil-b4-XXXXXX');
    const NL = String.fromCharCode(10); // Eval goes through GVariant text: no backslash escapes here

    const rotation = () => {
        ai.sessions = [
            {key: 'a', tool: 'claude', state: 'busy', title: 'alfa', since: Date.now()},
            {key: 'b', tool: 'codex', state: 'busy', title: 'beta', since: Date.now()},
            {key: 'c', tool: 'claude', state: 'busy', title: 'gama', since: Date.now()},
        ];
        ai._signature = null;
        ai._shownKey = null;
        ai._syncActivity(true);
        check(center() === 'alfa', `rodízio: primeiro devia ser alfa, veio ${center()}`);
        check(ai._rotateId, 'rodízio: timer não ligou');
        ai._syncActivity(true, {advance: true});
        check(center() === 'beta', `rodízio: depois devia ser beta, veio ${center()}`);
        ai.sessions[2].state = 'waiting';
        ai._syncActivity(true);
        // waiting: the AI's name and what it wants, not the session's name
        check(center() === 'Claude precisa de você', `rodízio: quem espera aparece na hora, veio ${center()}`);
        check(isl._activities.get('ai').priority === 70, 'rodízio: esperando deveria ter prioridade 70');
        set.set_boolean('ai-rotate-agents', false);
        check(center() === 'Claude precisa de você', `rodízio desligado: resumo, veio ${center()}`);
        check(!ai._rotateId, 'rodízio desligado: timer devia parar');
        set.reset('ai-rotate-agents');
        ai.sessions = [ai.sessions[0]];
        ai._syncActivity(true);
        check(center() === 'alfa' && !ai._rotateId, 'um agente só: igual a antes, sem timer');
        // it finishes: "Claude concluiu" for a moment, then only the icon, behind everything
        ai.sessions = [{key: 'a', tool: 'claude', state: 'idle', title: 'alfa', since: Date.now()}];
        ai._markDone(ai.sessions[0]);
        ai._syncActivity(true);
        check(center() === 'Claude concluiu', `concluiu: veio ${center()}`);
        check(isl._activities.get('ai').priority > 40, 'concluiu devia passar na frente da música por um momento');
        GLib.source_remove(ai._doneId);
        ai._doneId = 0;
        ai._done = null;
        ai._syncActivity(true);
        check(isl._activities.has('ai') && !center(), `parado: só o ícone, veio ${center()}`);
        check(isl._activities.get('ai').priority < 40, 'parado: a música toma o espaço de volta');
        set.set_boolean('ai-idle-icon', false);
        check(!isl._activities.has('ai'), 'ícone parado desligado: some');
        set.reset('ai-idle-icon');
        ai.sessions = [];
        ai._signature = null;
        ai._syncActivity(true);
    };

    const finishDiff = async () => {
        const dir = `${tmp}/repo`;
        GLib.mkdir_with_parents(dir, 0o700);
        sh(['git', '-C', dir, 'init', '-q']);
        GLib.file_set_contents(`${dir}/a.txt`, ['um', 'dois', ''].join(NL));
        sh(['git', '-C', dir, 'add', 'a.txt']);
        GLib.file_set_contents(`${dir}/a.txt`, ['um', 'três', 'quatro', ''].join(NL));
        clearToasts();
        await ai._toastDone({key: 'x', tool: 'claude', title: 'repo', cwd: dir, pid: 0}, 120000);
        const t = isl._toast;
        check(t?.id === 'ai-x', `resumo: aviso não apareceu (${t?.id})`);
        check(t.subtitle === 'Terminou · 1 arquivo (+2 −1) · repo', `resumo: subtítulo ${t.subtitle}`);
        check(t.actions?.[0]?.label === 'Ver diff', 'resumo: falta Ver diff');
        clearToasts();
        await ai._toastDone({key: 'y', tool: 'claude', title: 'fora', cwd: tmp, pid: 0}, 120000);
        check(isl._toast?.subtitle === 'fora · 2 min' && !isl._toast.actions, `fora de repo: ${isl._toast?.subtitle}`);
        clearToasts();
    };

    const alerts = () => {
        const now = Math.floor(Date.now() / 1000);
        const saved = ai.usage;
        ai._alertState = null;
        ai.usage = {tools: [], limits: {claude: {name: 'Claude', windows: [{id: 'five_hour', label: '5 horas', percent: 83, resets_at: now + 3600}]}}};
        clearToasts();
        ai._checkAlerts();
        check(isl._toast?.id === 'ai-limit-claude-five_hour', `alerta: não avisou (${isl._toast?.id})`);
        check(isl._toast.title === 'Claude: 83% da janela de 5 horas', `alerta: título ${isl._toast.title}`);
        clearToasts();
        ai._checkAlerts();
        check(!isl._toast, 'alerta: repetiu o mesmo limite');
        set.set_boolean('ai-usage-alerts', false);
        ai.usage.limits.claude.windows[0].percent = 97;
        ai._checkAlerts();
        check(!isl._toast, 'alerta desligado: não devia avisar');
        set.reset('ai-usage-alerts');
        ai.usage = saved;
    };

    const queue = async () => {
        const dir = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'island-dynamic-linux', 'prompts']);
        const pid = new Gio.Credentials().get_unix_pid();
        clearToasts();
        const write = (id, cmd) => GLib.file_set_contents(`${dir}/${id}.json`, JSON.stringify({
            tool: 'claude', tool_name: 'Bash', tool_input: {command: cmd}, cwd: '/tmp/proj', pid,
        }));
        write('claude-t-1', 'echo um');
        await pause(400);
        check(isl._toast?.id === 'prompt-claude-t-1', `fila: primeiro pedido não apareceu (${isl._toast?.id})`);
        check(isl._toast.subtitle === 'em proj', `fila: um só não mostra contagem (${isl._toast.subtitle})`);
        write('claude-t-2', 'echo dois');
        await pause(400);
        check(isl._toast?.id === 'prompt-claude-t-1' && isl._toast.subtitle === 'em proj · 1 de 2', `fila: ${isl._toast?.subtitle}`);
        prompts._respond(prompts._known.get('claude-t-1'), {decision: 'deny'});
        check(isl._toast?.id === 'prompt-claude-t-2', `fila: o próximo não veio (${isl._toast?.id})`);
        check(isl._toast.subtitle === 'em proj', `fila: último sem contagem (${isl._toast.subtitle})`);
        prompts._respond(prompts._known.get('claude-t-2'), {decision: 'deny'});
        for (const id of ['claude-t-1', 'claude-t-2'])
            GLib.unlink(`${dir}/${id}.json`);
        clearToasts();
    };

    const themes = () => {
        set.set_string('theme', 'glass');
        check(isl.actor.has_style_class_name('dil-theme-glass'), 'tema: classe vidro');
        check(isl._bg.get_style().includes('border: 1px solid rgba(255,255,255'), `tema vidro: ${isl._bg.get_style()}`);
        set.set_string('theme', 'minimal');
        check(!isl.actor.has_style_class_name('dil-theme-glass') && isl.actor.has_style_class_name('dil-theme-minimal'), 'tema: troca de classe');
        check(isl._bg.get_style().includes('box-shadow: none') && !isl._blur, `tema minimalista: ${isl._bg.get_style()}`);
        set.set_int('island-opacity', 80);
        check(isl._bg.get_style().includes(',0.8)'), `tema: opacidade continua valendo: ${isl._bg.get_style()}`);
        set.reset('island-opacity');
        set.reset('theme');
        check(isl.actor.has_style_class_name('dil-theme-classic'), 'tema: clássico de volta');
    };

    const motion = () => {
        const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        const sp = isl._springs;
        iface.set_boolean('enable-animations', true);
        const w0 = sp.target('w');
        sp.setTargets({w: w0 + 200});
        check(sp._timeline, 'movimento: com animações a mola anima');
        iface.set_boolean('enable-animations', false);
        check(!sp._timeline && sp.get('w') === w0 + 200, 'movimento: ao desligar, a mola assenta na hora');
        sp.setTargets({w: w0});
        check(!sp._timeline && sp.get('w') === w0, 'movimento: sem animações, sem quicar');
        set.set_boolean('motion-follow-system', false);
        sp.setTargets({w: w0 + 100});
        check(sp._timeline, 'movimento: sem seguir o sistema, anima mesmo assim');
        set.reset('motion-follow-system');
        iface.reset('enable-animations');
        isl.relayout({immediate: true});
    };

    const run = async () => {
        set.set_boolean('enable-sentinel', false);
        rotation();
        await finishDiff();
        alerts();
        await queue();
        themes();
        motion();
    };
    run().then(() => {
        globalThis.__result = 'ok';
    }).catch(e => {
        globalThis.__result = `${e.message || e} @ ${String(e.stack ?? '').split(NL)[0]}`;
    }).finally(() => {
        set.reset('enable-sentinel');
        sh(['rm', '-rf', tmp]);
    });
    return 'started';
})()
