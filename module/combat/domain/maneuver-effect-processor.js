/**
 * ManeuverEffectProcessor — Reads Tier 3 fields from ManeuverConfig and
 * dispatches post-resolution effects. Pure domain class, no UI imports.
 *
 * STORY-083 (supersedes STORY-074). ADR-026 Step 7a concept.
 *
 * Two integration points:
 *  - Pre-damage: modifySoakContext(), modifyDamagePool() — called before damage roll
 *  - Post-damage: process() — called after resolution result available
 */
import { CombatConditionApplicator } from "./combat-condition-applicator.js";
import { CombatSnapshot } from "../combat-snapshot.js";
import { weaponAbilityDots } from "./maneuver-gates.js";

export class ManeuverEffectProcessor {

  /**
   * Post-damage processing: secondaryRoll + selfEffect.
   * Called after CombatResolver returns a result.
   * No-op if maneuverConfig has no Tier 3 post-damage fields.
   *
   * @param {Object} maneuverConfig — from ManeuverRegistry.compute()
   * @param {Object} result — ResolutionResult from CombatResolver
   * @param {Actor} attacker
   * @param {Actor} target
   * @param {Object} [context={}]
   * @returns {Object} ManeuverEffectResult
   */
  static async process(maneuverConfig, result, attacker, target, context = {}) {
    const effects = { secondaryRollResult: null, selfEffectApplied: null };
    if (!maneuverConfig || !result || result.error) return effects;

    // secondaryRoll: target resistance roll
    if (maneuverConfig.secondaryRoll && target) {
      effects.secondaryRollResult = await ManeuverEffectProcessor.#processSecondaryRoll(
        maneuverConfig.secondaryRoll, result, target
      );
    }

