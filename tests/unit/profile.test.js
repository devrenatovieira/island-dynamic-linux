import {assert, assertEq} from './assert.js';
import GLib from 'gi://GLib';
import {CUSTOM_ID, NAME_MAX, normalizeDisplayName, parseManifest, resolveCharacter} from '../../extension/lib/profile.js';

const GRUMETE = {id: 'grumete', name: 'Grumete', file: 'grumete.png', author: 'Renato Vieira', license: 'GPL-3.0-or-later', source: '(original)'};
const ROBOT = {id: 'robot', name: 'Robô', file: 'robot.svg', author: 'OpenMoji', license: 'CC-BY-SA-4.0', source: 'https://openmoji.org'};
const yes = () => true;
const no = () => false;

export const tests = {
    'nome: tira espaços das pontas': () => assertEq(normalizeDisplayName('  Ana  '), 'Ana'),
    'nome: quebra de linha vira espaço': () => assertEq(normalizeDisplayName('a\nb'), 'a b'),
    'nome: limite de 24': () => {
        assertEq(NAME_MAX, 24);
        assertEq(normalizeDisplayName('x'.repeat(30)), 'x'.repeat(24));
    },
    'nome: emoji não é cortado no meio': () => {
        const r = normalizeDisplayName('🦊'.repeat(30));
        assertEq([...r].length, 24);
        assert(!/[\uD800-\uDBFF]$/.test(r), 'surrogate solto no fim');
    },
    'nome: vazio continua vazio': () => assertEq(normalizeDisplayName(''), ''),

    'manifesto: JSON quebrado volta só o Grumete': () => assertEq(parseManifest('{oops'), [GRUMETE]),
    'manifesto: licença não permitida é descartada': () =>
        assertEq(parseManifest(JSON.stringify([GRUMETE, {...ROBOT, license: 'proprietary'}])), [GRUMETE]),
    'manifesto: sem id/nome é descartado': () =>
        assertEq(parseManifest(JSON.stringify([GRUMETE, {...ROBOT, id: ''}])), [GRUMETE]),
    'manifesto: id repetido mantém o primeiro': () =>
        assertEq(parseManifest(JSON.stringify([GRUMETE, ROBOT, {...ROBOT, name: 'Outro'}])), [GRUMETE, ROBOT]),
    'manifesto: Grumete sempre presente e primeiro': () =>
        assertEq(parseManifest(JSON.stringify([ROBOT]))[0].id, 'grumete'),

    'resolver: personagem do pacote': () =>
        assertEq(resolveCharacter('robot', '', [GRUMETE, ROBOT], '/d', yes), {type: 'image', path: '/d/robot.svg'}),
    'resolver: arquivo do pacote sumiu → Grumete': () =>
        assertEq(resolveCharacter('robot', '', [GRUMETE, ROBOT], '/d', no), {type: 'grumete'}),
    'resolver: imagem própria': () =>
        assertEq(resolveCharacter(CUSTOM_ID, '/x.png', [GRUMETE], '/d', yes), {type: 'image', path: '/x.png'}),
    'resolver: imagem própria apagada → Grumete': () =>
        assertEq(resolveCharacter(CUSTOM_ID, '/apagado.png', [GRUMETE], '/d', no), {type: 'grumete'}),
    'resolver: imagem própria sem caminho → Grumete': () =>
        assertEq(resolveCharacter(CUSTOM_ID, '', [GRUMETE], '/d', yes), {type: 'grumete'}),
    'resolver: id desconhecido → Grumete': () =>
        assertEq(resolveCharacter('nada', '', [GRUMETE, ROBOT], '/d', yes), {type: 'grumete'}),
    'resolver: grumete': () =>
        assertEq(resolveCharacter('grumete', '', [GRUMETE], '/d', yes), {type: 'grumete'}),

    'manifesto real: nada descartado, todo arquivo existe': () => {
        const dir = GLib.build_filenamev([GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]), '..', '..', 'extension', 'characters']);
        const [, bytes] = GLib.file_get_contents(`${dir}/characters.json`);
        const text = new TextDecoder().decode(bytes);
        const raw = JSON.parse(text);
        const parsed = parseManifest(text);
        assertEq(parsed.length, raw.length, 'entradas descartadas');
        assert(parsed.length >= 7, `poucos personagens: ${parsed.length}`);
        for (const c of parsed)
            assert(GLib.file_test(`${dir}/${c.file}`, GLib.FileTest.EXISTS), `falta ${c.file}`);
    },
};
