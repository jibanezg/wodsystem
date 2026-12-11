import { CombatConditionApplicator } from "./domain/combat-condition-applicator.js";

/**
 * Condition lifecycle — when combat conditions come OFF.
 *
 *  Stunned (R18) and other "nextTurn" conditions: the character loses their NEXT turn. They are
 *  applied when the round resolves and expire when that character's turn ends in a LATER round,
 *  however the turn is advanced (palette End Turn, tracker arrows, GM). Never in the same round
 *  they were applied.
 *
 *  Stunned from damage also ends early if the wounds that caused it are healed or removed
 *  (sheet edits, healing): the stun stands only while the damage from that blow still reaches
 *  the target's Stamina.
 *
 *  Everything runs on the active GM's client only (single writer).
 */
export const STUN_FLAG = "stunInfo";

/** A "nextTurn" condition expires at the end of a turn in a later round than it started. */
export function shouldExpireTurnCondition(effect, endedRound) {
  if (effect?.disabled) return false;
  if (effect?.flags?.wodsystem?.autoRemove !== "nextTurn") return false;
  const started = effect?.duration?.startRound;
  if (started == null || !Number.isFinite(Number(started))) return true;
  return Number(endedRound) > Number(started);
}

/** Does the stunning damage still stand? (damage taken since the blow >= the Stamina threshold) */
export function stunStillStands(stunInfo, totalDamageNow) {
  // No record of the blow (applied by an older version, a maneuver or the GM): it stands while
  // the character still has any damage; with every wound cleared, there's nothing left to stun them.
  if (!stunInfo) return (Number(totalDamageNow) || 0) > 0;
  const fromBlow = (Number(totalDamageNow) || 0) - (Number(stunInfo.damageBefore) || 0);
  return fromBlow >= (Number(stunInfo.threshold) || 1);
}

const markedLevels = (actor) => {
  const levels = actor?.system?.miscellaneous?.health?.levels ?? actor?.system?.health?.levels ?? [];
  return (Array.isArray(levels) ? levels : Object.values(levels)).filter(l => l?.marked).length;
};

const isSingleWriter = () => game.users?.activeGM?.isSelf ?? game.user?.isGM ?? false;

export class ConditionLifecycle {
  static #lastTurn = new Map(); // combatId -> { round, turn, combatantId }

  /** Expire this combatant's nextTurn conditions at the end of their turn. */
  static async expireTurnConditions(combatant, endedRound) {
    const actor = combatant?.actor;
    if (!actor) return [];
    const ids = new Set();
    for (const effect of actor.effects ?? []) {
      if (shouldExpireTurnCondition(effect, endedRound)) {
        const id = effect.flags?.wodsystem?.conditionId ?? effect.flags?.wodsystem?.coreEffectId;
        if (id) ids.add(id);
      }
    }
    for (const id of ids) {
      await CombatConditionApplicator.remove(actor, id);
      if (id === "stunned") await actor.unsetFlag?.("wodsystem", STUN_FLAG);
    }
    return [...ids];
  }

  /** Remove a damage stun whose wounds were healed. */
  static async checkStunAfterHealthChange(actor) {
    const stunned = (actor?.effects ?? []).some(e => !e.disabled
      && (e.flags?.wodsystem?.coreEffectId === "stunned" || e.flags?.wodsystem?.conditionId === "stunned"));
    if (!stunned) return false;
    const info = actor.getFlag?.("wodsystem", STUN_FLAG);
    if (stunStillStands(info, markedLevels(actor))) return false;
    await CombatConditionApplicator.remove(actor, "stunned");
    await actor.unsetFlag?.("wodsystem", STUN_FLAG);
    return true;
  }

  /** Handle a turn/round change: the combatant whose turn just ended loses their nextTurn conditions. */
  static async onTurnChange(combat, changes) {
    if (!("turn" in (changes ?? {})) && !("round" in (changes ?? {}))) return null;
    const ended = ConditionLifecycle.#lastTurn.get(combat.id) ?? combat.previous ?? null;
    ConditionLifecycle.#lastTurn.set(combat.id, { ...(combat.current ?? {}) });
    if (!isSingleWriter() || !ended?.combatantId || !combat.started) return null;
    // Rewinding the tracker doesn't end anyone's turn
    const forward = (combat.round > ended.round)
      || (combat.round === ended.round && (combat.turn ?? 0) > (ended.turn ?? 0));
    if (!forward) return null;
    const combatant = combat.combatants?.get(ended.combatantId);
    return ConditionLifecycle.expireTurnConditions(combatant, ended.round);
  }

  static register() {
    Hooks.on("combatStart", (combat) => {
      ConditionLifecycle.#lastTurn.set(combat.id, { ...(combat.current ?? {}) });
    });
    Hooks.on("updateCombat", async (combat, changes) => {
      try { await ConditionLifecycle.onTurnChange(combat, changes); } catch (err) {
        console.error("WoD | turn condition expiry failed", err);
      }
    });
    Hooks.on("updateActor", async (actor, changes) => {
      if (!isSingleWriter()) return;
      if (!changes?.system?.miscellaneous?.health && !changes?.system?.health) return;
      try { await ConditionLifecycle.checkStunAfterHealthChange(actor); } catch (err) {
        console.error("WoD | stun re-check failed", err);
      }
    });
    Hooks.on("deleteCombat", (combat) => ConditionLifecycle.#lastTurn.delete(combat.id));
  }
}
