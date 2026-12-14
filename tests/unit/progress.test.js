import {assert, assertEq} from './assert.js';
import {appIdFromUri, finishedDownload, isTempDownload, mergeEntry, percent} from '../../extension/lib/progress.js';

export const tests = {
    'uri do app': () => {
        assertEq(appIdFromUri('application://firefox.desktop'), 'firefox.desktop');
        assertEq(appIdFromUri('application://org.gnome.Nautilus.desktop'), 'org.gnome.Nautilus.desktop');
        assertEq(appIdFromUri('file:///x'), null);
        assertEq(appIdFromUri(undefined), null);
    },
    'atualizações parciais somam ao estado anterior': () => {
        let s = mergeEntry(undefined, {'progress': 0.25, 'progress-visible': true});
        assertEq(s.progress, 0.25);
        assert(s.visible);
        s = mergeEntry(s, {progress: 0.5});
        assertEq([s.progress, s.visible], [0.5, true]);
        s = mergeEntry(s, {'progress-visible': false});
        assert(!s.visible);
        assertEq(mergeEntry(s, {progress: 7}).progress, 1);
        assertEq(mergeEntry(s, {progress: 'x'}).progress, 0.5);
    },
    'download terminou quando o temporário vira o final': () => {
        assertEq(finishedDownload('foto.jpg.part', 'foto.jpg'), 'foto.jpg');
        assertEq(finishedDownload('x.zip.crdownload', 'x.zip'), 'x.zip');
        assertEq(finishedDownload('Unconfirmed 1.crdownload', 'x.zip'), 'x.zip');
        assertEq(finishedDownload('a.txt', 'b.txt'), null);
        assertEq(finishedDownload('a.part', 'b.part'), null);
        assertEq(finishedDownload('a.part', '.hidden'), null);
        assert(!isTempDownload('.part'));
        assert(isTempDownload('A.PART'));
    },
    'porcentagem': () => {
        assertEq(percent(0.426), '43%');
        assertEq(percent(2), '100%');
    },
};
