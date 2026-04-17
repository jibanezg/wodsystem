import { WOD_HOOKS, WodHooks } from "../../hooks/wod-hooks.js";
import { CombatSnapshot } from "../combat-snapshot.js";

/**
 * MagickDodgeResolver — Dodging the Blast (R17).
 * When enabled, mages with 2+ dots in Entropy/Forces/Life/Matter/Time
 * can reflexively dodge explosions.
 *
 * 0 successes = full damage; 1-4 = half damage; 5+ = no damage.
 * ADR-019: reads snapshot.capabilities.canUseMagickDodge.
 */
export class MagickDodgeResolver {
  /** Difficulty by explosion size (A20). */
  static DODGE_DIFFICULTY = {
    small: 6,
    large: 8,
    huge: 9,
  };

  /**
   * Check if a target is eligible for a magick dodge.
   * @param {Object} snapshot — CombatSnapshot of the target
   * @param {string} explosionSize — "small" | "large" | "huge"
   * @param {Object} [options={}] — { magickDodgeEnabled }
   * @returns {{ eligible: boolean, reason?: string, difficulty?: number }}
   */
  static checkEligibility(snapshot, explosionSize, options = {}) {
    if (!options.magickDodgeEnabled) {
      return { eligible: false, reason: "Magick Dodge is disabled" };
    }

    if (!snapshot?.capabilities?.canUseMagickDodge) {
      return { eligible: false, reason: "Target lacks qualifying Sphere (2+ in Entropy/Forces/Life/Matter/Time)" };
    }

    const difficulty = MagickDodgeResolver.DODGE_DIFFICULTY[explosionSize];
    if (!difficulty) {
      return { eligible: false, reason: "Explosion too large to dodge" };
    }

    return { eligible: true, difficulty };
  }

  /**
   * Resolve a magick dodge attempt.
   * @param {Object} snapshot — CombatSnapshot of the dodging mage
   * @param {string} poolChoice — "dexterity" or "wits"
   * @param {number} difficulty — from checkEligibility
   * @returns {Promise<MagickDodgeResult>}
   */
  static async resolve(snapshot, poolChoice, difficulty) {
    const attr = snapshot.system?.attributes?.[poolChoice] ?? 0;
    const arete = snapshot.capabilities?.aretePool ?? snapshot.system?.arete ?? 0;
    const pool = attr + arete;

    const roll = await WodDicePool.roll({ pool, difficulty });
    const successes = roll.successes ?? 0;

    let outcome;
    if (successes >= 5) {
      outcome = "fullDodge"; // no damage
    } else if (successes >= 1) {
      outcome = "halfDamage";
    } else {
      outcome = "failure"; // full damage
    }

    return {
      roll,
      successes,
      outcome,
      pool,
      poolChoice,
      difficulty,
      dodged: outcome === "fullDodge",
      halfDamage: outcome === "halfDamage",
    };
  }

  /**
   * Apply dodge result to raw damage.
   * @param {number} rawDamage — damage before dodge
   * @param {Object} dodgeResult — from resolve()
   * @returns {number} — adjusted damage
   */
  static applyToDamage(rawDamage, dodgeResult) {
    if (dodgeResult.dodged) return 0;
    if (dodgeResult.halfDamage) return Math.floor(rawDamage / 2);
    return rawDamage;
  }
}
