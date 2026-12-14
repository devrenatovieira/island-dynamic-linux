// SPDX-License-Identifier: GPL-3.0-or-later
// Several AI requests waiting at once: each toast says where it is in the
// line. Pure, so plain gjs can test it.

import {_, fmt} from './i18n.js';

/** "1 de 3" for the first of three pending requests; '' when only one waits. */
export function queueLabel(index, total) {
    return total > 1 && index >= 0 && index < total ? fmt(_('{n} de {total}'), {n: index + 1, total}) : '';
}
