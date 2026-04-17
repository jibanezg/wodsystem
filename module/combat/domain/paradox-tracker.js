import { WOD_HOOKS, WodHooks } from "../../hooks/wod-hooks.js";
import { CombatSnapshot } from "../combat-snapshot.js";

/**
 * ParadoxTracker — Accumulates and discharges Paradox on Mage/Technocrat actors.
 * Cumulative pool — does NOT auto-reset between casts.
 *
 * R09: Paradox accumulation and backlash
 * ADR-019: capability-based gate (canAccumulateParadox)
 */
export class ParadoxTracker {
  /** M20: backlash triggered when a single event adds MORE THAN 5 points (strictly > 5) */
  static SINGLE_EVENT_BACKLASH_THRESHOLD = 5;

  /**
   * Add Paradox to the actor's pool.
   * @param {Actor} actor
   * @param {number} amount - Points to add
   * @param {string} source - Reason ("vulgar-cast", "botch-coincidental", etc.)
   * @returns {Promise<ParadoxResult>}
   */
  static async accumulate(actor, amount, source = "unknown") {
    // ADR-019: capability-based gate
    const snapshot = CombatSnapshot.from(actor);
    if (!snapshot.capabilities?.canAccumulateParadox) {
      return { previousParadox: 0, addedAmount: 0, newParadox: 0, backlashTriggered: false };
    }

    const previous = actor.system?.paradox ?? 0;
    const newParadox = previous + amount;
    await actor.update({ "system.paradox": newParadox });

    // M20: "more than five points" → strictly > 5
    const backlashTriggered = amount > ParadoxTracker.SINGLE_EVENT_BACKLASH_THRESHOLD;

    await WodHooks.callSequential(WOD_HOOKS.PARADOX_ACCUMULATED, { actor, amount, source, newParadox });

    if (backlashTriggered) {
      // currentPool is the FULL pool — backlash roll uses 1d per point in full pool, not just added amount
      await WodHooks.callSequential(WOD_HOOKS.BACKLASH_TRIGGERED, { actor, amount, currentPool: newParadox });
    }

    return { previousParadox: previous, addedAmount: amount, newParadox, backlashTriggered };
  }

  /**
   * Remove Paradox from the pool after backlash resolves.
   * @param {Actor} actor
   * @param {number} amount - Points to discharge
   * @returns {Promise<{previousParadox: number, dischargedAmount: number, newParadox: number}>}
   */
  static async discharge(actor, amount) {
    const snapshot = CombatSnapshot.from(actor);
    if (!snapshot.capabilities?.canAccumulateParadox) {
      return { previousParadox: 0, dischargedAmount: 0, newParadox: 0 };
    }

    const previous = actor.system?.paradox ?? 0;
    const newParadox = Math.max(0, previous - amount);
    await actor.update({ "system.paradox": newParadox });

    await WodHooks.callSequential(WOD_HOOKS.PARADOX_DISCHARGED, { actor, amount, newParadox });
    return { previousParadox: previous, dischargedAmount: amount, newParadox };
  }
}
