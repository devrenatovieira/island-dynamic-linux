// wait: 6000
// Wi-Fi and Bluetooth lists in Controls, against the machine's real
// NetworkManager and BlueZ (each part skipped where there is none). Nothing
// is joined or paired: a new secured network asks for its password in the
// island (a short one is refused before anything is sent), and the pairing
// agent shows a code to confirm and answers BlueZ with the user's choice.
(() => {
    const {GLib} = imports.gi;
    const isl = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux').stateObj._island;
    const net = isl.services.network;
    const bt = isl.services.bluetooth;
    const page = isl._views.expanded._page('controls');
    globalThis.__result = 'pendente';
    const check = (cond, msg) => {
        if (!cond)
            throw new Error(msg);
    };
    const pause = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => r() ?? GLib.SOURCE_REMOVE));
    const walk = (a, out = []) => {
        out.push(a);
        for (const c of a.get_children())
            walk(c, out);
        return out;
    };
    const texts = a => walk(a).filter(x => x.constructor.name === 'St_Label').map(x => x.text);
    const run = async () => {
        isl.expand('controls', {modal: false});
        await pause(1500);

        // ---- Wi-Fi: a new WPA network asks for its password in the island
        const ap = net?.ready && net.wifiEnabled ? net.accessPoints.find(a => !a.known && !a.active && a.security === 'psk') : null;
        if (ap) {
            page._openSub('wifi');
            await pause(300);
            check(await net.connectTo(ap) === 'password', 'rede WPA nova não pediu senha');
            await page._joinWifi(ap);
            check(page._wifiAsk?.ssid === ap.ssid, 'campo de senha não abriu');
            const entry = walk(page._list).find(x => x.has_style_class_name?.('dil-password-entry'));
            check(entry, 'sem campo de senha');
            check(entry.clutter_text.password_char === 0x2022, 'senha aparece em texto puro');
            entry.text = 'curta';
            await page._submitWifiPassword();
            check(page._wifiAsk && /8 a 63/.test(page._wifiAsk.error ?? ''), 'senha curta não foi recusada');
            check(!net.connecting, 'tentou conectar com senha inválida');
            page._cancelWifiAsk();
            check(!page._wifiAsk, 'cancelar não fechou o campo');
            page._closeSub();
        }

        // ---- Bluetooth: discovery follows the list; the agent asks and answers
        if (bt?.available && bt.powered) {
            page._openSub('bt');
            await pause(800);
            check(bt.discovering, 'abrir a lista não começou a procurar');
            check(texts(page._list).some(t => /^Disponíveis/.test(t)), 'sem a seção Disponíveis');
            page._closeSub();
            await pause(500);
            check(!bt.discovering, 'fechar a lista não parou a busca');

            await bt._agent.acquire();
            check(bt._agent._dbus, 'agente não foi exportado');
            // BlueZ alone may call an agent on the system bus: hand it the call directly
            let answer = null;
            const invocation = {
                return_value: () => {
                    answer = 'ok';
                },
                return_dbus_error: name => {
                    answer = name;
                },
            };
            bt._agent.RequestConfirmationAsync(['/org/bluez/hci0/dev_00_00_00_00_00_00', 42], invocation);
            await pause(400);
            const t = isl._toast ?? isl._toastQueue.find(q => q.id === 'bt-pairing');
            check(t?.id === 'bt-pairing', 'código de pareamento não apareceu na ilha');
            check(/000042/.test(t.subtitle), `código errado: ${t.subtitle}`);
            t.actions.find(a => a.style === 'primary').onClick();
            check(answer === 'ok', `confirmar não respondeu ao BlueZ: ${answer}`);
            bt._agent.RequestConfirmationAsync(['/org/bluez/hci0/dev_00_00_00_00_00_00', 7], invocation);
            bt._agent.Cancel();
            check(answer === 'org.bluez.Error.Rejected', 'cancelar não recusou');
            await bt._agent.release();
            check(!bt._agent._dbus, 'agente continuou registrado');
        }
    };
    const finish = r => {
        isl.collapse();
        globalThis.__result = r;
    };
    run().then(() => finish('ok'), e => finish(e.message));
    return 'started';
})()
