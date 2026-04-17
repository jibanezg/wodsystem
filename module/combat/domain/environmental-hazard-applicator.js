import { DamageApplicator } from "./damage-applicator.js";
import { WOD_HOOKS, WodHooks } from "../../hooks/wod-hooks.js";

/**
 * EnvironmentalHazardApplicator — Domain layer for environmental damage.
 * Computes damage pools for fire, explosions, falls, electrocution, drowning,
 * starvation, and extreme weather, then delegates health writes to DamageApplicator.
 *
 * R35: Environmental hazards
 * A17: Fire damage & soak difficulties
 * A18: Electrocution (fixed health levels, not dice)
 * A19: Explosives (blast area in 10-ft increments, falloff per yard)
 * A20: Dodging the blast
 */
export class EnvironmentalHazardApplicator {
  /**
   * Apply environmental hazard damage to a target.
   * @param {Actor} target — live actor document (NOT snapshot)
   * @param {string} hazardType — one of the supported hazard type keys
   * @param {Object} [params={}] — hazard-specific parameters
   * @returns {Promise<EnvironmentalHazardResult>}
   */
  static async apply(target, hazardType, params = {}) {
    const computed = EnvironmentalHazardApplicator.#computePool(hazardType, params);
    const { pool, damageType, skipRoll, difficulty, postRollReducers } = computed;

    let roll = null;
    let netDamage = pool;

    if (!skipRoll && pool > 0) {
      roll = await WodDicePool.roll({ pool, difficulty: difficulty ?? 6 });
      netDamage = roll.successes;

      // Post-roll reducers for explosions: falloff and cover
      if (postRollReducers) {
        netDamage = Math.max(0, netDamage - (postRollReducers.distanceFalloff ?? 0) - (postRollReducers.coverRating ?? 0));
      }
    }

    if (netDamage <= 0) {
      const healthUpdate = await DamageApplicator.apply(target, 0, damageType, 0);
      const result = { hazardType, damagePool: pool, roll, netDamage: 0, healthUpdate };
      await WodHooks.callSequential(WOD_HOOKS.HAZARD_APPLIED, result);
      return result;
    }

    const targetStamina = target.system?.attributes?.stamina ?? 0;
    const skipSoak = ["drowning", "cold-heat", "starvation", "dehydration"].includes(hazardType);
    const healthUpdate = await DamageApplicator.apply(target, netDamage, damageType, targetStamina, { skipSoak });

    const result = {
      hazardType,
      damagePool: pool,
      roll,
      netDamage,
      healthUpdate,
    };

    await WodHooks.callSequential(WOD_HOOKS.HAZARD_APPLIED, result);
    return result;
  }

  /**
   * Compute the damage pool configuration for a given hazard type.
   * @param {string} hazardType
   * @param {Object} params
   * @returns {{ pool: number, damageType: string, skipRoll: boolean, difficulty?: number, postRollReducers?: Object }}
   */
  static #computePool(hazardType, params) {
    switch (hazardType) {
      // --- Rolled hazards (WodDicePool.roll → DamageApplicator) ---

      case "fire-contact":
        return { pool: 1, damageType: "A", skipRoll: false };

      case "fire-immersed":
        return { pool: 3, damageType: "A", skipRoll: false };

      case "explosion": {
        const pool = Math.max(0, (params.blastPower ?? 0) - (params.duckAndCoverSuccesses ?? 0));
        const damageType = params.damageType ?? "L";
        const difficulty = params.isFireBased ? 4 : 6;
        return {
          pool,
          damageType,
          difficulty,
          skipRoll: false,
          postRollReducers: {
            distanceFalloff: params.distanceFalloff ?? 0,
            coverRating: params.coverRating ?? 0,
          },
        };
      }

      case "fall": {
        let pool = Math.min(10, Math.ceil((params.feet ?? 0) / 10));
        if (params.hardSurface) pool += 2;
        pool = Math.max(0, pool - (params.athleticsSuccesses ?? 0));
        return { pool, damageType: "B", skipRoll: false };
      }

      // --- Fixed-damage hazards (health levels, no roll — per A18) ---

      case "electrocution-minor":
        return { pool: 2, damageType: "L", skipRoll: true };

      case "electrocution-major":
        return { pool: 4, damageType: "L", skipRoll: true };

      case "electrocution-severe":
        return { pool: 6, damageType: "L", skipRoll: true };

      case "electrocution-fatal":
        return { pool: 8, damageType: "L", skipRoll: true };

      case "drowning":
        return { pool: 1, damageType: "L", skipRoll: true };

      case "cold-heat":
        return { pool: 1, damageType: "B", skipRoll: true };

      case "starvation":
      case "dehydration":
        return { pool: 1, damageType: "L", skipRoll: true };

      default:
        throw new Error(`Unknown hazard type: ${hazardType}`);
    }
  }
}
