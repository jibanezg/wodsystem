/**
 * Area attacks — M20 explosions (STORY-13.7; user decisions 2026-12-11).
 *
 *  1. The attack roll puts the blast where it's aimed: a hit centres it on the target.
 *     A miss still goes off; the GM places it (default: next to the target) or rules it lands
 *     where it harms no one.
 *  2. One Blast Power roll: power dice (difficulty 6 for concussion, 4 for fire — M20 p. 437).
 *     Each success is one health level.
 *  3. Everyone within the Blast Area takes the full successes; each yard beyond it takes one
 *     success off (the area's falloff). Blast Area is in 10-foot increments (M20 Explosives).
 *  4. Each victim soaks normally (armor counts; reliquaries are hit — area damage).
 * No defense roll against the blast itself (the target's declared dodge / parry is not spent on
 * it). M20's protections — cover, going prone, dodging the blast — are left to the GM for now.
 *
 * Code review 2026-12-12: defeated combatants are left out (user decision 3a); an area with no
 * blast dice (gas, tear gas) catches everyone inside it for its statuses; GM-approved damage /
 * soak adjustments apply to the blast roll / the target's soak; falloff 0 = nobody outside the
 * area is hit. Every area is a burst around where it lands (user decision 1a).
 *
 * Domain only: rolls go through WodDicePool (global), health writes through DamageApplicator.
 */
import { CombatSnapshot } from "../combat-snapshot.js";
import { SoakCalculator } from "./soak-calculator.js";
import { DamageApplicator } from "./damage-applicator.js";
import { adjustRoll } from "./combat-roll-adjustments.js";
import { RollRecord } from "../../record/roll-record.js";

/**
 * Blast Area → radius in yards. M20 explosives are in 10-foot increments; an item may say its
 * size is in metres or yards instead (`sizeUnit`: "m" — Tear Gas Rounds' two-metre cloud — / "yd").
 */
export function blastRadiusYards(size, unit = null) {
  const n = Number(size) || 0;
  if (unit === "m") return n * 1.0936;
  if (unit === "yd" || unit === "yards") return n;
  return (n * 10) / 3;
}

/** Blast roll difficulty: 4 for balls of fire, 6 for concussion (M20). */
export const blastDifficulty = (area) => (area?.fire ? 4 : 6);

/**
 * Successes a victim at this distance from the centre takes: full inside the area, minus the
 * falloff for each whole yard beyond it. Unknown distance (no scene) = only the centre is hit.
 */
export function blastSuccessesAt(successes, distanceYards, area) {
  const full = Math.max(0, Number(successes) || 0);
  if (distanceYards === 0) return full;
  if (distanceYards == null || !Number.isFinite(distanceYards)) return 0;
  const beyond = Math.max(0, Math.ceil(distanceYards - blastRadiusYards(area?.size, area?.sizeUnit ?? null) - 1e-9));
  if (beyond === 0) return full;
  const falloff = Number(area?.falloff ?? 1);
  // No falloff: the blast stops at the edge of its area (not "everyone, everywhere")
  if (!(falloff > 0)) return 0;
  return Math.max(0, full - beyond * falloff);
}

/** Is this combatant out of the fight (defeated)? They're not caught by blasts. */
export const isOutOfFight = (c) => !!(c?.isDefeated ?? c?.defeated);

/**
 * Soak, then take, `levels` of damage (blast victims, lingering damage — STORY-13.9): the
 * victim's normal soak (armor; reliquaries), damage through DamageApplicator.
 * @returns {Promise<{ soakRoll, soaked, netDamage, healthUpdate }>}
 */
export async function soakAndApply(actor, levels, damageType, soakContext = {}, soakAdjust = null) {
  const snap = CombatSnapshot.from(actor);
  const soakCtx = SoakCalculator.build(snap, damageType, soakContext);
  let soakRoll = null;
  let netDamage = levels;
  const extra = Number(soakAdjust?.dice) || 0; // GM-approved soak adjustment (the target's)
  if (soakCtx.canSoak && soakCtx.autoSoak !== undefined) {
    netDamage = Math.max(0, levels - Math.max(0, soakCtx.autoSoak + extra));
  } else if (soakCtx.canSoak && soakCtx.static != null) {
    netDamage = Math.max(0, levels - Math.max(0, soakCtx.static + extra)); // Swift mode
  } else if (soakCtx.canSoak && soakCtx.pool + extra > 0) {
    const soak = adjustRoll(soakCtx.pool, soakCtx.difficulty, soakAdjust);
    soakRoll = await WodDicePool.roll({ rollType: "soak", actor, pool: soak.pool, difficulty: soak.difficulty });
    netDamage = Math.max(0, levels - (soakRoll?.successes ?? 0));
  }
  const stamina = snap.system?.attributes?.stamina ?? 0;
  const healthUpdate = netDamage > 0 ? await DamageApplicator.apply(actor, netDamage, damageType, stamina, soakContext) : null;
  return { soakRoll, soaked: levels - netDamage, netDamage, healthUpdate };
}

