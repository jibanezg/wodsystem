import { WOD_HOOKS, WodHooks } from "../../hooks/wod-hooks.js";

/**
 * MookResolver — Mook Rules domain logic (R45a/R45b).
 *
 * R45a: General Action Roll — single resisted roll vs. mook wave.
 * R45b: Mook-a-Palooza — mooks defeated at 4 health levels (Wounded or worse).
 *
 * DamageApplicator is NOT modified. Mook defeat is a post-damage threshold check.
 */
export class MookResolver {
  /** Mook defeat threshold: level index 3 (Wounded) or worse. */
  static DEFEAT_THRESHOLD = 3;

  /**
   * General Action Roll difficulty labels.
   */
  static DIFFICULTY_LABELS = {
    7: "Easy",
    8: "Challenging",
    9: "Hard",
    10: "Damn Near Impossible",
  };

  /**
   * Check if a mook is defeated after damage.
   * Called after DamageApplicator.apply() writes to the actor's real health.
   *
   * @param {Object} healthUpdate — result from DamageApplicator.apply()
   * @param {boolean} isMook — combatant.system.isMook
   * @param {boolean} mookRulesEnabled — WodSettings.mookRules
   * @returns {{ defeated: boolean }}
   */
  static checkDefeat(healthUpdate, isMook, mookRulesEnabled) {
    if (!isMook || !mookRulesEnabled) return { defeated: false };
    if (!healthUpdate?.newHealthState?.levels) return { defeated: false };

    const levels = healthUpdate.newHealthState.levels;
    // Find highest marked level index
    let highestMarked = -1;
    for (const level of levels) {
      if (level.marked && level.index > highestMarked) {
        highestMarked = level.index;
      }
    }

    // Wounded is index 3; Mauled=4, Crippled=5, Incapacitated=6
    const defeated = highestMarked >= MookResolver.DEFEAT_THRESHOLD;
    return { defeated, highestLevel: highestMarked };
  }

  /**
   * Resolve a General Action Roll (R45a).
   * Actor pool vs. mook pool at the given difficulty.
   *
   * @param {Object} params
   * @param {number} params.actorPool — actor's dice pool
   * @param {number} params.mookPool — mook wave's dice pool
   * @param {number} params.difficulty — 7/8/9/10
   * @param {string} params.actorName — for chat output
   * @returns {Promise<GeneralActionResult>}
   */
  static async resolveGeneralAction(params) {
    const { actorPool, mookPool, difficulty, actorName } = params;

    const actorRoll = await WodDicePool.roll({ pool: actorPool, difficulty });
    const mookRoll = await WodDicePool.roll({ pool: mookPool, difficulty });

    const actorNet = actorRoll.successes ?? 0;
    const mookNet = mookRoll.successes ?? 0;
    const actorWins = actorNet > mookNet;
    const tie = actorNet === mookNet;

    const result = {
      actorRoll,
      mookRoll,
      actorSuccesses: actorNet,
      mookSuccesses: mookNet,
      actorWins,
      tie,
      difficulty,
      difficultyLabel: MookResolver.DIFFICULTY_LABELS[difficulty] ?? `Diff ${difficulty}`,
      actorName: actorName ?? "Actor",
    };

    await WodHooks.callSequential(
      WOD_HOOKS.GENERAL_ACTION_RESOLVED,
      result
    );

    return result;
  }
}
