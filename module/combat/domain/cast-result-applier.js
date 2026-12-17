/**
 * CastResultApplier (PROP-009 Phase 1) — puts a successful cast on its targets and takes it off
 * when its time is up.
 *
 *  Help / Hinder → an Active Effect with the unified modifier keys (ADR-021), so every roll path
 *                  already counts it: system.modifiers.pool / system.modifiers.difficulty
 *  Condition     → the status effect from the library (CombatConditionApplicator)
 *  Other         → nothing (narrative: the GM applies it)
 *
 * Duration (Table 6 + Dividing Successes): 1 turn = until the end of the next round; the scene =
 * until the combat ends; longer outlasts the combat (the GM removes it later).
 * Each target keeps its timers on flags.wodsystem.castTimers.
 *
 * Effects kept running by concentration (M20 "How Many Effects Can I Use at Once?"): the caster
 * lists them on flags.wodsystem.runningEffects; they don't time out — they end when the caster
 * drops them (her own flag, so a player can) or when the combat ends. The GM side removes what
 * was dropped at the end of the round.
 */
import { CombatConditionApplicator } from "./combat-condition-applicator.js";
import { CombatSnapshot } from "../combat-snapshot.js";
import { SoakCalculator } from "./soak-calculator.js";
import { resultModifier, durationInCombat, describeResult } from "./cast-effect.js";
import { castText as tx } from "./cast-text.js";

/** Conditions a cast can put on someone (status library ids). */
export const CAST_CONDITIONS = [
  { id: "stunned", label: "Stunned" },
  { id: "blinded", label: "Blinded" },
  { id: "immobilized", label: "Immobilized" },
  { id: "knockedDown", label: "Knocked Down" },
  { id: "disarmed", label: "Disarmed" },
  { id: "vulnerability", label: "Vulnerable" },
  { id: "onFire", label: "On Fire" },
  { id: "bleeding", label: "Bleeding" },
  { id: "unconscious", label: "Unconscious" },
];

const TIMERS = "castTimers";
export const RUNNING = "runningEffects";

/** The status a marked cast carries (so the token shows it; not one of the system's conditions). */
export const CAST_MARK_STATUS = "wodCastMark";

