/**
 * CombatMemory — Generic per-combatant state that persists across turns within a combat.
 * Stored on actor.flags.wodsystem.combatMemory as a free-form key-value store.
 *
 * STORY-084. Consumers write their own structure via set():
 *  - Cooldown system: combatMemory.cooldowns["thunder-kick"] = round
 *  - Aiming: combatMemory.accumulators.aiming = { bonus: 2, weaponId: "..." }
 *  - Last action: combatMemory.lastAction = { actionId, maneuverId, round }
 *  - Future mechanics: any structure they need
 *
 * Cleared on combat end via Foundry's deleteCombat hook (wired in wodsystem.js).
 */
export class CombatMemory {

  static FLAG_KEY = "combatMemory";

  /**
   * Get the full combat memory object for an actor.
   * @param {Actor|Object} actor — live actor or snapshot with flags
   * @returns {Object} The memory object (empty {} if none)
   */
  static get(actor) {
    // Support both live actors (getFlag) and snapshots (direct flag access)
    if (typeof actor.getFlag === "function") {
      return actor.getFlag("wodsystem", CombatMemory.FLAG_KEY) ?? {};
    }
    return actor.flags?.wodsystem?.[CombatMemory.FLAG_KEY] ?? {};
  }

  /**
   * Set a top-level key in combat memory.
   * Merges with existing memory — does not overwrite other keys.
   * @warning Callers must `await` each set() before calling set() again on the same actor.
   *   Concurrent calls can overwrite each other due to read-modify-write pattern.
   * @param {Actor} actor — live actor document
   * @param {string} key — top-level key (e.g., "cooldowns", "lastAction")
   * @param {*} value — any serializable value
   */
  static async set(actor, key, value) {
    const current = CombatMemory.get(actor);
    current[key] = value;
    // Unset then set to avoid Foundry's deep merge preserving stale nested keys
    try { await actor.unsetFlag("wodsystem", CombatMemory.FLAG_KEY); } catch { /* may not exist */ }
    await actor.setFlag("wodsystem", CombatMemory.FLAG_KEY, current);
  }

  /**
   * Clear all combat memory for an actor.
   * @param {Actor} actor — live actor document
   */
  static async clear(actor) {
    try {
      await actor.unsetFlag("wodsystem", CombatMemory.FLAG_KEY);
    } catch {
      // Flag may not exist — ignore
    }
  }

  /**
   * Clear combat memory for all combatants in a combat.
   * Called from Foundry's deleteCombat hook (wired in wodsystem.js).
   * @param {Combat} combat
   */
  static async clearAll(combat) {
    if (!combat?.combatants) return;
    const combatants = Array.isArray(combat.combatants)
      ? combat.combatants
      : Array.from(combat.combatants.values?.() ?? combat.combatants);
    for (const combatant of combatants) {
      if (combatant.actor) {
        await CombatMemory.clear(combatant.actor);
      }
    }
  }

  /**
   * Check if a maneuver is on cooldown.
   * @param {Actor|Object} actor — live actor or snapshot
   * @param {string} maneuverId
   * @param {number} cooldownTurns — required gap between uses
   * @param {number} currentRound — current combat round
   * @returns {boolean} true if still on cooldown
   */
  static isOnCooldown(actor, maneuverId, cooldownTurns, currentRound) {
    const memory = CombatMemory.get(actor);
    const lastUsed = memory.cooldowns?.[maneuverId];
    if (lastUsed == null) return false;
    return (currentRound - lastUsed) < cooldownTurns;
  }
}
