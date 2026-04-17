import { WOD_HOOKS, WodHooks } from "../../hooks/wod-hooks.js";

/**
 * AdvancedCountermagickResolver — Protective, Reflect, Anti-Magick, Unweave (R14-R16).
 * Only active when WodSettings.advancedCountermagickEnabled === true.
 *
 * ADR-019: reads snapshot.capabilities for eligibility.
 * Modes: basic (R08), protect (R14), reflect (R14), antiMagick (R15), unweave (R16).
 */
export class AdvancedCountermagickResolver {
  /**
   * Resolve basic countermagick — Arete vs diff 7.
   * Successes subtract from incoming attacker successes.
   * @param {Object} snapshot — defender snapshot
   * @returns {Promise<CountermagickResult>}
   */
  static async resolveBasic(snapshot) {
    const pool = snapshot.capabilities?.aretePool ?? snapshot.system?.arete ?? 0;
    const roll = await WodDicePool.roll({ pool, difficulty: 7 });
    return {
      mode: "basic",
      roll,
      successes: roll.successes ?? 0,
      cancelled: roll.successes ?? 0,
    };
  }

  /**
   * Resolve Protective Countermagick — Arete vs diff 8, costs 1 Quintessence.
   * Protect another from incoming spell.
   * @param {Object} snapshot — caster snapshot
   * @param {number} attackerSuccesses — incoming spell successes to cancel
   * @param {Object} [context={}]
   * @returns {Promise<CountermagickResult>}
   */
  static async resolveProtect(snapshot, attackerSuccesses, context = {}) {
    const eligibility = AdvancedCountermagickResolver.#checkAdvancedEligibility(snapshot);
    if (!eligibility.eligible) return { mode: "protect", eligible: false, reason: eligibility.reason };

    const pool = snapshot.capabilities?.aretePool ?? snapshot.system?.arete ?? 0;
    const roll = await WodDicePool.roll({ pool, difficulty: 8 });
    const successes = roll.successes ?? 0;
    const cancelled = Math.min(successes, attackerSuccesses);
    const effectCancelled = cancelled >= attackerSuccesses;

    return {
      mode: "protect",
      eligible: true,
      roll,
      successes,
      cancelled,
      effectCancelled,
      quintessenceCost: 1,
    };
  }

  /**
   * Resolve Offensive Countermagick — Arete vs diff 9, costs 1 Quintessence.
   * Reflect excess successes back at original caster.
   * @param {Object} snapshot — defender snapshot
   * @param {number} attackerSuccesses — original spell successes
   * @param {Object} [context={}]
   * @returns {Promise<CountermagickResult>}
   */
  static async resolveReflect(snapshot, attackerSuccesses, context = {}) {
    const eligibility = AdvancedCountermagickResolver.#checkAdvancedEligibility(snapshot);
    if (!eligibility.eligible) return { mode: "reflect", eligible: false, reason: eligibility.reason };

    const pool = snapshot.capabilities?.aretePool ?? snapshot.system?.arete ?? 0;
    const roll = await WodDicePool.roll({ pool, difficulty: 9 });
    const successes = roll.successes ?? 0;
    const reflectedSuccesses = Math.max(0, successes - attackerSuccesses);

    return {
      mode: "reflect",
      eligible: true,
      roll,
      successes,
      reflectedSuccesses,
      quintessenceCost: 1,
    };
  }

  /**
   * Resolve Anti-Magick — Prime pool vs diff 8, costs 1 Quintessence per success.
   * Each success adds +1 difficulty to target mage's next casting.
   * @param {Object} snapshot — caster snapshot
   * @param {Object} [context={}]
   * @returns {Promise<CountermagickResult>}
   */
  static async resolveAntiMagick(snapshot, context = {}) {
    const eligibility = AdvancedCountermagickResolver.#checkAdvancedEligibility(snapshot);
    if (!eligibility.eligible) return { mode: "antiMagick", eligible: false, reason: eligibility.reason };

    // Anti-Magick uses Prime rating as pool
    const primeRating = snapshot.system?.spheres?.prime ?? snapshot.system?.spheres?.primalUtility ?? 0;
    const roll = await WodDicePool.roll({ pool: primeRating, difficulty: 8 });
    const successes = roll.successes ?? 0;

    return {
      mode: "antiMagick",
      eligible: true,
      roll,
      successes,
      penaltyApplied: successes,
      quintessenceCost: successes, // 1 per success
    };
  }

  /**
   * Resolve Unweaving — Arete vs diff 8. Must beat original Effect's success count.
   * @param {Object} snapshot — caster snapshot
   * @param {number} effectSuccessCount — original Effect's recorded successes
   * @param {Object} [context={}] — { existingProgress }
   * @returns {Promise<CountermagickResult>}
   */
  static async resolveUnweave(snapshot, effectSuccessCount, context = {}) {
    const eligibility = AdvancedCountermagickResolver.#checkAdvancedEligibility(snapshot);
    if (!eligibility.eligible) return { mode: "unweave", eligible: false, reason: eligibility.reason };

    const pool = snapshot.capabilities?.aretePool ?? snapshot.system?.arete ?? 0;
    const roll = await WodDicePool.roll({ pool, difficulty: 8 });
    const successes = roll.successes ?? 0;
    const totalSuccesses = successes + (context.existingProgress ?? 0);
    const threshold = effectSuccessCount + 1; // Must exceed original
    const unwoven = totalSuccesses >= threshold;

    return {
      mode: "unweave",
      eligible: true,
      roll,
      successes,
      totalSuccesses,
      threshold,
      unwoven,
      partial: !unwoven && successes > 0,
    };
  }

  /**
   * Check eligibility for advanced countermagick modes.
   * @param {Object} snapshot
   * @returns {{ eligible: boolean, reason?: string }}
   */
  static #checkAdvancedEligibility(snapshot) {
    if (!snapshot.capabilities?.canCastEffects) {
      return { eligible: false, reason: "Cannot cast Effects" };
    }
    if (!snapshot.capabilities?.canWeaveReality) {
      return { eligible: false, reason: "Requires Prime 1+ (canWeaveReality)" };
    }
    return { eligible: true };
  }
}
