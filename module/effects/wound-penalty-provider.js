import { IEffectProvider } from "./i-effect-provider.js";
import { woundsIgnoredThisRound } from "../combat/domain/willpower-wounds.js";

/**
 * WoundPenaltyProvider — Reads wound penalty from actor health track
 * and returns it as a dice pool modifier.
 *
 * Health levels and penalties (M20 A7):
 *   Bruised: 0 | Hurt: -1 | Injured: -1 | Wounded: -2 | Mauled: -2 | Crippled: -5
 *   Incapacitated: N/A (cannot act)
 *
 * Reads from: actor.system.miscellaneous.health.derived.currentPenalty
 */
export class WoundPenaltyProvider extends IEffectProvider {
  getModifiers(snapshot, rollContext) {
    // Willpower spent to ignore wound penalties this round (M20)
    if (snapshot?.woundsIgnored === true || woundsIgnoredThisRound(snapshot)) return [];
    const penalty = WoundPenaltyProvider.#calculatePenalty(snapshot);
    if (penalty === 0) return [];
    return [{
      source: "WoundPenalty",
      label: game.i18n.localize("WODSYSTEM.Effects.WoundPenalty"),
      value: penalty,
      type: "dice",
    }];
  }

  /**
   * Extract current wound penalty from the actor/snapshot health data.
   * @param {Object} snapshot - Actor or CombatSnapshot
   * @returns {number} Penalty as a negative number (e.g., -2), or 0 if healthy/incapacitated
   */
  static #calculatePenalty(snapshot) {
    const health = snapshot.system?.miscellaneous?.health;
    if (!health?.derived) return 0;

    const penalty = health.derived.currentPenalty ?? 0;
    const isIncapacitated = health.derived.isIncapacitated ?? false;

    // Incapacitated actors cannot act — penalty is moot (ActionValidator blocks all actions)
    if (isIncapacitated) return 0;

    // penalty is already negative (e.g., -1, -2, -5) — return as-is for dice modifier
    return penalty < 0 ? penalty : 0;
  }
}
