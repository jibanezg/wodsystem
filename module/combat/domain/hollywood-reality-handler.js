import { WOD_HOOKS, WodHooks } from "../../hooks/wod-hooks.js";

/**
 * HollywoodRealityHandler — Classification override for vulgar spells (R43).
 * When active, surfaces a GM prompt to reclassify vulgar Effects as coincidental.
 * This is a narrative classification tool, NOT a dice modifier.
 *
 * ADR-019: Only applies when snapshot.capabilities.canCastEffects is true.
 */
export class HollywoodRealityHandler {
  /**
   * Check if a vulgar spell should be offered for Hollywood Reality reclassification.
   * @param {Object} spellContext — { classification, effectName, spheres, ... }
   * @param {Object} [options={}] — { hollywoodRealityEnabled }
   * @returns {{ eligible: boolean, reason?: string }}
   */
  static checkEligibility(spellContext, options = {}) {
    if (!options.hollywoodRealityEnabled) {
      return { eligible: false, reason: "Hollywood Reality is disabled" };
    }

    if (spellContext.classification !== "vulgar" && spellContext.classification !== "vulgar-witnessed") {
      return { eligible: false, reason: "Effect is not vulgar" };
    }

    return { eligible: true };
  }

  /**
   * Apply a coincidental override to a spell context.
   * Called when GM chooses [Coincidental] in the prompt.
   * @param {Object} spellContext — mutable context object
   * @returns {HollywoodRealityResult}
   */
  static applyOverride(spellContext) {
    const oldClassification = spellContext.classification;
    const oldDifficulty = spellContext.difficulty ?? 0;

    // Override to coincidental — difficulty drops by 1 (vulgar base is highest sphere + 4/5, coincidental is + 3)
    spellContext.classification = "coincidental";
    const newDifficulty = Math.max(3, oldDifficulty - 1);
    spellContext.difficulty = newDifficulty;

    return {
      overridden: true,
      oldClassification,
      newClassification: "coincidental",
      oldDifficulty,
      newDifficulty,
      effectName: spellContext.effectName ?? "Unknown Effect",
    };
  }

  /**
   * No-op when GM keeps vulgar classification.
   * @param {Object} spellContext
   * @returns {HollywoodRealityResult}
   */
  static keepVulgar(spellContext) {
    return {
      overridden: false,
      oldClassification: spellContext.classification,
      newClassification: spellContext.classification,
      oldDifficulty: spellContext.difficulty ?? 0,
      newDifficulty: spellContext.difficulty ?? 0,
      effectName: spellContext.effectName ?? "Unknown Effect",
    };
  }
}
