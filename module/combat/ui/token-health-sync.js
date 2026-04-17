/**
 * TokenHealthSync — Syncs token visual state (health bars + status icons)
 * with actor health data after DamageApplicator writes.
 *
 * STORY-035: Visual sync only — no game logic.
 * Subscribes to WOD_HOOKS.DAMAGE_APPLIED.
 */
export class TokenHealthSync {
  /**
   * Wound level → status effect mapping.
   * null = clear all wound statuses.
   */
  static WOUND_STATUS_MAP = {
    bruised: null,
    hurt: "wounded",
    injured: "wounded",
    wounded: "wounded",
    mauled: "wounded",
    crippled: "prone",
    incapacitated: "unconscious",
    dead: "dead",
  };

  /**
   * Refresh token visuals for an actor based on current health state.
   * @param {Actor} actor — live actor document
   * @returns {Promise<{actorId: string, status: string|null, level: string}>}
   */
  static async refresh(actor) {
    if (!actor) return { actorId: null, status: null, level: "healthy" };

    const health = actor.system?.miscellaneous?.health;
    if (!health?.levels) return { actorId: actor.id, status: null, level: "healthy" };

    // Find highest marked level
    const level = TokenHealthSync.#getHighestWoundLevel(health.levels);
    const status = TokenHealthSync.WOUND_STATUS_MAP[level] ?? null;

    return { actorId: actor.id, status, level };
  }

  /**
   * Get the name of the highest marked health level.
   * @param {Array} levels — health.levels array
   * @returns {string} — level name (lowercase)
   */
  static #getHighestWoundLevel(levels) {
    let highest = null;
    for (const level of levels) {
      if (level.marked && (highest === null || level.index > highest.index)) {
        highest = level;
      }
    }
    if (!highest) return "healthy";
    return (highest.name ?? "").toLowerCase();
  }
}
