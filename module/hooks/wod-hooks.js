/**
 * WOD_HOOKS — All system hook names as frozen constants.
 * Never use magic strings for hook names — always reference WOD_HOOKS.*.
 * ADR-010: Component Communication API
 */
export const WOD_HOOKS = Object.freeze({
  // Combat — attack/defense chain
  ATTACK_DECLARED:          "wod.combat.attackDeclared",
  DEFENSE_DECLARED:         "wod.combat.defenseDeclared",
  ROLL_COMPLETED:           "wod.combat.rollCompleted",
  DAMAGE_APPLIED:           "wod.combat.damageApplied",
  ACTION_RESOLVED:          "wod.combat.actionResolved",

  // Combat — turn lifecycle
  TURN_STARTED:             "wod.combat.turnStarted",
  TURN_ENDED:               "wod.combat.turnEnded",
  COMBAT_STARTED:           "wod.combat.started",
  COMBAT_ENDED:             "wod.combat.ended",

  // Effects / conditions
  EFFECT_APPLIED:           "wod.combat.effectApplied",
  EFFECT_REMOVED:           "wod.combat.effectRemoved",
  CONDITION_APPLIED:        "wod.combat.conditionApplied",
  CONDITION_REMOVED:        "wod.combat.conditionRemoved",

  // Paradox
  PARADOX_ACCUMULATED:      "wod.combat.paradoxAccumulated",
  BACKLASH_TRIGGERED:       "wod.combat.backlashTriggered",
  BACKLASH_AVAILABLE:       "wod.combat.backlashAvailable",
  PARADOX_DISCHARGED:       "wod.combat.paradoxDischarged",

  // Toxins
  TOXIN_APPLIED:            "wod.combat.toxinApplied",
  TOXIN_INTERVAL_TICK:      "wod.combat.toxinIntervalTick",

  // Spirit
  SPIRIT_DESTROYED:         "wod.combat.spiritDestroyed",

  // Magick
  MAGICK_DODGE_OPPORTUNITY: "wod.combat.magickDodgeOpportunity",

  // Environmental / Hazards
  HAZARD_APPLIED:           "wod.combat.hazardApplied",
  COMBAT_TRAUMA:            "wod.combat.combatTrauma",

  // Field Medicine
  PATCH_APPLIED:            "wod.combat.patchApplied",

  // Mook Rules
  GENERAL_ACTION_RESOLVED:  "wod.combat.generalActionResolved",

  // Ongoing effects (STORY-081)
  ONGOING_EFFECT_TICK:      "wod.combat.ongoingEffectTick",

  // Round resolution (queue-based)
  ALL_DECLARED:             "wod.combat.allDeclared",
  ROUND_RESOLVED:           "wod.combat.roundResolved",

  // Combat Narrator
  COMBAT_NARRATED:          "wod.combat.combatNarrated",

  // Turn Timer
  TURN_TIMER_EXPIRED:       "wod.combat.turnTimerExpired",

  // Items
  ITEM_ACQUIRED:            "wod.items.acquired",
  ITEM_REMOVED:             "wod.items.removed",
});

/**
 * WodHooks — Dispatcher for WoD system hooks.
 * Wraps Foundry's Hooks API with semantic intent (sequential vs parallel).
 */
export class WodHooks {
  /**
   * Fire hook and await all listeners sequentially.
   * Use for ordered chains where each listener must complete before the next.
   * @param {string} hookName - One of WOD_HOOKS.*
   * @param {object} data - Payload for listeners
   */
  static async callSequential(hookName, data) {
    return Hooks.callAll(hookName, data);
  }

  /**
   * Fire hook without awaiting. Use only when listeners are provably
   * write-safe and independent (e.g., UI update, chat message).
   * @param {string} hookName - One of WOD_HOOKS.*
   * @param {object} data - Payload for listeners
   */
  static callParallel(hookName, data) {
    Hooks.callAll(hookName, data);
  }
}
