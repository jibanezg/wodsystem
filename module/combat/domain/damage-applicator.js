import { WOD_HOOKS, WodHooks } from "../../hooks/wod-hooks.js";

/**
 * DamageApplicator — Writes damage to actor health track.
 * Single batched actor.update() per call. Emits DAMAGE_APPLIED hook after.
 *
 * Health track schema (template.json):
 *   system.miscellaneous.health.levels[0..6]
 *     { index, name, penalty, damageType (null|"B"|"L"|"A"), marked (boolean) }
 *   system.miscellaneous.health.derived
 *     { currentPenalty, totalDamage, bashingDamage, lethalDamage, aggravatedDamage, isIncapacitated }
 *
 * R05: Damage fills from Bruised (0) → Incapacitated (6)
 * R08: Bashing overflow at Incapacitated converts existing bashing to lethal
 * R08: Lethal overflow at Incapacitated = death
 * R18: Stun when netDamage >= Stamina
 */
export class DamageApplicator {
  /**
   * Apply damage to a target actor.
   * @param {Actor} target — live actor document (NOT snapshot)
   * @param {number} netDamage — damage successes after soak
   * @param {"B"|"L"|"A"} damageType
   * @param {number} stamina — target's Stamina (for stun detection)
   * @param {Object} [context={}] — { koIntent, skipSoak, ... }
   * @returns {Promise<HealthUpdateResult>}
   */
  static async apply(target, netDamage, damageType, stamina = 0, context = {}) {
    if (netDamage <= 0) {
      return DamageApplicator.#noDamageResult(target.id, damageType);
    }

    const health = target.system?.miscellaneous?.health;
    if (!health?.levels) {
      return DamageApplicator.#noDamageResult(target.id, damageType);
    }

    // Deep clone levels to compute new state
    // Normalize any existing short codes (B/L/A) to full names (bashing/lethal/aggravated)
    const TYPE_MAP = { B: "bashing", L: "lethal", A: "aggravated" };
    const levels = health.levels.map(l => ({
      ...l,
      damageType: l.damageType ? (TYPE_MAP[l.damageType] ?? l.damageType) : null,
    }));
    let remaining = netDamage;
    let isDead = false;
    let wasIncapacitated = false;

    // Convert incoming short code to full name
    const storedType = TYPE_MAP[damageType] ?? damageType;

    // Fill from first unmarked level (lowest severity) upward
    for (let i = 0; i < levels.length && remaining > 0; i++) {
      if (!levels[i].marked) {
        levels[i].marked = true;
        levels[i].damageType = storedType;
        remaining--;
      }
    }

    // Check if Incapacitated (the LAST level — tracks can be longer than 7, e.g.
    // hybrids with extra Mauled levels) is now marked
    if (levels[levels.length - 1]?.marked) {
      wasIncapacitated = true;

      // Handle overflow at Incapacitated
      if (remaining > 0) {
        if (storedType === "bashing") {
          // Bashing overflow: convert lowest bashing to lethal
          for (let i = 0; i < levels.length && remaining > 0; i++) {
            if (levels[i].marked && levels[i].damageType === "bashing") {
              levels[i].damageType = "lethal";
              remaining--;
            }
          }
          // If still overflow after converting all bashing → death
          if (remaining > 0) isDead = true;
        } else {
          // Lethal/Aggravated overflow at Incapacitated = death
          isDead = true;
        }
      }
    }

    // Compute derived values
    const bashingDamage = levels.filter(l => l.marked && l.damageType === "bashing").length;
    const lethalDamage = levels.filter(l => l.marked && l.damageType === "lethal").length;
    const aggravatedDamage = levels.filter(l => l.marked && l.damageType === "aggravated").length;
    const totalDamage = bashingDamage + lethalDamage + aggravatedDamage;
    const highestMarked = levels.filter(l => l.marked).sort((a, b) => b.index - a.index)[0];
    const currentPenalty = highestMarked?.penalty ?? 0;

    // Stun detection (R18)
    const wasStunned = netDamage >= stamina && stamina > 0;

    // KO detection (R39)
    const isUnconscious = wasIncapacitated && damageType === "B"
      && context.koIntent === true;

    // Single batched write
    await target.update({
      "system.miscellaneous.health.levels": levels,
      "system.miscellaneous.health.derived": {
        currentPenalty,
        totalDamage,
        bashingDamage,
        lethalDamage,
        aggravatedDamage,
        isIncapacitated: wasIncapacitated,
      },
    });

    const result = {
      actorId: target.id,
      damageApplied: netDamage,
      damageType,
      newHealthState: { levels, derived: { currentPenalty, totalDamage, bashingDamage, lethalDamage, aggravatedDamage, isIncapacitated: wasIncapacitated } },
      wasStunned,
      stunThreshold: stamina, // R18: the blow's damage had to reach this to stun
      isDead,
      isUnconscious,
      wasIncapacitated,
    };

    await WodHooks.callSequential(WOD_HOOKS.DAMAGE_APPLIED, result);

    if (wasIncapacitated || isDead) {
      await WodHooks.callSequential(WOD_HOOKS.COMBAT_TRAUMA, result);
    }

    return result;
  }

