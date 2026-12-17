import { CombatSnapshot } from "../combat-snapshot.js";
import { ParadoxTracker } from "./paradox-tracker.js";
import { newSteps, stepBase, stepAdd, stepClamp, replay } from "../../record/roll-steps.js";
import { paradoxFor, afterCountermagick, divideSuccesses, highestSphere } from "./cast-effect.js";

/**
 * SpellResolver — Handles Mage/Technocrat cast-effect modes.
 * Four methods: resolveEffect (utility), resolveViolenceAsFocus, resolveViolenceEnhancesMagick, resolveMagickEnhancesViolence.
 *
 * ADR-017: SpellResolver does NOT classify effects. config.vulgarity arrives pre-set from WodPreRollDialog.
 * ADR-019: Casting pool from snapshot.capabilities.aretePool, not actor.type check.
 * R09: Successful vulgar = +1 Paradox regardless of witnesses. Witnesses only affect botch amounts.
 */
export class SpellResolver {

  /** PROP-013: how an Arete roll's pool and difficulty are built (mirrors the code below). */
  static areteSteps(aretePool, config = {}, diffReduction = 0) {
    const steps = newSteps();
    stepBase(steps, "pool", "Arete / Enlightenment", aretePool);
    if (config.isRote) stepAdd(steps, "pool", "rote", 1);
    stepBase(steps, "difficulty", config.difficultyLabel ?? "cast difficulty (cast window / GM)", config.difficulty ?? 6);
    stepAdd(steps, "difficulty", "violence enhances magick", -diffReduction);
    if (config.isFastCast && !config.isWeaponInstrument) stepAdd(steps, "difficulty", "fast casting", 1);
    const before = replay(steps, "difficulty");
    stepClamp(steps, "difficulty", before, Math.max(3, Math.min(10, before)));
    return steps;
  }

  /**
   * Resolve a non-combat / utility Effect (Arete roll only, no target).
   * @param {Actor} caster
   * @param {Object} config - { spheres, vulgarity, difficulty, isFastCast, isWeaponInstrument, isRote, ... }
   * @returns {Promise<SpellResult>}
   */
  static async resolveEffect(caster, config) {
    const snapshot = CombatSnapshot.from(caster);
    const aretePool = snapshot.capabilities.aretePool;

    // PROP-009: a cast declared through the palette arrives with its difficulty already built
    // (Sphere + classification + modifiers, R02–R04) and its steps; older callers pass the base
    // difficulty and the fast-cast flag.
    let difficulty;
    let steps;
    if (config.castDifficulty != null) {
      difficulty = Math.max(3, Math.min(10, Number(config.castDifficulty) || 6));
      steps = [...(config.steps ?? []).filter((st) => st.on === "difficulty"), ...SpellResolver.areteSteps(aretePool, config, 0).filter((st) => st.on === "pool")];
    } else {
      difficulty = config.difficulty ?? 6;
      if (config.isFastCast && !config.isWeaponInstrument) difficulty += 1;
      difficulty = Math.max(3, Math.min(10, difficulty));
      steps = SpellResolver.areteSteps(aretePool, config, 0);
    }

    const pool = config.pool ?? (aretePool + (config.isRote ? 1 : 0));
    // R07: 1 Willpower = 1 automatic success (never cancelled by 1s)
    const extraModifiers = config.willpowerSpent ? [{ type: "willpower", value: 1, label: "Willpower" }] : [];

    const areteRoll = await WodDicePool.roll({
      rollType: "arete",
      label: `Arete — ${config.effectName ?? config.name ?? "magick"}`,
      steps,
      actor: caster,
      target: config.target ?? null,
      pool,
      difficulty,
      extraModifiers,
    });

    // R08: the target's countermagick successes come off
    const rolled = areteRoll?.successes ?? 0;
    const countered = Math.max(0, Number(config.countered) || 0);
    const botch = !!areteRoll?.botch;
    // K-4: continuing a partial success — the successes already gathered count (not on a botch)
    const successes = afterCountermagick(rolled, countered) + (botch ? 0 : Math.max(0, Number(config.carried) || 0));
    // Table 9 / R10: the successes the Effect needs; extra ones buy targets / duration
    const needed = Math.max(1, Number(config.needed) || 1);
    const division = divideSuccesses({ successes, needed, targets: config.targetCount ?? 1, extraDuration: config.extraDuration ?? 0 });
    const success = !botch && division.ok;

    // Paradox (R09): a vulgar Effect costs it whether it succeeds or fails; a botch costs more
    // (a ritual roll: the caller charges it once, when the ritual ends — M20 pp.539–540)
    const paradoxResult = config.deferParadox ? { addedAmount: 0, backlashTriggered: false }
      : await SpellResolver.#accumulateParadox(caster, config, areteRoll, success);

    return {
      areteRoll,
      attackRoll: null,
      soakRoll: null,
      success,
      botch,
      rolledSuccesses: rolled,
      countered,
      successes,
      needed,
      division,
      paradoxAdded: paradoxResult.addedAmount,
      paradoxGained: paradoxResult.addedAmount,
      backlashTriggered: paradoxResult.backlashTriggered,
      damageApplied: 0,
      damageType: SpellResolver.#resolveDamageType(config),
      log: [],
    };
  }

