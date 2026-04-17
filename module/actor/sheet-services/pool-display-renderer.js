/**
 * PoolDisplayRenderer — Shared dice pool display logic.
 * Computes pool breakdowns for sheet rendering (ADR-012).
 *
 * STORY-020: Static class — no stored state.
 */
export class PoolDisplayRenderer {
  /**
   * Compute a pool breakdown for display.
   * @param {string} poolName — e.g., "melee-attack"
   * @param {Object} attrs — actor attributes
   * @param {Object} abilities — actor abilities
   * @param {number} penalty — wound penalty
   * @returns {PoolBreakdown}
   */
  static compute(poolName, attrs, abilities, penalty = 0) {
    const formulas = PoolDisplayRenderer.POOL_FORMULAS[poolName];
    if (!formulas) return { pool: 0, components: [], penalty, label: poolName };

    const components = formulas.map(({ attr, label }) => ({
      label,
      value: attrs[attr] ?? abilities[attr] ?? 0,
    }));

    const basePool = components.reduce((sum, c) => sum + c.value, 0);
    const finalPool = Math.max(0, basePool + penalty);

    return {
      pool: finalPool,
      basePool,
      components,
      penalty,
      label: formulas.map(f => f.label).join(" + "),
    };
  }

  /** Standard pool formulas used across sheets. */
  static POOL_FORMULAS = {
    "melee-attack": [
      { attr: "dexterity", label: "Dex" },
      { attr: "melee", label: "Melee" },
    ],
    "brawl-attack": [
      { attr: "dexterity", label: "Dex" },
      { attr: "brawl", label: "Brawl" },
    ],
    "ranged-attack": [
      { attr: "dexterity", label: "Dex" },
      { attr: "firearms", label: "Firearms" },
    ],
    "dodge": [
      { attr: "dexterity", label: "Dex" },
      { attr: "athletics", label: "Athletics" },
    ],
    "soak-stamina": [
      { attr: "stamina", label: "Stamina" },
    ],
    "initiative": [
      { attr: "dexterity", label: "Dex" },
      { attr: "wits", label: "Wits" },
    ],
  };
}
