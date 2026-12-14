// SPDX-License-Identifier: GPL-3.0-or-later
// Reduced motion: when the system turns animations off (Acessibilidade →
// Reduzir animação), the island's springs jump straight to their target.
// Pure, so plain gjs can test it.

/**
 * @param {{immediate?: boolean, followSystem?: boolean, systemAnimations?: boolean}} o
 * @returns {boolean} whether a change should animate
 */
export function shouldAnimate({immediate = false, followSystem = true, systemAnimations = true} = {}) {
    if (immediate)
        return false;
    return followSystem ? systemAnimations : true;
}
