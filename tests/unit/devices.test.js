import {assertEq} from './assert.js';
import {micSource} from '../../extension/lib/devices.js';

const src = name => ({get_name: () => name});
export const tests = {
    'microfone de verdade é usado': () => {
        const mic = src('alsa_input.pci-0000_00_1f.3.analog-stereo');
        assertEq(micSource(mic), mic);
    },
    'sem microfone o padrão cai no monitor do som: não conta como microfone': () =>
        assertEq(micSource(src('alsa_output.pci-0000_00_1f.3.analog-stereo.monitor')), null),
    'sem fonte nenhuma': () => assertEq(micSource(null), null),
};
