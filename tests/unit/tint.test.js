import {assertEq} from './assert.js';
import {islandTint} from '../../extension/lib/tint.js';

export const tests = {
    'tom: cor da capa escurecida mantendo a opacidade da ilha': () =>
        assertEq(islandTint('#ff8040', 0.9), 'rgba(89,45,22,0.9)'),
    'tom: cor muito clara também fica escura o bastante pro texto branco': () =>
        assertEq(islandTint('#ffffff', 1), 'rgba(89,89,89,1)'),
    'tom: sem cor fica preto como antes': () => assertEq(islandTint(null, 0.8), 'rgba(0,0,0,0.8)'),
    'tom: cor inválida fica preto': () => assertEq(islandTint('azul', 1), 'rgba(0,0,0,1)'),
};