export class AreaAttack {
  /**
   * Resolve an area attack.
   * @param {Object} args
   * @param {Actor} args.attacker
   * @param {Object} args.centerCombatant — the target's combatant (where a hit lands)
   * @param {Object} args.context — attack context (pool, difficulty, area, damageType, rollAdjust...)
   * @param {Array} args.combatants — every combatant in the fight (victims are picked from these)
   * @param {(a, b) => number|null} args.measure — yards between two combatants
   * @param {(candidates, target) => Promise<Object|null>} args.chooseStray — GM places a missed blast
   * @returns {Promise<Object>} result for the round summary
   */
  static async resolve({ attacker, centerCombatant, context, combatants = [], measure, chooseStray }) {
    const area = context.area ?? { size: context.blastArea ?? 0, power: context.blastPower ?? 0, falloff: 1, fire: false };
    const damageType = context.damageType ?? "L";

    // 1. Attack roll: where does it land? Same modifiers as any attack (wounds, effects, the
    //    target's effects on attackers, flanking / high ground), then approved adjustments.
    let pool = context.poolOverride ?? context.pool ?? 0;
    let difficulty = context.difficultyOverride ?? context.difficulty ?? 6;
    const effects = game.wod?.effects;
    let modifiers = [];
    if (effects) {
      const rollCtx = { ...context, rollType: "attack" };
      modifiers = [
        ...(effects.getModifiers?.(CombatSnapshot.from(attacker), rollCtx) ?? []),
        ...(centerCombatant?.actor ? effects.getOpponentModifiers?.(CombatSnapshot.from(centerCombatant.actor), rollCtx) ?? [] : []),
      ];
      for (const m of modifiers) {
        if (m.type === "dice") pool += m.value;
        else if (m.type === "difficulty") difficulty += m.value;
      }
    }
    for (const m of context.spatialModifiers ?? []) {
      if (m.modifier?.key === "system.modifiers.difficulty") difficulty += m.modifier.value;
    }
    const atk = adjustRoll(pool, difficulty, context.rollAdjust?.attack);
    const attackRoll = await WodDicePool.roll({
      rollType: "attack", actor: attacker, pool: Math.max(1, atk.pool), difficulty: Math.max(3, Math.min(10, atk.difficulty)),
      label: context.weaponName, specialty: context.specialty ?? false, effectsApplied: !!effects,
    });
    const hit = !attackRoll?.botch && (attackRoll?.successes ?? 0) > 0;
    const inFight = combatants.filter(c => c?.actor && !isOutOfFight(c));
    let center = hit ? centerCombatant : null;
    let stray = false;
    if (!hit) {
      stray = true;
      center = typeof chooseStray === "function" ? await chooseStray(inFight, centerCombatant) : centerCombatant;
    }

    const base = {
      actionId: context.actionId ?? "attack-ranged",
      area: true,
      attackRoll,
      netSuccesses: attackRoll?.successes ?? 0,
      stray,
      damageType,
      areaVictims: [],
      netDamage: 0,
      modifiers,
    };
    if (!center) {
      RollRecord.log("resolution", "area-no-one", { attacker: attacker?.name, stray });
      return { ...base, blastCenter: null };
    }

    const distanceTo = (c) => (c === center || c?.id === center?.id ? 0 : measure?.(center, c) ?? null);

    // 2. Blast Power roll (with the GM's approved damage adjustment)
    const power = Math.max(0, Number(area.power) || 0);
    const blast = adjustRoll(power, blastDifficulty(area), context.rollAdjust?.damage);
    const blastRoll = power > 0 && blast.pool > 0 ? await WodDicePool.roll({
      rollType: "blast", actor: attacker, pool: blast.pool, difficulty: blast.difficulty,
      label: `Blast — ${context.weaponName ?? "explosion"}`,
    }) : null;
    if (!blastRoll) {
      // A gas grenade / tear gas round: no blast dice, but everyone inside the area is caught
      // (its statuses — STORY-13.9 — land on them). Their "successes": the attack's on a hit,
      // 1 when it went astray.
      const caught = inFight
        .map(c => ({ c, distance: distanceTo(c) }))
        .filter(({ distance }) => blastSuccessesAt(1, distance, { ...area, falloff: 0 }) > 0)
        .map(({ c, distance }) => ({ combatantId: c.id, name: c.name ?? c.actor.name, distance, levels: 0,
          successes: hit ? Math.max(1, attackRoll?.successes ?? 1) : 1, soaked: 0, netDamage: 0, caught: true }));
      RollRecord.log("resolution", "area-no-blast", { attacker: attacker?.name, center: center?.name, caught: caught.map(v => v.name) });
      return { ...base, blastCenter: center?.name ?? null, noBlast: true, areaVictims: caught };
    }
    const successes = blastRoll?.successes ?? 0;

    // 3. Everyone in reach (not the defeated)
    const victims = [];
    for (const c of inFight) {
      const actor = c.actor;
      const distance = distanceTo(c);
      const levels = blastSuccessesAt(successes, distance, area);
      if (levels <= 0) continue;

      // 4. Soak, then damage — the target's soak with the GM's approved soak adjustment
      const isTarget = c === centerCombatant || (c?.id != null && c.id === centerCombatant?.id);
      const { soakRoll, soaked, netDamage, healthUpdate } = await soakAndApply(actor, levels, damageType, { isAoE: true },
        isTarget ? context.rollAdjust?.soak : null);
      victims.push({
        combatantId: c.id, name: c.name ?? actor.name, distance, levels, successes: levels, soakRoll,
        soaked, netDamage, healthUpdate, isTarget,
      });
    }
    RollRecord.log("resolution", "area-blast", {
      attacker: attacker?.name, center: center?.name, stray, successes,
      victims: victims.map(v => `${v.name}: ${v.netDamage}`),
    });

    const main = victims.find(v => v.isTarget) ?? null;
    return {
      ...base,
      blastCenter: center?.name ?? null,
      blastRoll,
      damageRoll: blastRoll,
      soakRoll: main?.soakRoll ?? null,
      netDamage: main?.netDamage ?? 0,
      healthUpdate: main?.healthUpdate ?? null,
      areaVictims: victims,
    };
  }
}
