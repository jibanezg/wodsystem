import { WOD_HOOKS, WodHooks } from "../../hooks/wod-hooks.js";

/**
 * CombatConditionApplicator — Thin facade over CoreEffectsManager (ADR-021).
 * All condition apply/remove in the combat domain routes through here.
 *
 * Conditions are WodActiveEffect instances defined in status-effects.json.
 * This class delegates to CoreEffectsManager for effect lifecycle and fires
 * domain hooks (CONDITION_APPLIED, CONDITION_REMOVED) for combat tracking.
 *
 * ADR-021: Unified status effect system — all conditions are core effects.
 * ADR-022: Directional modifiers read by WodActiveEffectProvider automatically.
 */
export class CombatConditionApplicator {
  /**
   * Apply a combat condition to an actor.
   * Idempotent — calling twice produces only one effect.
   * @param {Actor} actor — live actor document
   * @param {string} conditionId — e.g. "stunned", "knockedDown", "poisoned"
   * @param {Object} [options={}] — { duration, sourceId, toxinConfig, ... }
   * @returns {Promise<{applied: boolean, conditionId: string, actorId: string}>}
   */
  static async apply(actor, conditionId, options = {}) {
    if (!actor || !conditionId) return { applied: false, conditionId, actorId: actor?.id };

    const manager = CombatConditionApplicator.#getManager();
    if (!manager) return { applied: false, conditionId, actorId: actor.id };

    // Check if already applied (idempotent)
    if (manager.isCoreEffectEnabled(actor, conditionId)) {
      return { applied: false, conditionId, actorId: actor.id, alreadyActive: true };
    }

    // Older removals left a permanent top-priority "removal" disable behind, which silently
    // blocked the condition from ever being applied again (e.g. stunned only once per actor).
    await manager.dropCoreEffectSource?.(actor, conditionId, "removal");

    // Build optional data payload for the effect
    const data = {};
    if (options.toxinConfig) data.toxinConfig = options.toxinConfig;
    if (options.duration) data.duration = options.duration;
    if (options.modifier != null) data.modifier = options.modifier;

    const sourceId = options.sourceId ?? "combat";
    await manager.enableCoreEffect(actor, conditionId, sourceId, Object.keys(data).length > 0 ? data : null);

    const result = { applied: true, conditionId, actorId: actor.id };
    await WodHooks.callSequential(WOD_HOOKS.CONDITION_APPLIED, result);
    return result;
  }

  /**
   * Remove a combat condition from an actor.
   * @param {Actor} actor — live actor document
   * @param {string} conditionId
   * @returns {Promise<{removed: boolean, conditionId: string, actorId: string}>}
   */
  static async remove(actor, conditionId) {
    if (!actor || !conditionId) return { removed: false, conditionId, actorId: actor?.id };

    const manager = CombatConditionApplicator.#getManager();
    if (!manager) return { removed: false, conditionId, actorId: actor.id };

    // Clear ALL sources for this effect and take it off. No lingering "disable" entry, so the
    // condition can be applied again later (a character can be stunned more than once).
    if (typeof manager.clearCoreEffectSources === "function") {
      await manager.clearCoreEffectSources(actor, conditionId);
    } else {
      await manager.disableCoreEffect(actor, conditionId, "removal", 999); // minimal managers (tests)
    }

    const result = { removed: true, conditionId, actorId: actor.id };
    await WodHooks.callSequential(WOD_HOOKS.CONDITION_REMOVED, result);
    return result;
  }

  /**
   * One source of a condition ends (an item status's timer): drop that source; if nothing else
   * keeps the condition on, it's removed and CONDITION_REMOVED fires (ADR-021).
   * @returns {Promise<{removed: boolean, conditionId: string, actorId: string}>}
   */
  static async dropSource(actor, conditionId, sourceId) {
    if (!actor || !conditionId || !sourceId) return { removed: false, conditionId, actorId: actor?.id };
    const manager = CombatConditionApplicator.#getManager();
    if (!manager) return { removed: false, conditionId, actorId: actor.id };
    const wasOn = manager.isCoreEffectEnabled?.(actor, conditionId) ?? false;
    await manager.dropCoreEffectSource?.(actor, conditionId, sourceId);
    await manager.checkAndApplyCoreEffects?.(actor);
    const removed = wasOn && !(manager.isCoreEffectEnabled?.(actor, conditionId) ?? false);
    const result = { removed, conditionId, actorId: actor.id };
    if (removed) await WodHooks.callSequential(WOD_HOOKS.CONDITION_REMOVED, result);
    return result;
  }

  /**
   * Auto-apply conditions based on DamageApplicator result flags.
   * Called by CombatResolver after step 7 (damage application).
   *
   * R18: Stunned when netDamage >= Stamina
   * R39: Unconscious when Incapacitated by Bashing + KO intent
   *
   * @param {Actor} actor — live actor (target of damage)
   * @param {Object} combatant — WodCombatant (unused currently, reserved for turn tracking)
   * @param {Object} result — DamageApplicator result (healthUpdate)
   * @returns {Promise<string[]>} — list of condition IDs applied
   */
  static async applyFromResult(actor, combatant, result) {
    const applied = [];

    if (result.wasStunned) {
      const r = await CombatConditionApplicator.apply(actor, "stunned", { sourceId: "damage" });
      if (r.applied) applied.push("stunned");
      // Remember what caused it, so healing those wounds lifts the stun (ConditionLifecycle)
      const total = result.newHealthState?.derived?.totalDamage;
      if (Number.isFinite(total) && actor.setFlag) {
        await actor.setFlag("wodsystem", "stunInfo", {
          damageBefore: Math.max(0, total - (Number(result.damageApplied) || 0)),
          threshold: Number(result.stunThreshold) || Number(result.damageApplied) || 1,
        });
      }
    }

    if (result.isUnconscious) {
      const r = await CombatConditionApplicator.apply(actor, "unconscious", { sourceId: "damage" });
      if (r.applied) applied.push("unconscious");
    }

    return applied;
  }

  /**
   * Clear all conditions flagged with autoRemove: "nextTurn" when a combatant's turn ends.
   * Called from combatTurn hook on the PREVIOUS combatant.
   * @param {Object} combatant — WodCombatant whose turn just ended
   * @returns {Promise<string[]>} — list of condition IDs cleared
   */
  static async clearTurnConditions(combatant) {
    const actor = combatant?.actor;
    if (!actor) return [];

    const cleared = [];
    const effects = actor.effects ?? [];

    for (const effect of effects) {
      const autoRemove = effect.flags?.wodsystem?.autoRemove;
      if (autoRemove === "nextTurn") {
        const conditionId = effect.flags?.wodsystem?.conditionId;
        if (conditionId) {
          await CombatConditionApplicator.remove(actor, conditionId);
          cleared.push(conditionId);
        }
      }
    }

    return cleared;
  }

  /**
   * Check if an actor currently has a specific condition active.
   * @param {Actor} actor
   * @param {string} conditionId
   * @returns {boolean}
   */
  static hasCondition(actor, conditionId) {
    if (!actor || !conditionId) return false;
    const manager = CombatConditionApplicator.#getManager();
    if (!manager) return false;
    return manager.isCoreEffectEnabled(actor, conditionId);
  }

  /**
   * Get the CoreEffectsManager instance.
   * @returns {CoreEffectsManager|null}
   */
  static #getManager() {
    return game.wod?.coreEffectsManager ?? null;
  }
}
