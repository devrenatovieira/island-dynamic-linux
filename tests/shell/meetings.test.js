// wait: 3000
// Next meeting: "Daily em 5 min" inside the lead time, nothing outside it, a
// toast one minute before with "Entrar" for a Meet link or "Abrir agenda".
(() => {
    const {GLib, GObject} = imports.gi;
    const ext = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux');
    const isl = ext.stateObj._island;
    const set = isl.settings;
    const svc = isl.services.meetings;
    globalThis.__result = 'pendente';
    const check = (cond, msg) => {
        if (!cond)
            throw new Error(msg);
    };
    const pause = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => r() ?? GLib.SOURCE_REMOVE));
    const FakeSource = GObject.registerClass({GTypeName: 'DilTestFakeEventSource', Signals: {changed: {}}}, class extends GObject.Object {});
    const NL = String.fromCharCode(10); // no backslash escapes: gdbus would unescape them
    const src = new FakeSource();
    src.events = [];
    src.getEvents = () => src.events;
    const ev = (id, summary, inSec) => ({
        id: `src${NL}${id}${NL}`, summary,
        date: new Date(Date.now() + inSec * 1000),
        end: new Date(Date.now() + (inSec + 1800) * 1000),
    });
    const toasts = () => [isl._toast, ...isl._toastQueue].filter(Boolean);
    const run = async () => {
        check(svc, 'serviço de reuniões não existe');
        check(set.get_int('meeting-lead-minutes') === 10, 'antecedência padrão não é 10');
        svc.setSource(src);
        check(!isl.hasActivity('meeting'), 'atividade sem eventos');

        src.events = [ev('a', 'Daily', 270)];
        src.emit('changed');
        check(isl._activities.get('meeting')?.center === 'Daily em 5 min', `texto: ${isl._activities.get('meeting')?.center}`);
        check(!toasts().some(t => t.id?.startsWith('meeting-')), 'aviso antes da hora');

        set.set_int('meeting-lead-minutes', 3);
        check(!isl.hasActivity('meeting'), 'fora da antecedência e ainda aparece');
        set.reset('meeting-lead-minutes');

        // one minute before: toast with "Abrir agenda" (no link)
        src.events = [ev('b', 'Revisão', 40)];
        src.emit('changed');
        await pause(300);
        let t = toasts().find(x => x.id === `meeting-src${NL}b${NL}`);
        check(t && t.actions[0].label === 'Abrir agenda', `aviso de 1 min: ${JSON.stringify(t?.actions?.map(a => a.label))}`);
        isl.removeToast(t.id);

        // a Meet link in the event: "Entrar"
        src.events = [ev('c', 'Planejamento https://meet.google.com/abc-defg-hij', 40)];
        src.emit('changed');
        await pause(300);
        check(svc.current?.link === 'https://meet.google.com/abc-defg-hij', `link: ${svc.current?.link}`);
        t = toasts().find(x => x.id === `meeting-src${NL}c${NL}`);
        check(t && t.actions[0].label === 'Entrar', `aviso com link sem Entrar: ${JSON.stringify(t?.actions?.map(a => a.label))}`);
        isl.removeToast(t.id);

        set.set_boolean('enable-meetings', false);
        check(!isl.hasActivity('meeting'), 'desligado e ainda aparece');
    };
    const finish = r => {
        set.reset('enable-meetings');
        set.reset('meeting-lead-minutes');
        try {
            svc.setSource(null);
        } catch {}
        globalThis.__result = r;
    };
    run().then(() => finish('ok'), e => finish(e.message));
    return 'started';
})()
