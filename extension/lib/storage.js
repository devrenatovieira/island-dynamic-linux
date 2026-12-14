// SPDX-License-Identifier: GPL-3.0-or-later
// The device's storage: which mounts are real disks, what to call them and
// how to print their sizes. Pure, so plain gjs can test it.

import {_} from './i18n.js';

const REAL_FS = new Set(['ext4', 'ext3', 'btrfs', 'xfs', 'f2fs', 'vfat', 'exfat', 'ntfs3', 'ntfs', 'zfs']);

/**
 * Real filesystems from /proc/mounts, one per device (the first mount wins),
 * without snap and container internals.
 * @param {string} text contents of /proc/mounts
 * @returns {Array<{dev: string, mount: string, fs: string}>}
 */
export function parseMounts(text) {
    const seen = new Set();
    const out = [];
    for (const line of (text ?? '').split('\n')) {
        const [dev, path, fs] = line.split(' ');
        if (!path || !REAL_FS.has(fs) || seen.has(dev) || path.startsWith('/snap') || path.startsWith('/var/lib'))
            continue;
        seen.add(dev);
        out.push({dev, mount: path.replace(/\\040/g, ' '), fs});
    }
    return out;
}

const GiB = 1024 ** 3;

/**
 * How worried to be about a disk: 0 fine, 1 low, 2 almost full. The absolute
 * 2 GiB floor only counts once the disk is also under 10% free, so a small
 * partition (a 1 GB EFI) is not "almost full" just for being small.
 * @param {number} size bytes
 * @param {number} free bytes
 * @returns {0|1|2}
 */
export function diskAlertLevel(size, free) {
    if (size <= 0)
        return 0;
    const pct = free / size;
    if (pct < 0.03 || (pct < 0.1 && free < 2 * GiB))
        return 2;
    return pct < 0.1 && free < 15 * GiB ? 1 : 0;
}

/** A friendly name for a mount point. */
export function diskLabel(mount) {
    if (mount === '/')
        return _('Sistema');
    if (mount === '/home')
        return _('Pessoal');
    if (mount === '/boot/efi' || mount === '/boot')
        return mount === '/boot' ? _('Inicialização') : _('Inicialização (EFI)');
    return mount.split('/').filter(Boolean).pop() ?? mount;
}

/** 512 MB, 5,5 GB, 120 GB, 1,8 TB (binary units, Brazilian decimal comma). */
export function formatSize(bytes) {
    const units = [['TB', 1024 ** 4], ['GB', 1024 ** 3], ['MB', 1024 ** 2]];
    for (const [unit, size] of units) {
        const v = bytes / size;
        if (v >= 1 || unit === 'MB') {
            const text = v < 10 && unit !== 'MB' ? v.toFixed(1).replace('.', ',') : String(Math.round(v));
            return `${text.replace(/,0$/, '')} ${unit}`;
        }
    }
    return '0 MB';
}
