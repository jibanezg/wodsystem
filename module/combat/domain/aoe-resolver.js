import { EnvironmentalHazardApplicator } from "./environmental-hazard-applicator.js";
import { ToxinApplicator } from "./toxin-applicator.js";
import { WOD_HOOKS, WodHooks } from "../../hooks/wod-hooks.js";

/**
 * AoEResolver — Area-of-Effect item resolution (ADR-023).
 * Determines tokens in blast area, computes falloff, routes to correct applicator.
 *
 * STORY-058: Domain logic only — MeasuredTemplate placement is UI-layer.
 */
export class AoEResolver {
  /**
   * Resolve an AoE effect against all tokens in the area.
   * @param {Object} item — weapon/gear with AoE properties
   * @param {Object[]} tokens — tokens in the template area, each with { id, actor, distanceFromCenter }
   * @param {Object} [context={}] — { duckAndCoverResults, coverRatings }
   * @returns {Promise<AoEResult>}
   */
  static async resolve(item, tokens, context = {}) {
    const subtype = item.system?.subtype ?? AoEResolver.#inferSubtype(item);
    const results = [];

    for (const token of tokens) {
      if (!token.actor) continue;

      const distance = token.distanceFromCenter ?? 0;
      const blastArea = item.system?.blast_area ?? 0;
      const blastAreaYards = (blastArea * 10) / 3; // 10-ft increments → yards
      const falloff = Math.max(0, Math.floor(distance - blastAreaYards));
      const coverRating = context.coverRatings?.[token.id] ?? 0;
      const duckAndCover = context.duckAndCoverResults?.[token.id] ?? 0;

      let tokenResult;

      if (subtype === "explosive") {
        tokenResult = await EnvironmentalHazardApplicator.apply(token.actor, "explosion", {
          blastPower: item.system?.blast_power ?? 0,
          damageType: item.system?.burn ? "A" : (item.system?.damage_type ?? "L"),
          isFireBased: item.system?.burn ?? false,
          distanceFalloff: falloff,
          coverRating,
          duckAndCoverSuccesses: duckAndCover,
        });
      } else if (subtype === "toxin") {
        tokenResult = await ToxinApplicator.apply(token.actor, {
          name: item.name,
          rating: item.system?.toxin_rating ?? 1,
          difficulty: item.system?.toxin_difficulty ?? 6,
          damageType: item.system?.damage_type ?? "B",
          drugConditionId: item.system?.drugConditionId ?? null,
        });
      } else {
        // Default: treat as explosion
        tokenResult = await EnvironmentalHazardApplicator.apply(token.actor, "explosion", {
          blastPower: item.system?.blast_power ?? 0,
          damageType: item.system?.damage_type ?? "L",
          distanceFalloff: falloff,
        });
      }

      results.push({ tokenId: token.id, actorId: token.actor.id, ...tokenResult });
    }

    return { itemName: item.name, subtype, tokenCount: tokens.length, results };
  }

  /**
   * Process onHitEffects from special ammo after a single-target ranged hit.
   * @param {Actor} target — hit target
   * @param {Object} ammo — ammo item with system.onHitEffects[]
   * @param {Object} hitResult — CombatResolver result
   * @returns {Promise<Object[]>} — array of effect results
   */
  static async processOnHitEffects(target, ammo, hitResult) {
    const effects = ammo?.system?.onHitEffects ?? [];
    const results = [];

    for (const effect of effects) {
      let effectResult;

      switch (effect.type) {
        case "bonusDamage": {
          const { DamageApplicator } = await import("./damage-applicator.js");
          effectResult = await DamageApplicator.apply(
            target, effect.amount ?? 0, effect.damageType ?? "L", 0
          );
          break;
        }
        case "damageTypeOverride":
          effectResult = { overrideTo: effect.damageType };
          break;
        case "condition": {
          const { CombatConditionApplicator } = await import("./combat-condition-applicator.js");
          effectResult = await CombatConditionApplicator.apply(target, effect.conditionId);
          break;
        }
        case "toxinCloud":
          effectResult = await ToxinApplicator.apply(target, {
            name: effect.toxinName ?? "Toxin",
            rating: effect.rating ?? 1,
            damageType: effect.damageType ?? "B",
          });
          break;
        case "fixedDamage": {
          const { DamageApplicator } = await import("./damage-applicator.js");
          effectResult = await DamageApplicator.apply(
            target, effect.amount ?? 0, effect.damageType ?? "L", 0, { skipSoak: true }
          );
          break;
        }
        case "armorReduction":
          effectResult = { armorReduced: effect.amount ?? 0 };
          break;
        default:
          effectResult = { unknown: true, type: effect.type };
      }

      results.push({ effectType: effect.type, ...effectResult });
    }

    return results;
  }

  /**
   * Apply toxin from a poisoned weapon on hit.
   * Decrements uses; clears when 0.
   * @param {Actor} target
   * @param {Object} weapon — weapon with system.appliedToxin
   * @returns {Promise<{applied: boolean, usesRemaining: number, toxinResult?: Object}>}
   */
  static async applyPoisonedWeapon(target, weapon) {
    const toxin = weapon.system?.appliedToxin;
    if (!toxin || (toxin.uses ?? 0) <= 0) {
      return { applied: false, usesRemaining: 0 };
    }

    const toxinResult = await ToxinApplicator.apply(target, {
      name: toxin.name ?? "Poison",
      rating: toxin.rating ?? 1,
      difficulty: toxin.difficulty ?? 6,
      damageType: toxin.damageType ?? "L",
    });

    const usesRemaining = Math.max(0, (toxin.uses ?? 0) - 1);

    return {
      applied: true,
      usesRemaining,
      toxinCleared: usesRemaining === 0,
      toxinResult,
    };
  }

  /**
   * Infer subtype from item properties.
   * @param {Object} item
   * @returns {string}
   */
  static #inferSubtype(item) {
    if (item.system?.blast_area > 0 || item.system?.blast_power > 0) return "explosive";
    if (item.system?.toxin_rating > 0) return "toxin";
    return "explosive";
  }
}
