/**
 * WodPreRollDialog — GM Pre-Roll Intercept (ADR-017).
 * Shown to GM before any roll when intercept is ON or requiresGmInput is true.
 * Returns adjusted roll context or null (cancel = abort action).
 *
 * STORY-052: Domain contract + context adjustment logic.
 * Actual Foundry Dialog rendering deferred to runtime.
 */
export class WodPreRollDialog {
  /**
   * Prompt the GM to review and optionally adjust a roll context.
   * @param {Actor} actor — the actor about to roll
   * @param {Object} rollContext — computed roll parameters
   * @param {Object} [options={}] — { isSpellCast }
   * @returns {Promise<AdjustedRollContext|null>} — null = GM cancelled
   */
  static async prompt(actor, rollContext, options = {}) {
    // Build the review data for the dialog
    const reviewData = WodPreRollDialog.buildReviewData(actor, rollContext, options);

    // In Foundry runtime: this opens a Dialog and awaits GM input.
    // Domain layer returns the review data for the UI to render.
    return {
      reviewData,
      // Default: pass through unchanged (runtime dialog overrides this)
      adjustedContext: { ...rollContext },
    };
  }

  /**
   * Build the data model shown in the pre-roll review dialog.
   * @param {Actor} actor
   * @param {Object} rollContext
   * @param {Object} options
   * @returns {PreRollReviewData}
   */
  static buildReviewData(actor, rollContext, options = {}) {
    return {
      actorName: actor?.name ?? "Unknown",
      actionId: rollContext.actionId,
      computedPool: rollContext.pool ?? 0,
      computedDifficulty: rollContext.difficulty ?? 6,
      modifiers: rollContext.modifiers ?? [],
      damageType: rollContext.damageType ?? null,
      isSpellCast: options.isSpellCast ?? rollContext.requiresClassification ?? false,
      classification: rollContext.classification ?? null,
      interceptReason: rollContext.interceptReason ?? "GM Intercept enabled",
      // Specialty fields from roll context (auto-detected by action handlers)
      specialty: rollContext.specialty ?? false,
      specialtyText: rollContext.specialtyText ?? rollContext.specialtySource ?? "",
      // Adjustable fields
      poolAdjustment: 0,
      difficultyAdjustment: 0,
      quintessenceSpend: 0,
      conditionsToAdd: [],
      conditionsToRemove: [],
      gmNote: "",
    };
  }

  /**
   * Apply GM adjustments to a roll context.
   * Called when GM clicks [Roll] in the dialog.
   * @param {Object} rollContext — original context
   * @param {Object} adjustments — GM adjustments from dialog
   * @returns {Object} — adjusted context
   */
  static applyAdjustments(rollContext, adjustments = {}) {
    const adjusted = { ...rollContext };

    // Pool adjustment
    if (adjustments.poolAdjustment) {
      adjusted.pool = Math.max(0, (adjusted.pool ?? 0) + adjustments.poolAdjustment);
    }

    // Difficulty adjustment
    if (adjustments.difficultyAdjustment) {
      adjusted.difficulty = Math.max(2, Math.min(10,
        (adjusted.difficulty ?? 6) + adjustments.difficultyAdjustment
      ));
    }

    // Quintessence spending (reduces difficulty by 1 per point, max -3)
    if (adjustments.quintessenceSpend > 0) {
      const qReduction = Math.min(adjustments.quintessenceSpend, 3);
      adjusted.difficulty = Math.max(2, (adjusted.difficulty ?? 6) - qReduction);
      adjusted.quintessenceSpent = qReduction;
    }

    // Specialty override (GM can toggle specialty on/off)
    if (adjustments.specialtyOverride !== undefined) {
      adjusted.specialty = !!adjustments.specialtyOverride;
    }

    // Classification override (spells only)
    if (adjustments.classification && rollContext.requiresClassification) {
      adjusted.classification = adjustments.classification;
    }

    // GM note (for narration)
    if (adjustments.gmNote) {
      adjusted.gmNote = adjustments.gmNote;
    }

    adjusted.intercepted = true;
    return adjusted;
  }

  /**
   * Check if intercept should fire for this context.
   * @param {Object} rollContext
   * @param {boolean} gmInterceptEnabled — WodCombat.system.gmIntercept
   * @returns {boolean}
   */
  static shouldIntercept(rollContext, gmInterceptEnabled) {
    if (rollContext.requiresGmInput) return true;
    if (gmInterceptEnabled) return true;
    return false;
  }
}
