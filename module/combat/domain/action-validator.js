/**
 * ActionValidator — Returns valid action IDs for a combatant based on snapshot state.
 * Drives the combat tracker action palette.
 *
 * ADR-019: Capability-based gates (canCastEffects, canAttackSpirits, canCountermagick)
 * ADR-021: Condition flags read from snapshot.effects (WodActiveEffect flags)
 * Pure domain — no UI or sheet imports.
 */
import { loadedRounds, reload } from "./ranged-weapon.js";
import { weaponOptions } from "./weapon-profiles.js";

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
      case "reload":
        return !isGrappled && ActionValidator.#canReload(snapshot);

      default:
        return true;
    }
  }

  // Weapons and weapon profiles (a bayonet profile on a rifle counts as a melee weapon)
  static #weapons(snapshot, kind) {
    return weaponOptions((snapshot.items ?? []).filter(i => i.type === "weapon"), kind);
  }

  static #hasMeleeWeapon(snapshot) {
    return ActionValidator.#weapons(snapshot, "melee").length > 0;
  }

  /** Some equipped ranged weapon / profile uses a clip, isn't full, and has a spare clip. */
  static #canReload(snapshot) {
    return ActionValidator.#weapons(snapshot, "ranged").some(o => !("error" in reload(o.system)));
  }

  /** Some equipped ranged weapon / profile can fire (a profile has its own clip). */
  static #hasRangedWeapon(snapshot) {
    return ActionValidator.#weapons(snapshot, "ranged").some(o => WodActionValidatorClip.hasAmmo(o.system));
  }
}

/**
 * Clip is free text on sheet weapons ("17+1", "6", "-"). A non-numeric clip ("-") means
 * the weapon doesn't use a magazine (bows, thrown weapons) and must not block the attack;
 * a numeric clip of 0 means empty.
 */
const WodActionValidatorClip = {
  /** @param {Object} system — weapon system data (AMMO loaded, CLP capacity) */
  hasAmmo(system) {
    const loaded = loadedRounds(system);
    return loaded == null || loaded > 0;
  },
};
