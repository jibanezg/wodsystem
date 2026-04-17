/**
 * WodCombatActionRegistry — Maps action IDs to action handlers.
 * Registered as game.wod.actions in init hook.
 * ADR-008: Combat Action Palette
 */
export class WodCombatActionRegistry {
  #actions = new Map();

  /**
   * Register an action handler.
   * @param {string} actionId
   * @param {Object} handler - { label, isAbortReaction, execute }
   */
  register(actionId, handler) {
    this.#actions.set(actionId, handler);
  }

  /**
   * Get a handler by action ID.
   * @param {string} actionId
   * @returns {Object} handler
   * @throws {Error} if action not found
   */
  get(actionId) {
    const handler = this.#actions.get(actionId);
    if (!handler) throw new Error(`WodCombatActionRegistry: unknown action "${actionId}"`);
    return handler;
  }

  /**
   * Get all registered action descriptors (for palette rendering).
   * @returns {Array<{id: string, label: string, isAbortReaction: boolean}>}
   */
  getAll() {
    return Array.from(this.#actions.entries()).map(([id, h]) => ({
      id,
      label: h.label,
      isAbortReaction: h.isAbortReaction ?? false,
    }));
  }

  /**
   * Get ordered groups discovered from registered actions.
   * Each action declares group, groupOrder, groupLabel on registration.
   * STORY-078: Dynamic action groups — no hardcoded group list.
   * @returns {Array<{id: string, label: string, order: number, actionIds: string[]}>}
   */
  getGroups() {
    const groupMap = new Map();
    for (const [actionId, handler] of this.#actions) {
      const groupId = handler.group ?? "other";
      if (!groupMap.has(groupId)) {
        groupMap.set(groupId, {
          id: groupId,
          label: handler.groupLabel ?? groupId,
          order: handler.groupOrder ?? 99,
          actionIds: [],
        });
      }
      groupMap.get(groupId).actionIds.push(actionId);
    }
    return Array.from(groupMap.values()).sort((a, b) => a.order - b.order);
  }

  /**
   * Check if an action is registered.
   * @param {string} actionId
   * @returns {boolean}
   */
  has(actionId) {
    return this.#actions.has(actionId);
  }

  /** Number of registered actions. */
  get size() {
    return this.#actions.size;
  }
}
