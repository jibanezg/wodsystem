import { CombatSnapshot } from "../combat-snapshot.js";
import { SoakCalculator } from "./soak-calculator.js";
import { DamageApplicator } from "./damage-applicator.js";
import { WodSettings } from "../../settings/wod-settings.js";

/**
 * CombatResolver — Full attack → defense → damage → soak → apply chain.
 * Central domain class. Sequential: each step awaits before the next.
 * Reads via CombatSnapshot; writes via DamageApplicator only.
 *
 * ADR-009: Pure domain — no UI, no sheet imports
 * ADR-022: Modifier pipeline — no hardcoded condition checks
 * ADR-023: onHitEffects processing after damage
 */
export class CombatResolver {

  /**
   * Resolve a full combat action.
   * @param {Actor} attacker
   * @param {Actor} target
   * @param {Object} action - Action handler with buildAttackContext/buildDefenseContext
   * @param {Object} context - { weaponRating, damageType, numOpponents, attackType, defenseType, maneuver, ... }
   * @returns {Promise<ResolutionResult>}
   */
  static async resolve(attacker, target, action, context = {}) {
    // Step 1: Immutable snapshots
    const snapshots = CombatSnapshot.fromPair(attacker, target);

    // Step 1b: Build attack context from action handler
    const attackContext = action?.buildAttackContext?.(snapshots.attacker, context) ?? {
      pool: context.pool ?? 0,
      difficulty: context.difficulty ?? 6,
    };

    // GM adjustments override handler-computed values (STORY-062/063)
    if (context.poolOverride !== undefined) attackContext.pool = context.poolOverride;
    if (context.difficultyOverride !== undefined) attackContext.difficulty = context.difficultyOverride;

    // Step 1c: Apply modifiers from effect pipeline (ADR-022)
    if (game.wod?.effects) {
      const selfMods = game.wod.effects.getModifiers(snapshots.attacker, attackContext);
      const opponentMods = game.wod.effects.getOpponentModifiers(snapshots.target, attackContext);
      const allMods = [...selfMods, ...opponentMods];

      for (const mod of allMods) {
        if (mod.type === "dice") attackContext.pool += mod.value;
        else if (mod.type === "difficulty") attackContext.difficulty += mod.value;
      }
      attackContext.appliedModifiers = allMods;
    }

    // R10: Multiple opponents penalty — +1 difficulty per ADDITIONAL opponent, capped at +4 (ADR-016)
    if ((context.numOpponents ?? 1) > 1) {
      attackContext.difficulty += Math.min(4, (context.numOpponents ?? 1) - 1);
    }

    // ADR-022: Spatial modifiers (flanking, rear, high ground — difficulty adjustments)
    if (context.spatialModifiers?.length > 0) {
      for (const mod of context.spatialModifiers) {
        if (mod.modifier?.key === "system.modifiers.difficulty") {
          attackContext.difficulty += mod.modifier.value;
        }
      }
    }

    // Clamp
    attackContext.difficulty = Math.max(3, Math.min(10, attackContext.difficulty));
    attackContext.pool = Math.max(1, attackContext.pool);

    // Step 2: Roll attack
    const attackRoll = await WodDicePool.roll({
      ...attackContext,
      rollType: "attack",
      actor: attacker,
    });

    if (attackRoll.botch) {
      return CombatResolver.#botchResult(attackRoll);
    }

    // Step 3: Defense
    const defenseRoll = await CombatResolver.#awaitDefense(target, snapshots.target, action, context);

    // R21: Rebound detection
    const reboundAvailable = (
      context.attackType === "brawl" &&
      context.defenseType === "parry" &&
      (defenseRoll?.successes ?? 0) > attackRoll.successes
    );
    const reboundExcessSuccesses = reboundAvailable
      ? (defenseRoll.successes - attackRoll.successes)
      : 0;

    // Step 3b: Set justParried flag for Riposte (STORY-038)
    if (defenseRoll && (context.defenseType === "parry" || context.defenseType === "block") && defenseRoll.successes > 0) {
      // Flag set on combatant — caller responsibility; we note it in result
    }

    // Step 4: Net successes
    const net = Math.max(0, attackRoll.successes - (defenseRoll?.successes ?? 0));
    if (net === 0) {
      return CombatResolver.#missResult(attackRoll, defenseRoll, reboundAvailable, reboundExcessSuccesses);
    }

    // Step 4b: Capability gate — can this attack harm the target? (ADR-019)
    // If target is ephemeral (soaksWithWillpower) and attacker can't harm ephemeral beings,
    // the attack connects but deals no damage (passes through).
    if (snapshots.target.capabilities?.soaksWithWillpower
        && !snapshots.attacker.capabilities?.canHarmEphemeralSpirits
        && !snapshots.target.capabilities?.isMaterialized) {
      return {
        attackRoll, defenseRoll, damageRoll: null, soakRoll: null,
        netSuccesses: net, netDamage: 0, damageType: context.damageType ?? "B",
        isSwiftMode: WodSettings.swiftMode, healthUpdate: null,
        wasStunned: false, reboundAvailable, reboundExcessSuccesses,
        defenseSucceeded: false, noEffect: true,
        log: ["Attack connects but passes through — target is ephemeral"],
      };
    }

    // Step 5: Damage roll
    const weaponRating = context.weaponRating ?? 0;
    let damageRoll = null;
    let rawDamage = 0;

    // No-damage maneuvers (grapple, hold, escape-grapple): skip damage entirely
    // These have damagePool=0 in the registry → weaponRating=0 in context
    if (context.maneuverId && weaponRating === 0) {
      // Contact success, no damage dealt — return hit with 0 damage
      return {
        attackRoll, defenseRoll, damageRoll: null, soakRoll: null,
        netSuccesses: net, netDamage: 0, damageType: context.damageType ?? "B",
        isSwiftMode: WodSettings.swiftMode, healthUpdate: null,
        wasStunned: false, reboundAvailable, reboundExcessSuccesses,
        defenseSucceeded: false, noEffect: false,
        log: [`${context.maneuverId} — contact (${net} net successes), no damage`],
      };
    }

    if (WodSettings.swiftMode) {
      // Swift mode: no damage roll — net + weapon rating directly
      rawDamage = net + weaponRating;
    } else {
      damageRoll = await WodDicePool.roll({
        rollType: "damage",
        actor: attacker,
        pool: weaponRating + net,
        difficulty: 6,
      });
      rawDamage = damageRoll.successes;
    }

    // Step 6: Soak
    const damageType = context.damageType ?? "B";
    const soakCtx = SoakCalculator.build(snapshots.target, damageType, context);
    let soakRoll = null;
    let netDamage = rawDamage;

    if (soakCtx.canSoak) {
      if (WodSettings.swiftMode && soakCtx.static !== null) {
        // Swift soak: static math
        if (rawDamage <= soakCtx.hardened) {
          netDamage = 0;
        } else {
          netDamage = Math.max(1, rawDamage - soakCtx.static);
        }
      } else if (soakCtx.pool > 0) {
        soakRoll = await WodDicePool.roll({
          rollType: "soak",
          actor: target,
          pool: soakCtx.pool,
          difficulty: soakCtx.difficulty,
        });
        netDamage = Math.max(0, rawDamage - soakRoll.successes);
      }
    }

    // Step 7: Apply damage
    const targetStamina = snapshots.target.system?.attributes?.stamina ?? 0;
    const healthUpdate = netDamage > 0
      ? await DamageApplicator.apply(target, netDamage, damageType, targetStamina, context)
      : null;

    // Step 7b: onHitEffects (ADR-023) — stub for now; full implementation in STORY-058
    // if (context.weapon?.system?.loadedAmmo?.onHitEffects) { ... }

    return {
      attackRoll,
      defenseRoll,
      damageRoll,
      soakRoll,
      netSuccesses: net,
      netDamage,
      damageType,
      isSwiftMode: WodSettings.swiftMode,
      healthUpdate,
      wasStunned: healthUpdate?.wasStunned ?? false,
      reboundAvailable,
      reboundExcessSuccesses,
      defenseSucceeded: defenseRoll && defenseRoll.successes > 0,
      log: [],
    };
  }

