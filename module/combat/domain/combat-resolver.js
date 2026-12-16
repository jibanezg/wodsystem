import { adjustRoll } from "./combat-roll-adjustments.js";
import { CombatSnapshot } from "../combat-snapshot.js";
import { SoakCalculator } from "./soak-calculator.js";
import { shieldFacesAttacker } from "../../items/shield.js";
import { DamageApplicator } from "./damage-applicator.js";
import { WodSettings } from "../../settings/wod-settings.js";
import { RollRecord } from "../../record/roll-record.js";
import { newSteps, explain, stepAdd, stepSet, stepClamp } from "../../record/roll-steps.js";
import { strafeShare } from "./weapon-profiles.js";

/**
 * CombatResolver — Full attack → defense → damage → soak → apply chain.
 * Central domain class. Sequential: each step awaits before the next.
 * Reads via CombatSnapshot; writes via DamageApplicator only.
 *
 * ADR-009: Pure domain — no UI, no sheet imports
 * ADR-022: Modifier pipeline — no hardcoded condition checks
 * ADR-023: onHitEffects processing after damage
 */
// Flank / rear / high ground are confirmed by the GM before they reach here (WodCombatManager.confirmPositionBonuses)
const gmConfirmedPosition = (mod) => ["flanked", "rearExposed", "highGround"].includes(mod?.conditionId);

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

    // Caller-supplied values win over the handler's defaults: the caller (resolveAction)
    // has already applied maneuver formulas, split pools and consumable bonuses (Aim etc.)
    if (context.pool !== undefined) attackContext.pool = context.pool;
    if (context.difficulty !== undefined) attackContext.difficulty = context.difficulty;
    if (context.damageType) attackContext.damageType = context.damageType;

    // PROP-013: how the attack's pool and difficulty were built — the caller's steps when the
    // caller set the numbers, else the action's own
    const steps = newSteps(Array.isArray(context.steps) ? context.steps : attackContext.steps);
    explain(steps, "pool", attackContext.pool, "given by the action");
    explain(steps, "difficulty", attackContext.difficulty, "given by the action");

    // GM adjustments override handler-computed values (STORY-062/063)
    if (context.poolOverride !== undefined) {
      attackContext.pool = context.poolOverride;
      stepSet(steps, "pool", "GM changed the pool", context.poolOverride);
    }
    if (context.difficultyOverride !== undefined) {
      attackContext.difficulty = context.difficultyOverride;
      stepSet(steps, "difficulty", "GM changed the difficulty", context.difficultyOverride);
    }

    // Step 1c: Apply modifiers from effect pipeline (ADR-022)
    const effectsApplied = !!game.wod?.effects;
    if (effectsApplied) {
      const rollCtx = { ...attackContext, rollType: "attack" };
      const selfMods = game.wod.effects.getModifiers(snapshots.attacker, rollCtx);
      const opponentMods = game.wod.effects.getOpponentModifiers(snapshots.target, rollCtx);
      const allMods = [...selfMods, ...opponentMods];

      const modLabel = (m, whose) => `${m.label ?? m.name ?? m.source ?? "effect"}${whose}`;
      for (const mod of allMods) {
        const whose = opponentMods.includes(mod) ? " (on the target)" : "";
        if (mod.type === "dice") { attackContext.pool += mod.value; stepAdd(steps, "pool", modLabel(mod, whose), mod.value); }
        else if (mod.type === "difficulty") { attackContext.difficulty += mod.value; stepAdd(steps, "difficulty", modLabel(mod, whose), mod.value); }
      }
      attackContext.appliedModifiers = allMods;
    }

    // R10: Multiple opponents penalty — +1 difficulty per ADDITIONAL opponent, capped at +4 (ADR-016)
    if ((context.numOpponents ?? 1) > 1) {
      attackContext.difficulty += Math.min(4, (context.numOpponents ?? 1) - 1);
      stepAdd(steps, "difficulty", `multiple opponents (${context.numOpponents})`, Math.min(4, (context.numOpponents ?? 1) - 1));
    }

    // ADR-022: Spatial modifiers (flanking, rear, high ground — difficulty adjustments)
    if (context.spatialModifiers?.length > 0) {
      for (const mod of context.spatialModifiers) {
        if (mod.modifier?.key === "system.modifiers.difficulty") {
          attackContext.difficulty += mod.modifier.value;
          const why = mod.detail ?? mod.reason ?? (Number.isFinite(mod.angle) ? `angle ${Math.round(mod.angle)}°` : "");
          stepAdd(steps, "difficulty", `${mod.label ?? mod.id ?? "position"}${why ? ` (${why})` : ""}${gmConfirmedPosition(mod) ? " — GM approved" : " — automatic"}`, mod.modifier.value);
        }
      }
    }

    // M20 shields: an attacker facing the target's shield in hand-to-hand is +1/+2 to hit
    const targetShield = snapshots.target.capabilities?.shield ?? null;
    const shieldFacing = targetShield && shieldFacesAttacker(context.spatialModifiers);
    const shieldNotes = [];
    if (shieldFacing && targetShield.difficulty > 0
        && (context.attackType === "melee" || context.attackType === "brawl")) {
      attackContext.difficulty += targetShield.difficulty;
      stepAdd(steps, "difficulty", `${targetShield.name} (target's shield)`, targetShield.difficulty);
      shieldNotes.push(`${targetShield.name}: +${targetShield.difficulty} difficulty to hit`);
      RollRecord.log("effect", "shield-attack-difficulty", {
        targetName: target?.name, shield: targetShield.name, bonus: targetShield.difficulty,
      });
    }

    // Approved roll adjustments (magic etc. — Round Review): the attack roll
    const attackAdj = context.rollAdjust?.attack;
    if (attackAdj) {
      attackContext.pool += attackAdj.dice;
      attackContext.difficulty += attackAdj.difficulty;
      const why = (attackAdj.reasons ?? []).join(", ") || "approved adjustment";
      stepAdd(steps, "pool", why, attackAdj.dice);
      stepAdd(steps, "difficulty", why, attackAdj.difficulty);
    }

    // Clamp
    const diffBefore = attackContext.difficulty;
    const poolBefore = attackContext.pool;
    attackContext.difficulty = Math.max(3, Math.min(10, attackContext.difficulty));
    attackContext.pool = Math.max(1, attackContext.pool);
    stepClamp(steps, "difficulty", diffBefore, attackContext.difficulty, attackContext.difficulty === 3 ? "minimum 3 (M20)" : "maximum 10");
    stepClamp(steps, "pool", poolBefore, attackContext.pool, "at least 1 die");
    attackContext.steps = steps;

    // Step 2: Roll attack (pass specialty from context — AC5: attack/defense only, not damage/soak)
    const attackSpecialty = context.specialty ?? attackContext.specialty ?? false;
    if (attackSpecialty) {
      RollRecord.log("resolution", "specialty-attack", {
        source: context.specialtySource ?? attackContext.specialtySource,
        actor: attacker?.name,
      });
    }
    // M20 strafing: the spray is ONE roll; each target gets an even share of its successes
    // (any left over go to the targets in the order they were picked).
    const strafe = context.strafe ?? null;
    let attackRoll = strafe?.shared?.roll ?? null;
    if (!attackRoll) {
      attackRoll = await WodDicePool.roll({
        ...attackContext,
        specialty: attackSpecialty,
        rollType: "attack",
        actor: attacker,
        target,
        label: `${context.maneuverLabel ?? attackContext.weaponName ?? "Attack"} — attack`,
        effectsApplied, // Step 1c already added self + opponent modifiers
      });
      if (strafe?.shared) strafe.shared.roll = attackRoll;
    }

    if (attackRoll.botch) {
      return CombatResolver.#botchResult(attackRoll);
    }

    let strafeInfo = null;
    if (strafe) {
      const share = strafeShare(attackRoll.successes, strafe.count, strafe.index);
      strafeInfo = { share, total: attackRoll.successes, targets: strafe.count };
      attackRoll = { ...attackRoll, successes: share, strafeTotal: attackRoll.successes };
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
      return { ...CombatResolver.#missResult(attackRoll, defenseRoll, reboundAvailable, reboundExcessSuccesses), strafe: strafeInfo,
        shieldNote: shieldNotes.length ? shieldNotes.join("; ") : null };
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
        // Location reliquary: the grapple / hold connects with nothing it can take hold of
        targetImmune: SoakCalculator.isImmune(snapshots.target, context),
        log: [`${context.maneuverId} — contact (${net} net successes), no damage`],
      };
    }

    // STORY 11-2: Dodge-damage bonus exception (Thunder/Typhoon Kick)
    // When dodgeDoesNotReduceDamageBonus is true AND defense was a dodge,
    // use full attack successes for damage bonus instead of net successes.
    // Dodge still determines hit/miss (net > 0 = hit), but damage bonus is undiminished.
    let damageBonus = net;
    const isDodge = context.defenseType === "dodge" || context.defenseType === "desperate-defense"
      || context.preResolvedDefense?.actionId === "dodge"
      || context.preResolvedDefense?.actionId === "desperate-defense";
    if (context.dodgeDoesNotReduceDamageBonus && isDodge && attackRoll?.successes > 0) {
      damageBonus = attackRoll.successes;
      RollRecord.log("effect", "dodge-damage-exception", {
        attackerName: attacker?.name, maneuverId: context.maneuverId,
        attackSuccesses: attackRoll.successes, netSuccesses: net,
        damageBonus, reason: "Dodge does not reduce damage bonus for this maneuver",
      });
    }

    // STORY-13.9: M20 tasers / sprays — the weapon's damage only, successes add nothing
    if (context.noSuccessDamage) damageBonus = 0;

    if (WodSettings.swiftMode) {
      // Swift mode: no damage roll — damageBonus + weapon rating directly
      rawDamage = Math.max(0, damageBonus + weaponRating + (context.rollAdjust?.damage?.dice ?? 0));
    } else {
      // Approved roll adjustments: the damage roll
      const dmg = adjustRoll(weaponRating + damageBonus, 6, context.rollAdjust?.damage);
      const dmgSteps = newSteps();
      explain(dmgSteps, "pool", weaponRating, context.weaponName ? `${context.weaponName} damage` : "weapon / Strength damage");
      stepAdd(dmgSteps, "pool", context.noSuccessDamage ? "successes add nothing (this weapon)" : (damageBonus === net ? "extra successes" : "attack successes (dodge doesn't reduce)"), damageBonus);
      explain(dmgSteps, "difficulty", 6, "damage (M20)");
      const dmgWhy = (context.rollAdjust?.damage?.reasons ?? []).join(", ") || "approved adjustment";
      stepAdd(dmgSteps, "pool", dmgWhy, dmg.pool - (weaponRating + damageBonus));
      stepAdd(dmgSteps, "difficulty", dmgWhy, dmg.difficulty - 6);
      damageRoll = await WodDicePool.roll({
        rollType: "damage",
        actor: attacker,
        target,
        label: `${context.maneuverLabel ?? context.weaponName ?? "Attack"} — damage`,
        pool: dmg.pool,
        difficulty: dmg.difficulty,
        steps: dmgSteps,
      });
      rawDamage = damageRoll.successes;
    }

    // Step 6: Soak
    const damageType = context.damageType ?? "B";
    const soakCtx = SoakCalculator.build(snapshots.target, damageType, context);
    let soakRoll = null;
    let netDamage = rawDamage;

    if (soakCtx.immune) {
      // Location reliquary hit by anything but mass damage: no harm at all
      netDamage = 0;
      RollRecord.log("effect", "reliquary-immune", { targetName: target?.name, rawDamage });
    } else if (soakCtx.canSoak && soakCtx.autoSoak !== undefined) {
      // Perfect reliquary: permanent Willpower comes off the damage, no roll, down to 0
      const auto = Math.max(0, soakCtx.autoSoak + (context.rollAdjust?.soak?.dice ?? 0));
      netDamage = Math.max(0, rawDamage - auto);
    } else if (soakCtx.canSoak) {
      if (WodSettings.swiftMode && soakCtx.static !== null) {
        // Swift soak: static math
        // Approved soak dice adjustments count as static soak here
        const soakAdj = context.rollAdjust?.soak?.dice ?? 0;
        if (rawDamage <= soakCtx.hardened + soakAdj) {
          netDamage = 0;
        } else {
          netDamage = Math.max(1, rawDamage - Math.max(0, soakCtx.static + soakAdj));
        }
      } else if (soakCtx.pool + (context.rollAdjust?.soak?.dice ?? 0) > 0) {
        // Approved roll adjustments: the soak roll
        const soak = adjustRoll(soakCtx.pool, soakCtx.difficulty, context.rollAdjust?.soak);
        const soakSteps = newSteps();
        explain(soakSteps, "pool", soakCtx.pool, (soakCtx.source ?? []).join(" + ") || "soak");
        explain(soakSteps, "difficulty", soakCtx.difficulty, "soak");
        const soakWhy = (context.rollAdjust?.soak?.reasons ?? []).join(", ") || "approved adjustment";
        stepAdd(soakSteps, "pool", soakWhy, soak.pool - soakCtx.pool);
        stepAdd(soakSteps, "difficulty", soakWhy, soak.difficulty - soakCtx.difficulty);
        soakRoll = await WodDicePool.roll({
          rollType: "soak",
          actor: target,
          label: `Soak ${damageType === "A" ? "aggravated" : damageType === "L" ? "lethal" : "bashing"}`,
          pool: soak.pool,
          difficulty: soak.difficulty,
          steps: soakSteps,
        });
        netDamage = Math.max(0, rawDamage - soakRoll.successes);
      }
    }

    // M20 shields vs projectiles (bottles, rocks, bullets): when the shield is actively used to
    // ward them off (Shield Block defense), it acts as armor, taking one success off the blow
    // per level of its Rating. Not against explosions / area damage.
    const shieldBlocking = context.preResolvedDefense?.actionId === "shield-block";
    if (shieldBlocking && shieldFacing && targetShield.rating > 0 && netDamage > 0 && !soakCtx.immune
        && context.attackType === "ranged" && !context.isAoE && !context.massDamage
        && (damageType !== "A" || targetShield.soaksAggravated)) {
      const stopped = Math.min(netDamage, targetShield.rating);
      netDamage -= stopped;
      shieldNotes.push(`${targetShield.name}: stopped ${stopped} damage`);
      RollRecord.log("effect", "shield-projectile", {
        targetName: target?.name, shield: targetShield.name, rating: targetShield.rating, stopped,
      });
    }

    // STORY 11-3: Iron Shirt minimum damage clause
    // If Do practitioner soaks all bashing but raw damage exceeded Stamina, take at least 1 level.
    const targetStamina = snapshots.target.system?.attributes?.stamina ?? 0;
    const targetDo = snapshots.target.system?.abilities?.do ?? 0;
    if (netDamage === 0 && rawDamage > targetStamina && damageType === "B" && targetDo >= 2
        && !soakCtx.immune && soakCtx.autoSoak === undefined) {
      netDamage = 1;
      RollRecord.log("effect", "iron-shirt-minimum-damage", {
        targetName: target?.name, rawDamage, stamina: targetStamina, doDots: targetDo,
        reason: "Iron Shirt: always take at least 1 level if damage exceeds Stamina",
      });
    }

    // Step 7: Apply damage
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
      soakNote: (soakCtx.immune || soakCtx.autoSoak !== undefined) ? soakCtx.source?.[0] ?? null : null,
      shieldNote: shieldNotes.length ? shieldNotes.join("; ") : null,
      // Hit something only mass damage can harm (location reliquary): no harm, and no
      // maneuver effects on it either (resolveAction checks this)
      targetImmune: soakCtx.immune === true,
      netSuccesses: net,
      netDamage,
      damageType,
      isSwiftMode: WodSettings.swiftMode,
      healthUpdate,
      wasStunned: healthUpdate?.wasStunned ?? false,
      reboundAvailable,
      reboundExcessSuccesses,
      defenseSucceeded: defenseRoll && defenseRoll.successes > 0,
      modifiers: attackContext.appliedModifiers ?? [], // effects folded into the attack (Step 1c)
      strafe: strafeInfo,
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
    const defSteps = newSteps(declaration.steps ?? null);
    const defName = declaration.label ?? declaration.actionId ?? "defense";
    explain(defSteps, "pool", declaration.pool, defName);
    explain(defSteps, "difficulty", difficulty, defName);
    if ((context.targetNumOpponents ?? 1) > 1) {
      const before = difficulty + Math.min(4, context.targetNumOpponents);
      difficulty += Math.min(4, context.targetNumOpponents);
      difficulty = Math.max(3, Math.min(10, difficulty));
      stepAdd(defSteps, "difficulty", `multiple opponents (${context.targetNumOpponents})`, Math.min(4, context.targetNumOpponents));
      stepClamp(defSteps, "difficulty", before, difficulty);
    }

    // Approved roll adjustments: the defense roll
    const defAdj = adjustRoll(declaration.pool, difficulty, context.rollAdjust?.defense);
    const defWhy = (context.rollAdjust?.defense?.reasons ?? []).join(", ") || "approved adjustment";
    stepAdd(defSteps, "pool", defWhy, defAdj.pool - declaration.pool);
    stepAdd(defSteps, "difficulty", defWhy, defAdj.difficulty - difficulty);

    // Pass specialty from defense declaration (AC5: attack/defense only, not damage/soak)
    const defenseSpecialty = declaration.specialty ?? false;
    if (defenseSpecialty) {
      RollRecord.log("resolution", "specialty-defense", {
        source: declaration.specialtySource,
        actor: target?.name,
      });
    }

    return WodDicePool.roll({
      pool: defAdj.pool,
      difficulty: defAdj.difficulty,
      specialty: defenseSpecialty,
      rollType: "defense",
      actor: target,
      label: `${defName} — defense`,
      steps: defSteps,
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