  /**
   * Apply Essence damage to a Spirit actor.
   * Used by SpiritCombatResolver (STORY-032).
   * @param {Actor} target
   * @param {number} amount
   * @returns {Promise<{previous: number, current: number, clamped: boolean}>}
   */
  static async applyEssence(target, amount) {
    // Spirit Essence lives at system.advantages.essence.current (what the Spirit sheet
    // shows). Older code wrote a stray top-level system.essence; read it only as a fallback.
    const stored = target.system?.advantages?.essence?.current ?? target.system?.essence ?? 0;
    const previous = Number(stored) || 0;
    const current = Math.max(0, previous - amount);
    await target.update({ "system.advantages.essence.current": current });
    return { previous, current, clamped: current === 0 && previous > 0 };
  }

  /**
   * Heal lethal damage on a patient (Patch 'Em Up, R46).
   * Clears lethal levels from highest severity downward.
   * Single batched actor.update() call.
   * @param {Actor} patient — live actor document
   * @param {number} successCount — number of lethal levels to heal
   * @returns {Promise<HealthUpdateResult>}
   */
  static async patch(patient, successCount) {
    if (successCount <= 0) {
      return DamageApplicator.#noDamageResult(patient.id, "L");
    }

    const health = patient.system?.miscellaneous?.health;
    if (!health?.levels) {
      return DamageApplicator.#noDamageResult(patient.id, "L");
    }

    const TYPE_MAP = { B: "bashing", L: "lethal", A: "aggravated" };
    const levels = health.levels.map(l => ({
      ...l,
      damageType: l.damageType ? (TYPE_MAP[l.damageType] ?? l.damageType) : null,
    }));
    let healed = 0;

    // Heal lethal from highest severity (bottom) upward
    for (let i = levels.length - 1; i >= 0 && healed < successCount; i--) {
      if (levels[i].marked && levels[i].damageType === "lethal") {
        levels[i].marked = false;
        levels[i].damageType = null;
        healed++;
      }
    }

    if (healed === 0) {
      return DamageApplicator.#noDamageResult(patient.id, "L");
    }

    // Recompute derived
    const bashingDamage = levels.filter(l => l.marked && l.damageType === "bashing").length;
    const lethalDamage = levels.filter(l => l.marked && l.damageType === "lethal").length;
    const aggravatedDamage = levels.filter(l => l.marked && l.damageType === "aggravated").length;
    const totalDamage = bashingDamage + lethalDamage + aggravatedDamage;
    const highestMarked = levels.filter(l => l.marked).sort((a, b) => b.index - a.index)[0];
    const currentPenalty = highestMarked?.penalty ?? 0;
    const isIncapacitated = levels[levels.length - 1]?.marked ?? false;

    await patient.update({
      "system.miscellaneous.health.levels": levels,
      "system.miscellaneous.health.derived": {
        currentPenalty,
        totalDamage,
        bashingDamage,
        lethalDamage,
        aggravatedDamage,
        isIncapacitated,
      },
    });

    return {
      actorId: patient.id,
      damageApplied: -healed,
      damageType: "L",
      newHealthState: { levels, derived: { currentPenalty, totalDamage, bashingDamage, lethalDamage, aggravatedDamage, isIncapacitated } },
      wasStunned: false,
      isDead: false,
      isUnconscious: false,
      wasIncapacitated: false,
      levelsHealed: healed,
    };
  }

  static #noDamageResult(actorId, damageType) {
    return {
      actorId,
      damageApplied: 0,
      damageType,
      newHealthState: null,
      wasStunned: false,
      isDead: false,
      isUnconscious: false,
      wasIncapacitated: false,
    };
  }
}