export class CastResultApplier {
  /**
   * @param {Object} p
   * @param {Actor} p.caster
   * @param {Actor[]} p.targets — in the order chosen (only the first `division.targetsReached` are reached)
   * @param {Object} p.result — { kind, on, condition }
   * @param {Object} p.division — divideSuccesses() output (ok, targetsReached, duration, strength)
   * @param {Object} [p.combat]
   * @param {string} [p.declarationId]
   * @param {{ name?: string|null, note?: string }} [p.status] — an Effect of the player's own, marked on the
   *   targets as a status effect (Project Lead 2026-12-16: when the player ticks it) — shown on the token,
   *   gone when the Duration runs out; "Other" gets a marker with no modifiers
   * @returns {Promise<Array<{ name, applied, immune?, note }>>}
   */
  static async apply({ caster, targets = [], result = {}, division, combat = null, declarationId = null, runningId = null, area = false, status = null }) {
    const out = [];
    if (!division?.ok || !result?.kind || (result.kind === "other" && !status)) return out;
    const round = combat?.round ?? 0;
    const { rounds, endsWithCombat } = runningId ? { rounds: null, endsWithCombat: true } : durationInCombat(division.duration);
    const timerBase = {
      combatId: combat?.id ?? null,
      untilRound: rounds ? round + rounds : null,
      endsWithCombat,
      duration: division.duration,
      casterName: caster?.name ?? null,
      declarationId,
      ...(runningId ? { runningId, casterId: caster?.id ?? null } : {}),
    };
    for (const target of targets.slice(0, division.targetsReached)) {
      if (!target) continue;
      // A location reliquary (Earthbound) is only harmed by mass damage: it stops damage, nothing else
      // (Project Lead 2026-12-16) — the soak rule, so the GM's "mass damage" call still gets through
      let immune = false;
      if (result.kind === "damage") {
        try { immune = SoakCalculator.isImmune(CombatSnapshot.from(target), { isAoE: !!area }); } catch { /* partial data */ }
      }
      if (immune) {
        out.push({ name: target.name, applied: false, immune: true });
        continue;
      }
      try {
        if (result.kind === "other") {
          // the player's own Effect, marked: no modifiers, the Storyteller describes what it does
          const name = status.name || describeResult(result, division);
          const [effect] = await target.createEmbeddedDocuments("ActiveEffect", [{
            name: `${name} — ${caster?.name ?? "magick"}`,
            img: "icons/svg/aura.svg",
            description: [tx("CastBy", "Cast by {name}.", { name: caster?.name ?? "?" }), status.note ?? ""].filter(Boolean).join(" "),
            statuses: [CAST_MARK_STATUS],
            changes: [],
            flags: { wodsystem: { createdBy: "cast", castEffect: { ...timerBase, kind: "mark" } } },
          }]) ?? [];
          await CastResultApplier.#addTimer(target, { ...timerBase, kind: "effect", effectId: effect?.id ?? null });
          out.push({ name: target.name, applied: true, note: name });
        } else if (result.kind === "help" || result.kind === "hinder") {
          const mod = resultModifier(result.kind, result.on, division.strength);
          if (!mod) { out.push({ name: target.name, applied: false }); continue; }
          const label = describeResult(result, division);
          // Magick Enhances Violence: it lowers "the attack itself" (C 2194–2196) — a marker read by every
          // attack while it lasts (attackBonuses), no other roll; otherwise a modifier on every roll
          const nextAttack = result.uses === "attack"
            ? { on: mod.key.endsWith("pool") ? "dice" : "difficulty", value: mod.value }
            : null;
          const [effect] = await target.createEmbeddedDocuments("ActiveEffect", [{
            name: `${status?.name || label} — ${caster?.name ?? "magick"}`,
            img: result.kind === "help" ? "icons/svg/upgrade.svg" : "icons/svg/downgrade.svg",
            description: [tx("CastBy", "Cast by {name}.", { name: caster?.name ?? "?" }), status?.note ?? ""].filter(Boolean).join(" "),
            ...(status ? { statuses: [CAST_MARK_STATUS] } : {}), // marked: shown on the token
            changes: nextAttack ? [] : [{ key: mod.key, mode: globalThis.CONST?.ACTIVE_EFFECT_MODES?.ADD ?? 2, value: String(mod.value) }],
            flags: { wodsystem: { createdBy: "cast", castEffect: { ...timerBase, kind: result.kind, ...(nextAttack ? { nextAttack, max: result.max ?? null } : {}) } } },
          }]) ?? [];
          await CastResultApplier.#addTimer(target, { ...timerBase, kind: "effect", effectId: effect?.id ?? null });
          out.push({ name: target.name, applied: true, note: label });
        } else if (result.kind === "condition" && result.condition) {
          const sourceId = `cast-${declarationId ?? round}`;
          const r = await CombatConditionApplicator.apply(target, result.condition, { sourceId });
          if (r?.applied) await CastResultApplier.#addTimer(target, { ...timerBase, kind: "condition", conditionId: result.condition, sourceId });
          out.push({ name: target.name, applied: !!r?.applied, already: !!r?.alreadyActive, note: describeResult(result, division) });
        }
      } catch (err) {
        console.error(`CastResultApplier | ${target?.name}:`, err);
        out.push({ name: target?.name, applied: false, error: err.message });
      }
    }
    return out;
  }

  /**
   * The actor attacks: the attack-only cast bonuses it holds apply (Spot Weakness, Velocity Boost…).
   * They stay until their duration runs out (the timers). Several at once are limited to the largest
   * Effect maximum (Magick Enhances Violence: "up to a maximum modifier of −3", C 2194–2196).
   * Project Lead 2026-12-16: attacks only, for as long as it lasts (the player buys the duration).
   * @returns {Array<{ on: "difficulty"|"dice", value: number, label: string }>}
   */
  static attackBonuses(actor) {
    const held = [...(actor?.effects ?? [])].filter((e) => e?.flags?.wodsystem?.castEffect?.nextAttack);
    if (!held.length) return [];
    const out = [];
    for (const on of ["difficulty", "dice"]) {
      const mine = held.filter((e) => e.flags.wodsystem.castEffect.nextAttack.on === on);
      if (!mine.length) continue;
      const sum = mine.reduce((n, e) => n + (Number(e.flags.wodsystem.castEffect.nextAttack.value) || 0), 0);
      const max = Math.max(0, ...mine.map((e) => Number(e.flags.wodsystem.castEffect.max) || 0));
      const value = max ? Math.max(-max, Math.min(max, sum)) : sum;
      const casters = [...new Set(mine.map((e) => e.flags.wodsystem.castEffect.casterName).filter(Boolean))].join(", ");
      if (value) out.push({ on, value, label: tx("NextAttack", "magick on this attack ({names})", { names: casters || "?" }) });
    }
    return out;
  }

