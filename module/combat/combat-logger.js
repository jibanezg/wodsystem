/**
 * CombatLogger — Structured diagnostic logging for the combat system.
 * Gated behind WodSettings debugMode — silent when off.
 *
 * Usage: CombatLogger.queue("queueAction", { combatantId, actionId, pool });
 * Output: [WoD Combat] QUEUE queueAction | combatantId=cbt-a actionId=attack-cqc pool=5
 */
export class CombatLogger {
  static #PREFIX = "[WoD Combat]";

  /** Check if debug mode is enabled. */
  static get #enabled() {
    try { return game.settings?.get?.("wodsystem", "debugMode") ?? false; }
    catch { return false; }
  }

  /** Log a queue operation (queueAction, queueDefense, removeQueuedAction, etc.) */
  static queue(operation, data = {}) {
    if (!CombatLogger.#enabled) return;
    console.log(`${CombatLogger.#PREFIX} QUEUE ${operation} |`, CombatLogger.#flatten(data));
  }

  /** Log a resolution step (revalidate, matchDefense, resolve, skip, etc.) */
  static resolve(step, data = {}) {
    if (!CombatLogger.#enabled) return;
    console.log(`${CombatLogger.#PREFIX} RESOLVE ${step} |`, CombatLogger.#flatten(data));
  }

  /** Log defense target selection dialog interactions. */
  static defense(event, data = {}) {
    if (!CombatLogger.#enabled) return;
    console.log(`${CombatLogger.#PREFIX} DEFENSE ${event} |`, CombatLogger.#flatten(data));
  }

  /** Log socket communication (player→GM queue writes). */
  static socket(direction, data = {}) {
    if (!CombatLogger.#enabled) return;
    console.log(`${CombatLogger.#PREFIX} SOCKET ${direction} |`, CombatLogger.#flatten(data));
  }

  /** Log round lifecycle events. */
  static round(event, data = {}) {
    if (!CombatLogger.#enabled) return;
    console.log(`${CombatLogger.#PREFIX} ROUND ${event} |`, CombatLogger.#flatten(data));
  }

  /** Flatten an object to key=value pairs for readable one-line output. */
  static #flatten(obj) {
    const parts = [];
    for (const [k, v] of Object.entries(obj)) {
      if (v === null || v === undefined) continue;
      if (typeof v === "object" && !Array.isArray(v)) {
        parts.push(`${k}={...}`);
      } else {
        parts.push(`${k}=${v}`);
      }
    }
    return parts.join(" ");
  }
}