  /**
   * Violence as Focus: Attack + Arete, both must succeed, one action.
   */
  static async resolveViolenceAsFocus(caster, target, config) {
    const snapshot = CombatSnapshot.from(caster);
    const aretePool = snapshot.capabilities.aretePool;

    // Attack roll
    const attackRoll = await WodDicePool.roll({
      rollType: "attack",
      actor: caster,
      pool: config.attackPool ?? 0,
      difficulty: config.attackDifficulty ?? 6,
    });

    // Arete roll
    let areteDiff = config.difficulty ?? 6;
    if (config.isFastCast && !config.isWeaponInstrument) areteDiff += 1;
    areteDiff = Math.max(3, Math.min(10, areteDiff));

    const areteRoll = await WodDicePool.roll({
      rollType: "arete",
      label: `Arete — ${config.effectName ?? config.name ?? "magick"}`,
      steps: SpellResolver.areteSteps(aretePool, config, 0),
      actor: caster,
      pool: aretePool + (config.isRote ? 1 : 0),
      difficulty: areteDiff,
    });

    // Both must succeed
    const bothSucceed = attackRoll.successes > 0 && areteRoll.successes > 0;

    const paradoxResult = await SpellResolver.#accumulateParadox(caster, config, areteRoll);

    return {
      areteRoll,
      attackRoll,
      soakRoll: null,
      paradoxAdded: paradoxResult.addedAmount,
      backlashTriggered: paradoxResult.backlashTriggered,
      damageApplied: 0, // caller handles damage if both succeed
      bothSucceed,
      damageType: SpellResolver.#resolveDamageType(config),
      log: [],
    };
  }

  /**
   * Violence Enhances Magick: Attack first → each net success reduces Arete diff by 1 (max −3).
   */
  static async resolveViolenceEnhancesMagick(caster, target, config) {
    const snapshot = CombatSnapshot.from(caster);
    const aretePool = snapshot.capabilities.aretePool;

    // Attack roll first
    const attackRoll = await WodDicePool.roll({
      rollType: "attack",
      actor: caster,
      pool: config.attackPool ?? 0,
      difficulty: config.attackDifficulty ?? 6,
    });

    // Each attack success reduces Arete difficulty (max −3)
    const diffReduction = Math.min(3, attackRoll.successes);
    let areteDiff = (config.difficulty ?? 6) - diffReduction;
    if (config.isFastCast && !config.isWeaponInstrument) areteDiff += 1;
    areteDiff = Math.max(3, Math.min(10, areteDiff));

    const areteRoll = await WodDicePool.roll({
      rollType: "arete",
      label: `Arete — ${config.effectName ?? config.name ?? "magick"}`,
      steps: SpellResolver.areteSteps(aretePool, config, diffReduction),
      actor: caster,
      pool: aretePool + (config.isRote ? 1 : 0),
      difficulty: areteDiff,
    });

    const paradoxResult = await SpellResolver.#accumulateParadox(caster, config, areteRoll);

    return {
      areteRoll,
      attackRoll,
      soakRoll: null,
      paradoxAdded: paradoxResult.addedAmount,
      backlashTriggered: paradoxResult.backlashTriggered,
      damageApplied: 0,
      diffReduction,
      damageType: SpellResolver.#resolveDamageType(config),
      log: [],
    };
  }

