import { WOD_HOOKS, WodHooks } from "../../hooks/wod-hooks.js";

/**
 * TurnTimer — Per-turn countdown timer for the combat tracker.
 * When enabled (WodSettings.timerEnabled), starts when a turn begins
 * and auto-advances (Pass) on expiry.
 *
 * Only one timer active at a time. GM-only authority.
 */
export class TurnTimer {
  static #interval = null;
  static #remaining = 0;
  static #paused = false;
  static #combatant = null;
  static #onTick = null;

  /**
   * Start the countdown for a combatant's turn.
   * Clears any existing timer first.
   * @param {Object} combatant — WodCombatant
   * @param {number} durationSeconds — countdown duration
   * @param {Object} [options={}] — { onTick }
   */
  static start(combatant, durationSeconds, options = {}) {
    TurnTimer.stop();
    TurnTimer.#remaining = durationSeconds;
    TurnTimer.#combatant = combatant;
    TurnTimer.#paused = false;
    TurnTimer.#onTick = options.onTick ?? null;
    TurnTimer.#interval = setInterval(TurnTimer.#tick, 1000);
  }

  /**
   * Pause countdown. Timer keeps remaining time.
   */
  static pause() {
    if (TurnTimer.#interval && !TurnTimer.#paused) {
      clearInterval(TurnTimer.#interval);
      TurnTimer.#interval = null;
      TurnTimer.#paused = true;
    }
  }

  /**
   * Resume countdown from where it paused.
   */
  static resume() {
    if (TurnTimer.#paused && TurnTimer.#remaining > 0) {
      TurnTimer.#paused = false;
      TurnTimer.#interval = setInterval(TurnTimer.#tick, 1000);
    }
  }

  /**
   * Stop and clear the timer without advancing.
   */
  static stop() {
    if (TurnTimer.#interval) {
      clearInterval(TurnTimer.#interval);
      TurnTimer.#interval = null;
    }
    TurnTimer.#remaining = 0;
    TurnTimer.#paused = false;
    TurnTimer.#combatant = null;
    TurnTimer.#onTick = null;
  }

  /** @returns {number} seconds remaining */
  static get remaining() {
    return TurnTimer.#remaining;
  }

  /** @returns {boolean} */
  static get isPaused() {
    return TurnTimer.#paused;
  }

  /** @returns {boolean} */
  static get isRunning() {
    return TurnTimer.#interval !== null && !TurnTimer.#paused;
  }

  /**
   * Internal tick — decrements and checks expiry.
   */
  static #tick() {
    TurnTimer.#remaining--;

    if (TurnTimer.#onTick) {
      TurnTimer.#onTick(TurnTimer.#remaining);
    }

    if (TurnTimer.#remaining <= 0) {
      const combatant = TurnTimer.#combatant;
      TurnTimer.stop();

      // Auto-pass on expiry
      if (combatant && game.wod?.combat?.resolveAction) {
        game.wod.combat.resolveAction(combatant, { actionId: "pass" });
      }

      WodHooks.callSequential(WOD_HOOKS.TURN_TIMER_EXPIRED, { combatant });
    }
  }
}