  /**
   * Await defense declaration.
   * Priority:
   *   1. context.preResolvedDefense — from round resolution engine (STORY-062)
   *   2. context.skipDefenseDialog — return null (undefended)
   *   3. context._defenseStrategy — opens dialog in Foundry runtime
   *   4. action.buildDefenseContext — fallback for unit tests
   */
  static async #awaitDefense(target, targetSnapshot, action, context) {
    let declaration = null;

    // 1. Pre-resolved defense from round resolution engine (STORY-062)
    if (context.preResolvedDefense) {
      declaration = context.preResolvedDefense;
    }

    // 2. Skip defense entirely (round resolution: no defense declared)
    if (context.skipDefenseDialog && !declaration) return null;

    // 3. Use injected strategy (opens dialog in Foundry runtime)
    if (!declaration && context._defenseStrategy) {
      declaration = await context._defenseStrategy(target, targetSnapshot, context);
    }

    // 4. Fallback: action handler provides defense context (for unit tests)
    if (!declaration && action?.buildDefenseContext) {
      declaration = action.buildDefenseContext(targetSnapshot, context);
    }

    // 5. No defense chosen (pool=0 or explicitly null)
    if (!declaration || (declaration.pool === 0 && !declaration.actionId)) return null;

    // Apply R10 multiple opponent penalty to defender
    let difficulty = declaration.difficulty ?? 6;
    if ((context.targetNumOpponents ?? 1) > 1) {
      difficulty += Math.min(4, context.targetNumOpponents);
      difficulty = Math.max(3, Math.min(10, difficulty));
    }

    return WodDicePool.roll({
      pool: declaration.pool,
      difficulty,
      rollType: "defense",
      actor: target,
    });
  }

  static #botchResult(attackRoll) {
    return {
      attackRoll,
      defenseRoll: null,
      damageRoll: null,
      soakRoll: null,
      netDamage: 0,
      healthUpdate: null,
      wasStunned: false,
      reboundAvailable: false,
      reboundExcessSuccesses: 0,
      defenseSucceeded: false,
      botch: true,
      log: ["Attack botched"],
    };
  }

  static #missResult(attackRoll, defenseRoll, reboundAvailable, reboundExcessSuccesses) {
    return {
      attackRoll,
      defenseRoll,
      damageRoll: null,
      soakRoll: null,
      netDamage: 0,
      healthUpdate: null,
      wasStunned: false,
      reboundAvailable,
      reboundExcessSuccesses,
      defenseSucceeded: true,
      log: ["Attack missed — net 0 successes"],
    };
  }
}
