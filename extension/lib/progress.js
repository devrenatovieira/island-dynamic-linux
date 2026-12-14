// SPDX-License-Identifier: GPL-3.0-or-later
// App progress (Unity LauncherEntry) and finished downloads; pure helpers.

const TEMP_SUFFIXES = ['.part', '.crdownload', '.download', '.partial', '.opdownload'];

/** "application://firefox.desktop" → "firefox.desktop" (null if not an app uri). */
export function appIdFromUri(uri) {
    const m = /^application:\/\/(.+\.desktop)$/.exec(uri ?? '');
    return m ? m[1] : null;
}

/**
 * Merge a LauncherEntry update into the app's previous state.
 * props: plain object of the a{sv} (already unpacked). Returns the new state.
 */
export function mergeEntry(prev, props) {
    const next = {progress: 0, visible: false, count: 0, countVisible: false, ...prev};
    if (typeof props.progress === 'number' && Number.isFinite(props.progress))
        next.progress = Math.min(1, Math.max(0, props.progress));
    if (typeof props['progress-visible'] === 'boolean')
        next.visible = props['progress-visible'];
    if (typeof props.count === 'number' || typeof props.count === 'bigint')
        next.count = Number(props.count);
    if (typeof props['count-visible'] === 'boolean')
        next.countVisible = props['count-visible'];
    return next;
}

export function isTempDownload(name) {
    const lower = (name ?? '').toLowerCase();
    return TEMP_SUFFIXES.some(s => lower.endsWith(s) && lower.length > s.length);
}

/**
 * A rename from a browser's temporary name to a final one means a download
 * ended: the final name, or null.
 */
export function finishedDownload(oldName, newName) {
    if (!oldName || !newName || newName.startsWith('.'))
        return null;
    return isTempDownload(oldName) && !isTempDownload(newName) ? newName : null;
}

export function percent(progress) {
    return `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%`;
}