    // selfEffect: condition applied to attacker
    if (maneuverConfig.selfEffect && attacker) {
      effects.selfEffectApplied = await ManeuverEffectProcessor.#processSelfEffect(
        maneuverConfig.selfEffect, result, attacker
      );
    }

    return effects;
  }

  /**
   * Resolve a second phase of a multi-phase maneuver (STORY-087).
   * Called after phase 1 resolves for twoAction maneuvers with secondPhase.
   *
   * @param {Object} secondPhase — { pool, difficulty, label, diffReduction }
   * @param {Object} phase1Result — result from phase 1 resolution
   * @param {Actor} attacker
   * @param {Object} context — resolution context
   * @returns {Object} { pool, difficulty, label, phase1Successes, diffReduction }
   */
  static buildSecondPhaseContext(secondPhase, phase1Result, attacker, context = {}) {
    if (!secondPhase) return null;

    const snapshot = CombatSnapshot.from(attacker);
    const attrs = snapshot.system?.attributes ?? {};
    const abilities = snapshot.system?.abilities ?? {};

    // Resolve pool from string like "dexterity+melee" or "dexterity+weaponAbility"
    let pool = 0;
    if (typeof secondPhase.pool === "string") {
      const parts = secondPhase.pool.split("+");
      for (const part of parts) {
        const key = part.trim();
        if (key === "weaponAbility") {
          // Resolve from context — the weapon's governing ability (melee, fencing, etc.)
          // the weapon's governing ability; unknown → the best of Melee / MA (weapon specialty) / Fencing / Kenjutsu (BoS p.106)
          const named = context.weaponAbility ? String(context.weaponAbility).trim().toLowerCase() : null;
          pool += named ? (Number(abilities[named]) || 0) : weaponAbilityDots(snapshot, context);
        } else {
          pool += attrs[key] ?? abilities[key] ?? 0;
        }
      }
    } else if (typeof secondPhase.pool === "number") {
      pool = secondPhase.pool;
    }

    // Resolve difficulty
    let difficulty = 6;
    if (typeof secondPhase.difficulty === "number") {
      difficulty = secondPhase.difficulty;
    } else if (typeof secondPhase.difficulty === "string" && secondPhase.difficulty.startsWith("weaponDifficulty")) {
      const base = context.weaponDifficulty ?? 6;
      const match = secondPhase.difficulty.match(/[+-]\d+/);
      difficulty = base + (match ? parseInt(match[0], 10) : 0);
    }

    // Apply difficulty reduction from phase 1 (Feint: each success reduces diff, max -3)
    let diffReduction = 0;
    if (secondPhase.diffReduction && phase1Result) {
      diffReduction = Math.min(phase1Result.netSuccesses ?? 0, 3);
      difficulty = Math.max(3, difficulty - diffReduction); // never below 3
    }

    // No wound penalty here: phase 2 rolls through CombatResolver, whose effect pipeline
    // (WoundPenaltyProvider) applies it once at roll time.
    pool = Math.max(0, pool);

    return {
      pool,
      difficulty,
      label: secondPhase.label ?? "Phase 2",
      phase1Successes: phase1Result?.netSuccesses ?? 0,
      diffReduction,
    };
  }

  /**
   * Pre-damage: modify soak context based on armorInteraction.
   * Called before SoakCalculator.build().
   *
   * @param {Object} maneuverConfig
   * @param {Object} soakContext — { armorDice, armorRating, ... }
   * @returns {Object} Modified soakContext + { maneuverUseless: boolean }
   */
  static modifySoakContext(maneuverConfig, soakContext) {
    if (!maneuverConfig?.armorInteraction) return { ...soakContext, maneuverUseless: false };

    const armor = maneuverConfig.armorInteraction;
    const modified = { ...soakContext, maneuverUseless: false };

    // bypasses: true → exclude armor dice from soak
    if (armor.bypasses) {
      modified.armorDice = 0;
    }

    // uselessAbove: N → if armor rating >= N, maneuver deals 0 damage
    if (armor.uselessAbove != null && (soakContext.armorRating ?? 0) >= armor.uselessAbove) {
      modified.maneuverUseless = true;
    }

    return modified;
  }

  /**
   * Pre-damage: modify damage pool based on Tier 3 fields.
   * Called before damage roll.
   *
   * @param {Object} maneuverConfig
   * @param {number} damagePool — base damage pool
   * @param {number} netSuccesses — attack successes minus defense
   * @param {Object} targetSnapshot — CombatSnapshot of target
   * @returns {Object} { damagePool, damageType }
   */
  static modifyDamagePool(maneuverConfig, damagePool, netSuccesses, targetSnapshot) {
    if (!maneuverConfig) return { damagePool, damageType: null };

    let pool = damagePool;
    let damageType = null; // null = use default from maneuver

    // damageUsesTargetStat: use target's attribute instead of attacker's
    if (maneuverConfig.damageUsesTargetStat && targetSnapshot) {
      const attrs = targetSnapshot.system?.attributes ?? {};
      pool = attrs[maneuverConfig.damageUsesTargetStat] ?? 0;
    }

    // addsSuccessesToDamage: add net attack successes to damage pool
    if (maneuverConfig.addsSuccessesToDamage && netSuccesses > 0) {
      pool += netSuccesses;
    }

    // damageTypeChoice: use chosen type from context (already selected in picker)
    // This is read from maneuverConfig but not modified here — it's passed through

    return { damagePool: pool, damageType };
  }

  // --- Private helpers ---

  /**
   * Process a secondary resistance roll by the target.
   * @param {Object} secondaryRoll — { roller, pool, difficulty, onFail, threshold }
   * @param {Object} result — attack resolution result
   * @param {Actor} target
   * @returns {Object|null} { rolled, successes, failed, conditionApplied }
   */
  static async #processSecondaryRoll(secondaryRoll, result, target) {
    // Check threshold: only trigger if net successes >= threshold
    if (secondaryRoll.threshold != null && (result.netSuccesses ?? 0) < secondaryRoll.threshold) {
      return null; // Threshold not met, skip
    }

    // Resolve pool from target
    const snapshot = CombatSnapshot.from(target);
    const attrs = snapshot.system?.attributes ?? {};
    const pool = attrs[secondaryRoll.pool] ?? 0;

    if (pool <= 0) {
      // Target has 0 pool — auto-fail
      if (secondaryRoll.onFail) {
        await CombatConditionApplicator.apply(target, secondaryRoll.onFail);
      }
      return { rolled: false, successes: 0, failed: true, conditionApplied: secondaryRoll.onFail };
    }

    // Roll
    const rollResult = await WodDicePool.roll({
      actor: target,
      pool,
      difficulty: secondaryRoll.difficulty ?? 6,
      rollType: "secondary-resistance",
      label: `Resist: ${secondaryRoll.onFail ?? "effect"}`,
    });

    const successes = rollResult?.successes ?? 0;
    const failed = successes <= 0;

    if (failed && secondaryRoll.onFail) {
      await CombatConditionApplicator.apply(target, secondaryRoll.onFail);
    }

    return {
      rolled: true,
      successes,
      failed,
      conditionApplied: failed ? secondaryRoll.onFail : null,
    };
  }

  /**
   * Process a self-effect (condition applied to the attacker).
   * @param {Object} selfEffect — { condition, when, duration, modifier }
   * @param {Object} result — attack resolution result
   * @param {Actor} attacker
   * @returns {Object|null} { conditionApplied, when }
   */
  static async #processSelfEffect(selfEffect, result, attacker) {
    // Evaluate the "when" condition
    const conditionMet = ManeuverEffectProcessor.#evaluateWhen(selfEffect.when, result);
    if (!conditionMet) return null;

    // Apply condition to attacker
    await CombatConditionApplicator.apply(attacker, selfEffect.condition, {
      duration: selfEffect.duration,
      modifier: selfEffect.modifier ?? null,
      sourceId: "maneuver-self-effect",
    });

    return { conditionApplied: selfEffect.condition, when: selfEffect.when };
  }

  /**
   * Evaluate a "when" condition against a resolution result.
   * @param {string} when — "always", "allDamageSoaked", etc.
   * @param {Object} result
   * @returns {boolean}
   */
  static #evaluateWhen(when, result) {
    switch (when) {
      case "always":
        return true;
      case "allDamageSoaked":
        return (result.netDamage ?? result.damageApplied ?? 0) === 0;
      default:
        return false;
    }
  }
}
