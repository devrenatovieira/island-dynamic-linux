import {assert, assertEq} from './assert.js';
import {batteryMode, cleanLimits, isProtecting, needsApply, parseChargeTypes, readControl} from '../../extension/lib/battery.js';

const dell = (start, end, types) => readControl({start: `${start}\n`, end: `${end}\n`, types});

export const tests = {
    'bateria: lê os modos de carga com o ativo entre colchetes': () => {
        assertEq(parseChargeTypes('Trickle [Fast] Standard Adaptive Custom'), {options: ['Trickle', 'Fast', 'Standard', 'Adaptive', 'Custom'], active: 'Fast'});
        assertEq(parseChargeTypes(''), {options: [], active: null});
    },
    'bateria: sem arquivo de limite não há suporte': () => {
        assert(!readControl({start: '', end: '', types: ''}).supported);
        assert(dell(50, 90, '[Fast] Custom').supported);
    },
    'bateria: Dell em Fast precisa ir para Custom': () => {
        const want = {start: 95, end: 100};
        assert(needsApply(dell(50, 90, 'Trickle [Fast] Custom'), want), 'modo Fast');
        assert(needsApply(dell(50, 90, 'Trickle Fast [Custom]'), want), 'limites diferentes');
        assert(!needsApply(dell(95, 100, 'Trickle Fast [Custom]'), want), 'já aplicado');
        assert(isProtecting(dell(95, 100, 'Trickle Fast [Custom]'), want), 'protegendo');
        assert(!isProtecting(dell(95, 100, 'Trickle [Fast] Custom'), want), 'Fast ignora os limites');
    },
    'bateria: ThinkPad sem modos só compara os limites': () => {
        const tp = readControl({start: '75', end: '80', types: ''});
        assert(!needsApply(tp, {start: 75, end: 80}));
        assert(needsApply(tp, {start: 95, end: 100}));
        assert(isProtecting(tp, {start: 75, end: 80}));
        assert(!isProtecting(readControl({start: '0', end: '100', types: ''}), {start: 0, end: 100}), '0–100 é o normal');
    },
    'bateria: na tomada sem carregar é repouso': () => {
        assertEq(batteryMode({protect: true, upowerState: 4}), 'rest');
        assertEq(batteryMode({protect: true, upowerState: 5}), 'rest');
        assertEq(batteryMode({protect: true, upowerState: 1}), 'charging');
        assertEq(batteryMode({protect: true, upowerState: 2}), 'battery');
        assertEq(batteryMode({protect: false, upowerState: 4}), 'off');
    },
    'bateria: limites sempre com início abaixo do fim': () => {
        assertEq(cleanLimits(95, 100), {start: 95, end: 100});
        assertEq(cleanLimits(100, 100), {start: 99, end: 100});
        assertEq(cleanLimits(-3, 140), {start: 1, end: 100});
    },
};
