/**
 * ActionValidator — Returns valid action IDs for a combatant based on snapshot state.
 * Drives the combat tracker action palette.
 *
 * ADR-019: Capability-based gates (canCastEffects, canAttackSpirits, canCountermagick)
 * ADR-021: Condition flags read from snapshot.effects (WodActiveEffect flags)
 * Pure domain — no UI or sheet imports.
 */
export class ActionValidator {

  /**
   * Get the list of valid action IDs for a combatant.
   * @param {Object} snapshot - CombatSnapshot
   * @param {WodCombatActionRegistry} registry
   * @returns {string[]} Valid action IDs
   */
  static getValidActions(snapshot, registry) {
    const hasFlag = (flag) => snapshot.effects?.some(e => e.flags?.wodsystem?.[flag]) ?? false;
    const blocksActions = hasFlag("blocksActions");
    const blocksDefense = hasFlag("blocksDefense");
    const isImmobilized = hasFlag("isImmobilized");
    const isGrappled = hasFlag("isGrappled");

    // Stunned / Unconscious: no actions at all
    if (blocksActions) return [];

    const conditions = { blocksDefense, isImmobilized, isGrappled };
    const allActions = registry.getAll();

    return allActions
      .map(a => a.id)
      .filter(id => ActionValidator.#isEligible(id, snapshot, conditions));
  }

  /**
   * Check if a specific action is an abort reaction.
   * @param {string} actionId
   * @param {WodCombatActionRegistry} registry
   * @returns {boolean}
   */
  static isAbortReactionValid(actionId, registry) {
    try {
      return registry.get(actionId)?.isAbortReaction ?? false;
    } catch {
      return false;
    }
  }

  static #isEligible(actionId, snapshot, { blocksDefense, isImmobilized, isGrappled }) {
    switch (actionId) {
      // Attacks
      case "attack-melee":
        return !isGrappled && ActionValidator.#hasMeleeWeapon(snapshot);
      case "attack-cqc":
        return true; // always valid — unarmed is always possible; valid even in grapple
      case "attack-ranged":
        return !isGrappled && ActionValidator.#hasRangedWeapon(snapshot);
      // Magic (ADR-019 — capability-based)
      case "cast-effect":
        return !isGrappled && (snapshot.capabilities?.canCastEffects ?? false);
      // Defense (STORY-077: unified — maneuver eligibility checked at pick time)
      case "defense":
        return !blocksDefense;

      // Movement
      case "move":
        return !isImmobilized && !isGrappled;
      case "pass":
        return true; // always valid

      default:
        return true;
    }
  }

  static #hasMeleeWeapon(snapshot) {
    return snapshot.items?.some(i =>
      i.type === "weapon" && i.system?.equipped &&
      (i.system?.weapon_category?.startsWith("melee-") ?? false)
    ) ?? false;
  }

  static #hasRangedWeapon(snapshot) {
    return snapshot.items?.some(i =>
      i.type === "weapon" && i.system?.equipped &&
      (i.system?.weapon_category?.startsWith("ranged-") ?? false) &&
      (i.system?.clip ?? 0) > 0
    ) ?? false;
  }
}
