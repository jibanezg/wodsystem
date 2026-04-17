/**
 * HealthTrackRenderer — Shared health track rendering logic.
 * Extracted from actor sheets (ADR-012).
 *
 * STORY-020: Static class — computes health display data from actor system.
 */
export class HealthTrackRenderer {
  /**
   * Build health track render data from actor health state.
   * @param {Object} actor — actor or snapshot with system.miscellaneous.health
   * @returns {HealthTrackData}
   */
  static buildRenderData(actor) {
    const health = actor.system?.miscellaneous?.health;
    if (!health?.levels) {
      return { levels: [], derived: HealthTrackRenderer.#emptyDerived(), hasHealth: false };
    }

    const levels = health.levels.map(l => ({
      index: l.index,
      name: l.name,
      penalty: l.penalty,
      marked: l.marked ?? false,
      damageType: l.damageType ?? null,
      cssClass: HealthTrackRenderer.#getDamageCssClass(l.damageType, l.marked),
    }));

    const derived = health.derived ?? HealthTrackRenderer.#emptyDerived();

    return {
      levels,
      derived: {
        currentPenalty: derived.currentPenalty ?? 0,
        totalDamage: derived.totalDamage ?? 0,
        bashingDamage: derived.bashingDamage ?? 0,
        lethalDamage: derived.lethalDamage ?? 0,
        aggravatedDamage: derived.aggravatedDamage ?? 0,
        isIncapacitated: derived.isIncapacitated ?? false,
      },
      hasHealth: true,
    };
  }

  /**
   * Get the CSS class for a health level based on damage type.
   * @param {string|null} damageType
   * @param {boolean} marked
   * @returns {string}
   */
  static #getDamageCssClass(damageType, marked) {
    if (!marked) return "health-empty";
    switch (damageType) {
      case "B": return "health-bashing";
      case "L": return "health-lethal";
      case "A": return "health-aggravated";
      default: return "health-marked";
    }
  }

  static #emptyDerived() {
    return {
      currentPenalty: 0, totalDamage: 0,
      bashingDamage: 0, lethalDamage: 0, aggravatedDamage: 0,
      isIncapacitated: false,
    };
  }
}
