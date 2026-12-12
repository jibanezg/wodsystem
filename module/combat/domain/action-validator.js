/**
 * ActionValidator — Returns valid action IDs for a combatant based on snapshot state.
 * Drives the combat tracker action palette.
 *
 * ADR-019: Capability-based gates (canCastEffects, canAttackSpirits, canCountermagick)
 * ADR-021: Condition flags read from snapshot.effects (WodActiveEffect flags)
 * Pure domain — no UI or sheet imports.
 */
import { loadedRounds, quickShot, refillClip } from "./ranged-weapon.js";
import { canReloadNow } from "../../items/ammunition.js";
import { weaponOptions } from "./weapon-profiles.js";

export class ActionValidator {

  /**
   * Get the list of valid action IDs for a combatant.
   * @param {Object} snapshot - CombatSnapshot
   * @param {WodCombatActionRegistry} registry
   * @param {Object} [opts]
   * @param {Set<string>} [opts.reloadedKeys] — weapon keys a reload declared this turn loads: they
   *   count as loaded (the shot after the reload), every other rule still applies
   * @returns {string[]} Valid action IDs
   */
  static getValidActions(snapshot, registry, { reloadedKeys = null } = {}) {
    const hasFlag = (flag) => snapshot.effects?.some(e => e.flags?.wodsystem?.[flag]) ?? false;
    const blocksActions = hasFlag("blocksActions");
    const blocksDefense = hasFlag("blocksDefense");
    const isImmobilized = hasFlag("isImmobilized");
    const isGrappled = hasFlag("isGrappled");

    // Stunned / Unconscious: no actions at all
    if (blocksActions) return [];

    const conditions = { blocksDefense, isImmobilized, isGrappled, reloadedKeys };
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

  static #isEligible(actionId, snapshot, { blocksDefense, isImmobilized, isGrappled, reloadedKeys }) {
    switch (actionId) {
      // Attacks
      case "attack-melee":
        return !isGrappled && ActionValidator.#hasMeleeWeapon(snapshot);
      case "attack-cqc":
        return true; // always valid — unarmed is always possible; valid even in grapple
      case "attack-ranged":
        return !isGrappled && ActionValidator.#hasRangedWeapon(snapshot, reloadedKeys);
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
      case "refill-clip":
        return !isGrappled && ActionValidator.#weapons(snapshot, "ranged").some(o => !("error" in refillClip(o.system)));

      default:
        return true;
    }
  }

  // Weapons and weapon profiles (a bayonet profile on a rifle counts as a melee weapon)
  static #weapons(snapshot, kind) {
    return weaponOptions(snapshot.items ?? [], kind); // any item's attack modes (STORY-13.6)
  }

  static #hasMeleeWeapon(snapshot) {
    return ActionValidator.#weapons(snapshot, "melee").length > 0;
  }

  /** Some equipped ranged weapon / profile uses a clip, isn't full, and has a spare clip. */
  static #canReload(snapshot) {
    // STORY-13.8: a full gun can still switch to a special round the character carries
    return ActionValidator.#weapons(snapshot, "ranged").some(o => canReloadNow(o.system, snapshot.items ?? []));
  }

  /** Some equipped ranged weapon / profile can fire (a profile has its own clip). */
  static #hasRangedWeapon(snapshot, reloadedKeys = null) {
    return ActionValidator.#weapons(snapshot, "ranged").some(o => ActionValidator.canFire(o, snapshot, reloadedKeys));
  }

  /**
   * Can this weapon option (from weaponOptions) shoot now: rounds loaded, an Archery 3+ quick
   * shot, or a reload of it declared earlier this turn.
   */
  static canFire(option, snapshot, reloadedKeys = null) {
    if (!option) return false;
    if (reloadedKeys?.has?.(option.key)) return true;
    const archery = snapshot?.system?.abilities?.archery ?? 0;
    const quick = quickShot(option.system, archery);
    return WodActionValidatorClip.hasAmmo(option.system) || (!!quick && !quick.error);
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
