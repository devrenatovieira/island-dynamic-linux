import {assertEq} from './assert.js';
import {diskAlertLevel, diskLabel, formatSize, parseMounts} from '../../extension/lib/storage.js';

const MOUNTS = [
    '/dev/nvme0n1p2 / ext4 rw,relatime 0 0',
    'proc /proc proc rw 0 0',
    'tmpfs /run tmpfs rw 0 0',
    '/dev/nvme0n1p1 /boot/efi vfat rw 0 0',
    '/dev/nvme0n1p2 /var/snap/x ext4 rw 0 0',
    '/dev/loop3 /snap/firefox/123 squashfs ro 0 0',
    '/dev/sda1 /media/ana/Meu\\040HD ntfs3 rw 0 0',
    '/dev/nvme0n1p3 /home btrfs rw 0 0',
    '/dev/nvme0n1p3 /home/.snapshots btrfs rw 0 0',
].join('\n');

export const tests = {
    'discos: só sistemas de arquivos reais, sem repetir dispositivo': () =>
        assertEq(parseMounts(MOUNTS).map(m => m.mount), ['/', '/boot/efi', '/media/ana/Meu HD', '/home']),
    'discos: texto vazio': () => assertEq(parseMounts(''), []),
    'rótulos': () => {
        assertEq(diskLabel('/'), 'Sistema');
        assertEq(diskLabel('/home'), 'Pessoal');
        assertEq(diskLabel('/boot/efi'), 'Inicialização (EFI)');
        assertEq(diskLabel('/media/ana/Meu HD'), 'Meu HD');
        assertEq(diskLabel('/mnt/dados'), 'dados');
    },
    'tamanhos': () => {
        assertEq(formatSize(512 * 1024 ** 2), '512 MB');
        assertEq(formatSize(120.4 * 1024 ** 3), '120 GB');
        assertEq(formatSize(5.5 * 1024 ** 3), '5,5 GB');
        assertEq(formatSize(1.84 * 1024 ** 4), '1,8 TB');
    },
    'alerta de disco: partição pequena e vazia (EFI de 1 GB) não avisa': () => {
        const GiB = 1024 ** 3;
        assertEq(diskAlertLevel(1.04 * GiB, 1.03 * GiB), 0);
        assertEq(diskAlertLevel(0.5 * GiB, 0.45 * GiB), 0);
    },
    'alerta de disco: partição pequena de fato cheia avisa': () => {
        const GiB = 1024 ** 3;
        assertEq(diskAlertLevel(1 * GiB, 0.05 * GiB), 2);
        assertEq(diskAlertLevel(1 * GiB, 0.02 * GiB), 2);
    },
    'alerta de disco: discos grandes mantêm os limites': () => {
        const GiB = 1024 ** 3;
        assertEq(diskAlertLevel(476 * GiB, 325 * GiB), 0);
        assertEq(diskAlertLevel(100 * GiB, 8 * GiB), 1);
        assertEq(diskAlertLevel(476 * GiB, 12 * GiB), 2);
        assertEq(diskAlertLevel(476 * GiB, 1.5 * GiB), 2);
        assertEq(diskAlertLevel(4096 * GiB, 100 * GiB), 2);
        assertEq(diskAlertLevel(0, 0), 0);
    },
};
