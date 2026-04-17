import { WOD_HOOKS, WodHooks } from "../../hooks/wod-hooks.js";

/**
 * StandoffResolver — Mexican Standoff scene mode (R42).
 * Extended Willpower challenge with escalating pressure.
 *
 * Only active when WodSettings.standoffEnabled === true.
 * GM declares and ends standoff. Domain logic only — no UI.
 */
export class StandoffResolver {
  /** Initial Willpower difficulty. */
  static BASE_DIFFICULTY = 5;

  /** Initial social roll difficulty. */
  static SOCIAL_BASE_DIFFICULTY = 9;

  /**
   * Create initial standoff state.
   * @param {string[]} participantIds — combatant IDs
   * @returns {StandoffState}
   */
  static createState(participantIds) {
    return {
      active: true,
      turn: 0,
      baseDifficulty: StandoffResolver.BASE_DIFFICULTY,
      participants: [...participantIds],
      autoAttackBonus: 0,
    };
  }

  /**
   * Advance standoff to next turn. Increments difficulty and auto-damage.
   * @param {Object} state — current StandoffState
   * @returns {StandoffState} — updated state (new object)
   */
  static advanceTurn(state) {
    const newTurn = state.turn + 1;
    return {
      ...state,
      turn: newTurn,
      baseDifficulty: StandoffResolver.BASE_DIFFICULTY + newTurn,
      autoAttackBonus: Math.max(0, newTurn - 1), // +1 after first turn
    };
  }

  /**
   * Resolve a participant's Willpower roll for this turn.
   * @param {number} willpower — participant's Willpower pool
   * @param {number} difficulty — current standoff difficulty
   * @returns {Promise<StandoffWillpowerResult>}
   */
  static async resolveWillpower(willpower, difficulty) {
    const roll = await WodDicePool.roll({ pool: willpower, difficulty });
    const successes = roll.successes ?? 0;
    const botch = roll.botch ?? false;

    return {
      roll,
      successes,
      botch,
      passed: successes > 0 && !botch,
      canSpendWillpower: successes === 0 && !botch,
    };
  }

  /**
   * Compute social roll difficulty for a participant.
   * Decreases by 1 per turn the standoff has continued for that character.
   * @param {number} turnNumber — current standoff turn
   * @returns {number}
   */
  static getSocialDifficulty(turnNumber) {
    return Math.max(3, StandoffResolver.SOCIAL_BASE_DIFFICULTY - turnNumber);
  }

  /**
   * Check if standoff should break (any breaking condition met).
   * @param {Object[]} turnResults — array of { participantId, passed, botch, spentWillpower }
   * @returns {{ broken: boolean, breakerId?: string, reason?: string }}
   */
  static checkBreak(turnResults) {
    for (const r of turnResults) {
      if (r.botch) {
        return { broken: true, breakerId: r.participantId, reason: "botch" };
      }
      if (!r.passed && !r.spentWillpower) {
        return { broken: true, breakerId: r.participantId, reason: "failedWillpower" };
      }
    }
    return { broken: false };
  }

  /**
   * End standoff state.
   * @param {Object} state
   * @param {"combat"|"peaceful"} resolution
   * @returns {StandoffState}
   */
  static endStandoff(state, resolution) {
    return {
      ...state,
      active: false,
      resolution,
    };
  }
}
