/**
 * SurroundedDetector — Evaluates adjacency for the Multiple Opponents rule (R10).
 * +1 difficulty per adjacent hostile, max +4. Pure domain — no Foundry rendering.
 *
 * STORY-086. Follows ADR-022 spatial advisory pattern.
 *
 * NOTE: The "surrounded" effect in status-effects.json has dynamicValue: true and
 * a static changes[].value of 1. The actual penalty (2-4) is computed by this detector.
 * The integration layer that updates the ActiveEffect's value based on evaluate() output
 * is part of the ADR-022 spatial advisory system wiring — not yet implemented.
 * TODO: When advisory wiring is built, use suggestion.penalty to set the effect value.
 */
export class SurroundedDetector {

  /** Maximum surrounded penalty per R10. */
  static MAX_PENALTY = 4;

  /** Default melee adjacency distance in grid squares. */
  static ADJACENCY_DISTANCE = 1;

  /**
   * Evaluate surrounded state for all combatants in a combat.
   * Returns suggestions for the GM advisory panel.
   *
   * @param {Array<Object>} tokenData — Array of { id, actorId, x, y, disposition, gridSize }
   * @param {number} [adjacencyDistance=1] — Grid squares for melee range
   * @returns {Array<Object>} Suggestions: { actorId, tokenId, opponentCount, penalty, shouldApply, shouldRemove, shouldUpdate }
   */
  static evaluate(tokenData, adjacencyDistance = SurroundedDetector.ADJACENCY_DISTANCE) {
    const suggestions = [];

    for (const token of tokenData) {
      const hostileCount = SurroundedDetector.countAdjacentHostiles(token, tokenData, adjacencyDistance);
      const penalty = Math.min(hostileCount, SurroundedDetector.MAX_PENALTY);

      const currentPenalty = token.currentSurroundedPenalty ?? 0;

      if (hostileCount >= 2) {
        suggestions.push({
          actorId: token.actorId,
          tokenId: token.id,
          opponentCount: hostileCount,
          penalty,
          shouldApply: currentPenalty === 0, // New application
          shouldRemove: false,
          shouldUpdate: penalty !== currentPenalty, // Only if penalty changed
        });
      } else if (currentPenalty > 0) {
        // Was surrounded, no longer — suggest removal
        suggestions.push({
          actorId: token.actorId,
          tokenId: token.id,
          opponentCount: hostileCount,
          penalty: 0,
          shouldApply: false,
          shouldRemove: true,
          shouldUpdate: false,
        });
      }
    }

    return suggestions;
  }

  /**
   * Count adjacent hostile tokens for a given token.
   * @param {Object} token — { id, actorId, x, y, disposition, gridSize }
   * @param {Array<Object>} allTokens
   * @param {number} adjacencyDistance — grid squares
   * @returns {number} Count of adjacent hostiles
   */
  static countAdjacentHostiles(token, allTokens, adjacencyDistance = 1) {
    const maxDist = (adjacencyDistance + 0.5) * (token.gridSize ?? 100); // half-square tolerance
    let count = 0;

    for (const other of allTokens) {
      if (other.id === token.id) continue;
      if (!SurroundedDetector.isHostile(token, other)) continue;

      const dx = (other.x ?? 0) - (token.x ?? 0);
      const dy = (other.y ?? 0) - (token.y ?? 0);
      const dist = Math.sqrt(dx * dx + dy * dy);

      if (dist <= maxDist) count++;
    }

    return count;
  }

  /**
   * Determine if two tokens are hostile to each other.
   * Foundry disposition: 1 = friendly, 0 = neutral, -1 = hostile.
   * Two tokens are hostile if their dispositions differ (one friendly, other hostile/neutral).
   * @param {Object} tokenA
   * @param {Object} tokenB
   * @returns {boolean}
   */
  static isHostile(tokenA, tokenB) {
    const dispA = tokenA.disposition ?? 0;
    const dispB = tokenB.disposition ?? 0;
    // Hostile if dispositions differ and at least one is hostile (negative).
    // Covers: friendly(1) vs hostile(-1), neutral(0) vs hostile(-1), friendly(1) vs secret(-2)
    if (dispA > 0 && dispB < 0) return true;
    if (dispA < 0 && dispB > 0) return true;
    if (dispA === 0 && dispB < 0) return true;
    if (dispA < 0 && dispB === 0) return true;
    return false;
  }

  /**
   * Compute the difficulty modifier for a given opponent count.
   * @param {number} opponentCount
   * @returns {number} Penalty (0 if < 2, capped at MAX_PENALTY)
   */
  static computePenalty(opponentCount) {
    if (opponentCount < 2) return 0;
    return Math.min(opponentCount, SurroundedDetector.MAX_PENALTY);
  }
}