  /**
   * Magick Enhances Violence: Arete first → each success reduces attack diff by 1 (max −3).
   */
  static async resolveMagickEnhancesViolence(caster, target, config) {
    const snapshot = CombatSnapshot.from(caster);
    const aretePool = snapshot.capabilities.aretePool;

    // Arete roll first
    let areteDiff = config.difficulty ?? 6;
    if (config.isFastCast && !config.isWeaponInstrument) areteDiff += 1;
    areteDiff = Math.max(3, Math.min(10, areteDiff));

    const areteRoll = await WodDicePool.roll({
      rollType: "arete",
      label: `Arete — ${config.effectName ?? config.name ?? "magick"}`,
      steps: SpellResolver.areteSteps(aretePool, config, 0),
      actor: caster,
      pool: aretePool + (config.isRote ? 1 : 0),
      difficulty: areteDiff,
    });

    // Each Arete success reduces attack difficulty (max −3)
    const diffReduction = Math.min(3, areteRoll.successes);
    const attackDiff = Math.max(3, (config.attackDifficulty ?? 6) - diffReduction);

    const attackRoll = await WodDicePool.roll({
      rollType: "attack",
      actor: caster,
      pool: config.attackPool ?? 0,
      difficulty: attackDiff,
    });

    const paradoxResult = await SpellResolver.#accumulateParadox(caster, config, areteRoll);

    return {
      areteRoll,
      attackRoll,
      soakRoll: null,
      paradoxAdded: paradoxResult.addedAmount,
      backlashTriggered: paradoxResult.backlashTriggered,
      damageApplied: 0,
      diffReduction,
      damageType: SpellResolver.#resolveDamageType(config),
      log: [],
    };
  }

  // --- Private helpers ---

  /**
   * Accumulate Paradox based on vulgarity and roll result.
   * R09: Successful vulgar = +1, coincidental = 0. Witnesses only affect botch amounts.
   */
  static async #accumulateParadox(caster, config, areteRoll, success = (areteRoll?.successes ?? 0) > 0) {
    const vulgarity = config.vulgarity || "coincidental";
    const legacy = Array.isArray(config.spheres) ? Object.fromEntries(config.spheres.map((k) => [k, 0])) : (config.spheres ?? {});
    const highest = config.highest ?? highestSphere(config.sphereLevels ?? legacy).level;
    const botch = !!areteRoll?.botch;
    const amount = paradoxFor({ vulgarity, success, botch, highest,
      rule: config.paradoxRule ?? null, min: config.paradoxMin ?? null });
    if (amount <= 0) return { addedAmount: 0, backlashTriggered: false };
    const source = botch ? `botch-${vulgarity}` : (config.paradoxRule === "ward" ? "ward" : "vulgar-cast");
    // HDYDT p.98: a ward's Paradox goes onto the Wheel without a backlash, unless the casting botched
    return ParadoxTracker.accumulate(caster, amount, source, { noBacklash: config.paradoxRule === "ward" && !botch });
  }

  /**
   * Auto-resolve damage type from spheres and config.
   */
  static #resolveDamageType(config) {
    if (config.damageType) return config.damageType; // already set
    const spheres = config.spheres ?? [];
    if (spheres.includes("Forces") && spheres.some(s => ["fire", "electricity"].includes(s))) return "A";
    if (config.quintessenceSpent >= 1 && spheres.includes("Prime")) return "A";
    if (spheres.includes("Mind")) return "B";
    return "L";
  }
}
