/**
 * WodCombatant — Extends Foundry's Combatant with WoD-specific schema.
 * No combat logic lives here — this is data shape + initiative formula.
 *
 * Schema additions:
 *  - system.initiativeFormula: string — actor-specific initiative formula override
 *  - system.actionState: string — current declared action state ("idle"|"acting"|"reacting")
 *  - system.timerRemaining: number — seconds remaining on turn timer (0 = not active)
 *  - system.isMook: boolean (default: false) — mook rules designation (STORY-047)
 */
export class WodCombatant extends Combatant {

  /** @override */
  _initialize(options) {
    super._initialize?.(options);
    this.system = foundry.utils.mergeObject({
      initiativeFormula: "",
      actionState: "idle",
      timerRemaining: 0,
      isMook: false,
    }, this.system || {});
  }

  /**
   * Override initiative formula to use the actor's full calculation.
   * M20: 1d10 + Dexterity + Wits (or Willpower for Spirits)
   * Foundry's system.json only has "1d10" — this adds the attribute bonuses.
   * @override
   */
  _getInitiativeFormula() {
    const actor = this.actor;
    if (!actor) return "1d10";

    // Use actor's getInitiativeRoll if available (returns "1d10 + N")
    if (typeof actor.getInitiativeRoll === "function") {
      return actor.getInitiativeRoll();
    }

    // Fallback: use actor's getInitiative for the bonus
    if (typeof actor.getInitiative === "function") {
      const bonus = actor.getInitiative();
      return `1d10 + ${bonus}`;
    }

    return "1d10";
  }

  static get SYSTEM_DEFAULTS() {
    return {
      initiativeFormula: "",
      actionState: "idle",
      timerRemaining: 0,
      isMook: false,
    };
  }
}
