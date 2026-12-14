// wait: 3000
// Translations: the shell runs in pt_BR (run.sh), so the island shows the
// Portuguese msgids; the installed en catalog answers English locales and,
// as the fallback, every locale without a catalog (de, C).
(() => {
    const ext = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux');
    const isl = ext.stateObj._island;
    const check = (cond, msg) => {
        if (!cond)
            throw new Error(msg);
    };
    globalThis.__result = 'pendente';
    const run = async () => {
        // the same module instance the extension uses (same URL)
        const i18n = await import(ext.dir.get_child('lib').get_child('i18n.js').get_uri());
        check(ext.dir.get_child('locale/en/LC_MESSAGES/island-dynamic-linux.mo').query_exists(null),
            'catálogo en não instalado (falta o gettext no make install?)');
        check(i18n._('Início') === 'Início', `pt_BR deveria manter o texto: "${i18n._('Início')}"`);
        isl.expand('home', {modal: false});
        check(isl._views.expanded._title.text === 'Início', `título da aba: "${isl._views.expanded._title.text}"`);
        isl.collapse();
        for (const langs of [['en_US.UTF-8', 'en_US', 'en', 'C'], ['de_DE.UTF-8', 'de_DE', 'de', 'C'], ['C']]) {
            const t = i18n.translatorFor(langs);
            const got = t.gettext('Notificações e agenda');
            check(got === 'Notifications and calendar', `${langs[0]}: "${got}"`);
            const one = i18n.fmt(t.ngettext('{n} agente', '{n} agentes', 1), {n: 1});
            const many = i18n.fmt(t.ngettext('{n} agente', '{n} agentes', 3), {n: 3});
            check(one === '1 agent' && many === '3 agents', `${langs[0]} plural: "${one}" / "${many}"`);
        }
        const pt = i18n.translatorFor(['de_DE', 'de', 'pt_BR', 'pt', 'C']);
        check(pt.gettext('Notificações e agenda') === 'Notificações e agenda', 'pt depois de de: deveria ficar em português');
        return 'ok';
    };
    run().then(r => {
        globalThis.__result = r;
    }, e => {
        globalThis.__result = e.message;
    });
})();
