import { WOD_HOOKS, WodHooks } from "../../hooks/wod-hooks.js";

/**
 * CombatTraumaHandler — Psychological Aftermath of Violence (R44).
 * Listens for COMBAT_TRAUMA hook and surfaces GM notification + optional Willpower roll.
 * Only active when WodSettings.psychologicalAftermath === true.
 *
 * This is a narrative/GM-support tool — does NOT force Willpower rolls.
 */
export class CombatTraumaHandler {
  /** Flaws that affect trauma response. */
  static RELEVANT_FLAWS = ["icy", "berserker", "ptsd"];

  /**
   * Evaluate whether trauma notification should fire, and build the notification payload.
   * Does NOT create ChatMessages (that's UI-layer).
   * @param {Object} damageResult — from DamageApplicator.apply()
   * @param {Object} attacker — actor or snapshot who dealt damage
   * @param {Object} [options={}] — { psychologicalAftermathEnabled }
   * @returns {TraumaResult|null} — null if no trauma triggered
   */
  static evaluate(damageResult, attacker, options = {}) {
    if (!options.psychologicalAftermathEnabled) return null;
    if (!damageResult) return null;

    const { wasIncapacitated, isDead } = damageResult;
    if (!wasIncapacitated && !isDead) return null;

    const outcome = isDead ? "killed" : "incapacitated";
    const attackerName = attacker?.name ?? "Unknown";
    const targetId = damageResult.actorId;

    // Detect relevant flaws on attacker
    const flaws = CombatTraumaHandler.#detectFlaws(attacker);

    // Check if attacker is a mage (for Resonance note)
    const isMage = attacker?.type === "Mage" || attacker?.type === "Technocrat";

    // Build Willpower pool for optional roll
    const willpowerPool = attacker?.system?.attributes?.willpower ?? 0;

    return {
      triggered: true,
      outcome,
      attackerName,
      attackerId: attacker?.id,
      targetId,
      flaws,
      isMage,
      willpowerPool,
      resonanceNote: isMage,
    };
  }

  /**
   * Resolve an optional Willpower roll for the attacker.
   * Called when GM clicks [Roll Willpower].
   * @param {number} willpowerPool — attacker's Willpower
   * @param {number} [difficulty=6] — GM-set difficulty
   * @returns {Promise<{roll: Object, successes: number, botch: boolean}>}
   */
  static async rollWillpower(willpowerPool, difficulty = 6) {
    const roll = await WodDicePool.roll({ pool: willpowerPool, difficulty });
    return {
      roll,
      successes: roll.successes ?? 0,
      botch: roll.botch ?? false,
    };
  }

  /**
   * Detect relevant flaws on the attacker.
   * @param {Object} attacker
   * @returns {string[]} — list of flaw names found
   */
  static #detectFlaws(attacker) {
    const flaws = attacker?.system?.flaws ?? [];
    const found = [];
    for (const flaw of flaws) {
      const name = (typeof flaw === "string" ? flaw : flaw?.name ?? "").toLowerCase();
      if (CombatTraumaHandler.RELEVANT_FLAWS.includes(name)) {
        found.push(name);
      }
    }
    return found;
  }
}