  static async #addTimer(actor, timer) {
    if (!actor?.setFlag) return;
    const list = actor.getFlag?.("wodsystem", TIMERS) ?? [];
    await actor.setFlag("wodsystem", TIMERS, [...list, timer]);
  }

  static async #remove(actor, t) {
    if (t.kind === "effect" && t.effectId) {
      const exists = actor.effects?.get?.(t.effectId) ?? [...(actor.effects ?? [])].find((e) => e.id === t.effectId);
      if (exists) await actor.deleteEmbeddedDocuments("ActiveEffect", [t.effectId]);
    } else if (t.kind === "condition") {
      await CombatConditionApplicator.dropSource(actor, t.conditionId, t.sourceId);
    }
  }

  /**
   * Everyone who may carry this combat's cast timers: its combatants, and — so a target removed
   * from the encounter isn't left with them for good — world actors and scene tokens holding timers.
   */
  static #actors(combat) {
    const out = [];
    const add = (a) => { if (a && !out.includes(a)) out.push(a); };
    combat?.combatants?.forEach?.((c) => add(c?.actor));
    const holds = (a) => (a?.getFlag?.("wodsystem", TIMERS) ?? []).some((t) => t.combatId === combat?.id)
      || (a?.getFlag?.("wodsystem", RUNNING) ?? []).some((e) => e.combatId === combat?.id);
    try { globalThis.game?.actors?.forEach?.((a) => { if (holds(a)) add(a); }); } catch { /* not ready */ }
    try { for (const tk of globalThis.canvas?.tokens?.placeables ?? []) if (holds(tk.actor)) add(tk.actor); } catch { /* no canvas */ }
    return out;
  }

  /** The Effects a character keeps running. */
  static running(caster) {
    return caster?.getFlag?.("wodsystem", RUNNING) ?? [];
  }

  /** A cast starts running: the caster concentrates on it. */
  static async startRunning(caster, entry) {
    if (!caster?.setFlag || !entry?.id) return;
    await caster.setFlag("wodsystem", RUNNING, [...CastResultApplier.running(caster), entry]);
  }

  /** The caster lets an Effect go (her own flag — works for players; the GM cleans up at round end). */
  static async dropRunning(caster, id) {
    if (!caster?.setFlag) return;
    await caster.setFlag("wodsystem", RUNNING, CastResultApplier.running(caster).filter((e) => e.id !== id));
  }

  static #stillRunning(t, actors) {
    const caster = actors.find((a) => a.id === t.casterId) ?? globalThis.game?.actors?.get?.(t.casterId);
    return !!caster && CastResultApplier.running(caster).some((e) => e.id === t.runningId);
  }

  /** End of a round: casts whose turns are up come off, and so do running Effects the caster dropped. */
  static async expire(combat) {
    const round = combat?.round ?? 0;
    const expired = [];
    const actors = CastResultApplier.#actors(combat);
    for (const actor of actors) {
      const timers = actor.getFlag?.("wodsystem", TIMERS) ?? [];
      if (!timers.length) continue;
      const done = timers.filter((t) => (t.runningId
        ? !CastResultApplier.#stillRunning(t, actors)
        : t.untilRound != null && round >= t.untilRound));
      if (!done.length) continue;
      for (const t of done) {
        try { await CastResultApplier.#remove(actor, t); expired.push({ actorName: actor.name, ...t }); } catch (err) { console.error("CastResultApplier.expire", err); }
      }
      await actor.setFlag("wodsystem", TIMERS, timers.filter((t) => !done.includes(t)));
    }
    return expired;
  }

  /** The combat ends: casts lasting a turn or the scene come off; longer ones stay. */
  static async endCombat(combat) {
    for (const actor of CastResultApplier.#actors(combat)) {
      const timers = actor.getFlag?.("wodsystem", TIMERS) ?? [];
      if (!timers.length) continue;
      const done = timers.filter((t) => t.endsWithCombat && (!t.combatId || t.combatId === combat?.id));
      for (const t of done) {
        try { await CastResultApplier.#remove(actor, t); } catch (err) { console.error("CastResultApplier.endCombat", err); }
      }
      if (done.length) await actor.setFlag("wodsystem", TIMERS, timers.filter((t) => !done.includes(t)));
    }
    // Concentration ends with the combat too
    for (const actor of CastResultApplier.#actors(combat)) {
      const list = CastResultApplier.running(actor);
      const kept = list.filter((e) => e.combatId && e.combatId !== combat?.id);
      if (kept.length !== list.length) await actor.setFlag("wodsystem", RUNNING, kept);
    }
  }
}
