import { CombatSnapshot } from "../combat-snapshot.js";
import { DamageApplicator } from "./damage-applicator.js";
import { SoakCalculator } from "./soak-calculator.js";
import { WOD_HOOKS, WodHooks } from "../../hooks/wod-hooks.js";

/**
 * SpiritCombatResolver — Handles Spirit-vs-Spirit and Mage-vs-Spirit combat.
 * Distinct from CombatResolver: spirits use Willpower/Rage pools, Essence-as-HP.
 *
 * ADR-019: All gates use snapshot.capabilities, never actor.type
 * ADR-022: Effect modifiers applied via pipeline
 * R15: Spirit Combat rules
 */
export class SpiritCombatResolver {

  /**
   * @param {Actor} attacker
   * @param {Actor} target
   * @param {Object} context - { abilityConfig, attackCannotBeDodged, spiritSplitPool, ... }
   * @returns {Promise<SpiritResolutionResult>}
   */
  static async resolve(attacker, target, context = {}) {
    // Step 1: Snapshot
    const pair = CombatSnapshot.fromPair(attacker, target);

    // Step 2: Materialization check
    if (pair.attacker.capabilities.isMaterialized || pair.target.capabilities.isMaterialized) {
      // Materialized spirits use physical combat — caller should route to CombatResolver
      return { eligible: false, reason: "Materialized — use CombatResolver", routed: true };
    }

    // Step 3: Eligibility check
    if (pair.target.capabilities.soaksWithWillpower && !pair.attacker.capabilities.canHarmEphemeralSpirits) {
      return { eligible: false, reason: "Cannot harm ephemeral spirits" };
    }

    // Step 4: Build attack pool
    let attackPool, attackDiff;
    if (context.abilityConfig) {
      // Charm or special ability
      attackPool = context.abilityConfig.pool ?? 0;
      attackDiff = context.abilityConfig.difficulty ?? 6;
    } else if (pair.attacker.capabilities.soaksWithWillpower) {
      // Spirit attacker: Willpower, diff 6
      // Willpower lives at system.miscellaneous.willpower.permanent (NOT system.attributes)
      attackPool = SpiritCombatResolver.#getWillpower(pair.attacker);
      attackDiff = 6;
    } else {
      // Non-spirit attacker: from context
      attackPool = context.attackPool ?? pair.attacker.capabilities.aretePool ?? 0;
      attackDiff = context.attackDifficulty ?? 6;
    }

    // Step 4b: Effect modifiers (ADR-022)
    if (game.wod?.effects) {
      const selfMods = game.wod.effects.getModifiers(pair.attacker, { rollType: "attack" });
      const opponentMods = game.wod.effects.getOpponentModifiers(pair.target, { rollType: "attack" });
      for (const mod of [...selfMods, ...opponentMods]) {
        const v = Number(mod.value) || 0;
        if (mod.type === "dice") attackPool += v;
        else if (mod.type === "difficulty") attackDiff += v;
      }
    }
    attackDiff = Math.max(3, Math.min(10, attackDiff));
    attackPool = Math.max(1, attackPool);

    // Step 5: Roll attack
    const attackRoll = await WodDicePool.roll({ rollType: "attack", actor: attacker, pool: attackPool, difficulty: attackDiff, effectsApplied: !!game.wod?.effects });
    if (attackRoll.botch) {
      return SpiritCombatResolver.#botchResult(attackRoll);
    }

    // Step 6: Defense
    let defenseRoll = null;
    if (!context.attackCannotBeDodged) {
      if (pair.target.capabilities.soaksWithWillpower) {
        // Spirit dodge: Willpower, diff 6
        const dodgePool = context.spiritSplitPool?.dodge ?? SpiritCombatResolver.#getWillpower(pair.target);
        defenseRoll = await WodDicePool.roll({ rollType: "defense", actor: target, pool: dodgePool, difficulty: 6 });
      }
      // Non-spirit target defense: stub — full WodDefenseDialog in STORY-041
    }

    const net = Math.max(0, attackRoll.successes - (defenseRoll?.successes ?? 0));
    if (net === 0) {
      return { eligible: true, attackRoll, defenseRoll, damageRoll: null, soakRoll: null, netDamage: 0, damageType: "L", essenceUpdate: null, healthUpdate: null, spiritDestroyed: false, charmUsed: context.abilityConfig?.id ?? null, essenceSpent: 0, log: ["Attack dodged"] };
    }

    // Step 7: Damage roll
    let damagePool, damageType;
    if (context.abilityConfig?.damage) {
      damagePool = context.abilityConfig.damage.pool ?? 0;
      damageType = context.abilityConfig.damage.type ?? "L";
    } else if (pair.attacker.capabilities.soaksWithWillpower) {
      // Spirit: Rage, diff 6, lethal
      damagePool = pair.attacker.system.attributes?.rage ?? 0;
      damageType = "L";
    } else {
      damagePool = context.weaponRating ?? 0;
      damageType = context.damageType ?? "L";
    }

    const damageRoll = await WodDicePool.roll({ rollType: "damage", actor: attacker, pool: damagePool + net, difficulty: 6 });

    // Step 8: Soak
    let soakRoll = null;
    let soakSuccesses = 0;
    // An Earthbound's reliquary takes the hit (same rules as CombatResolver): location — no
    // harm unless mass damage; perfect — permanent Willpower off the damage; improvised — roll.
    let reliquary = null;
    if (pair.target.capabilities.reliquarySoak && !pair.target.capabilities.soaksWithWillpower) {
      reliquary = SoakCalculator.build(pair.target, damageType, context);
    }
    if (reliquary) {
      if (reliquary.immune) {
        soakSuccesses = Infinity;
      } else if (reliquary.autoSoak !== undefined) {
        soakSuccesses = reliquary.autoSoak;
      } else if (reliquary.static != null) {
        soakSuccesses = reliquary.static; // Swift mode: static soak
      } else if (reliquary.canSoak && reliquary.pool > 0) {
        soakRoll = await WodDicePool.roll({ rollType: "soak", actor: target, pool: reliquary.pool, difficulty: reliquary.difficulty });
        soakSuccesses = soakRoll.successes;
      }
    } else if (pair.target.capabilities.soaksWithWillpower) {
      // Spirit: Willpower, diff 6
      const soakPool = SpiritCombatResolver.#getWillpower(pair.target);
      soakRoll = await WodDicePool.roll({ rollType: "soak", actor: target, pool: soakPool, difficulty: 6 });
      soakSuccesses = soakRoll.successes;
    } else if (pair.target.capabilities.canSoakSpiritDamageAtDiff6) {
      // Mage with Spirit Sphere: Stamina, diff 6
      const soakPool = pair.target.system.attributes?.stamina ?? 0;
      soakRoll = await WodDicePool.roll({ rollType: "soak", actor: target, pool: soakPool, difficulty: 6 });
      soakSuccesses = soakRoll.successes;
    } else if (pair.target.capabilities.aretePool > 0) {
      // Mage without Spirit: Arete, diff 8
      soakRoll = await WodDicePool.roll({ rollType: "soak", actor: target, pool: pair.target.capabilities.aretePool, difficulty: 8 });
      soakSuccesses = soakRoll.successes;
    }
    // Mortal: no soak (soakSuccesses stays 0)

    // Step 9: Net damage
    const netDamage = Math.max(0, damageRoll.successes - soakSuccesses);

    // Step 10: Apply damage
    let essenceUpdate = null;
    let healthUpdate = null;
    let spiritDestroyed = false;

    if (netDamage > 0) {
      if (pair.target.capabilities.soaksWithWillpower) {
        // Spirit target: Essence damage
        essenceUpdate = await DamageApplicator.applyEssence(target, netDamage);
        spiritDestroyed = essenceUpdate.current === 0;
        if (spiritDestroyed) {
          await WodHooks.callSequential(WOD_HOOKS.SPIRIT_DESTROYED, { actor: target, essenceUpdate });
        }
      } else {
        // Non-spirit target: normal health
        const targetStamina = pair.target.system.attributes?.stamina ?? 0;
        healthUpdate = await DamageApplicator.apply(target, netDamage, damageType, targetStamina);
      }
    }

    return {
      eligible: true,
      attackRoll,
      defenseRoll,
      damageRoll,
      soakRoll,
      soakNote: (reliquary?.immune || reliquary?.autoSoak !== undefined) ? reliquary.source?.[0] ?? null : null,
      targetImmune: reliquary?.immune === true,
      netDamage,
      damageType,
      essenceUpdate,
      healthUpdate,
      spiritDestroyed,
      charmUsed: context.abilityConfig?.id ?? null,
      essenceSpent: context.abilityConfig?.essenceCost ?? 0,
      log: [],
    };
  }

  /** Read willpower from snapshot — lives at miscellaneous.willpower.permanent, not attributes. */
  static #getWillpower(snapshot) {
    const wp = snapshot.system?.miscellaneous?.willpower;
    if (typeof wp === "number") return wp;
    return wp?.permanent ?? wp?.temporary ?? 0;
  }

  static #botchResult(attackRoll) {
    return {
      eligible: true,
      attackRoll,
      defenseRoll: null, damageRoll: null, soakRoll: null,
      netDamage: 0, damageType: "L",
      essenceUpdate: null, healthUpdate: null,
      spiritDestroyed: false, charmUsed: null, essenceSpent: 0,
      botch: true, log: ["Spirit attack botched"],
    };
  }
}
