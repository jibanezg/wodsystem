import { DamageApplicator } from "./damage-applicator.js";
import { CombatConditionApplicator } from "./combat-condition-applicator.js";
import { WOD_HOOKS, WodHooks } from "../../hooks/wod-hooks.js";

/**
 * Rating → Difficulty lookup (A21 chart).
 * Rating and difficulty are SEPARATE values — difficulty is NOT equal to rating.
 */
const TOXIN_DIFFICULTY = { 1: 6, 2: 7, 3: 7, 4: 8, 5: 8, 6: 9, 7: 9 };

/**
 * ToxinApplicator — Applies toxin/poison damage to a target.
 *
 * Handles the resistance roll (Stamina vs difficulty from A21 chart),
 * computes effective damage based on resistance successes, and routes
 * the result to DamageApplicator.apply().
 *
 * R36: Toxins and poisons
 * A21: Toxin ratings, difficulties, and examples
 * ADR-021: Drug conditions via CombatConditionApplicator
 */
export class ToxinApplicator {
  /**
   * Apply a toxin to a target.
   * @param {Actor} target — live actor document
   * @param {Object} toxin — { name, rating, difficulty?, damageType, interval?, drugConditionId? }
   * @param {Object} [context={}] — { isCloud?, isIntervalTick?, skipResistance? }
   * @returns {Promise<ToxinResult>}
   */
  static async apply(target, toxin, context = {}) {
    const stamina = target.system?.attributes?.stamina ?? 0;
    const rating = toxin.rating ?? 1;

    // Resolve difficulty from chart — explicit difficulty overrides lookup
    const difficulty = toxin.difficulty ?? TOXIN_DIFFICULTY[rating] ?? 6;

    // Step 1: Resistance roll (Stamina vs chart difficulty, NOT vs rating)
    let resistanceRoll = null;
    let resistanceSuccesses = 0;

    if (!context.skipResistance && stamina > 0) {
      resistanceRoll = await WodDicePool.roll({ pool: stamina, difficulty });
      resistanceSuccesses = resistanceRoll.successes ?? 0;
    }

    // 2+ successes: negated — no damage this dose
    if (resistanceSuccesses >= 2) {
      const result = {
        toxinName: toxin.name,
        rating,
        resistanceRoll,
        resistanceSuccesses,
        damageRoll: null,
        netDamage: 0,
        healthUpdate: null,
        negated: true,
      };
      await WodHooks.callSequential(WOD_HOOKS.TOXIN_APPLIED, result);
      return result;
    }

    // Step 2: Damage roll — 1 success halves pool, 0 successes = full
    const effectivePool = resistanceSuccesses === 1 ? Math.floor(rating / 2) : rating;
    const damageType = toxin.damageType ?? "B";

    let damageRoll = null;
    let netDamage = 0;

    if (effectivePool > 0) {
      damageRoll = await WodDicePool.roll({ pool: effectivePool, difficulty: 6 });
      netDamage = damageRoll.successes ?? 0;
    }

    // Step 3: Apply damage via DamageApplicator
    let healthUpdate = null;
    if (netDamage > 0) {
      healthUpdate = await DamageApplicator.apply(target, netDamage, damageType, stamina);
    }

    const result = {
      toxinName: toxin.name,
      rating,
      resistanceRoll,
      resistanceSuccesses,
      damageRoll,
      netDamage,
      healthUpdate,
      negated: false,
    };

    // Step 4: Apply drug condition if substance has stat effects
    if (toxin.drugConditionId) {
      await CombatConditionApplicator.apply(target, toxin.drugConditionId, {
        sourceId: "toxin",
      });
      result.drugConditionApplied = toxin.drugConditionId;
    }

    await WodHooks.callSequential(WOD_HOOKS.TOXIN_APPLIED, result);
    return result;
  }

  /**
   * Apply toxin to all tokens in an area (gas grenades, chlorine clouds).
   * Cannot be dodged; requires protective gear or Life 2 to negate.
   * @param {Token[]} tokens
   * @param {Object} toxin
   * @param {Object} [context={}]
   * @returns {Promise<Array<{tokenId: string, actorId: string} & ToxinResult>>}
   */
  static async applyCloud(tokens, toxin, context = {}) {
    const results = [];
    for (const token of tokens) {
      const actor = token.actor;
      if (!actor) continue;
      const result = await ToxinApplicator.apply(actor, toxin, { ...context, isCloud: true });
      results.push({ tokenId: token.id, actorId: actor.id, ...result });
    }
    return results;
  }

  /**
   * Get the difficulty for a given toxin rating from the A21 chart.
   * @param {number} rating — 1-7
   * @returns {number} — difficulty (6-9)
   */
  static getDifficulty(rating) {
    return TOXIN_DIFFICULTY[rating] ?? 6;
  }
}
