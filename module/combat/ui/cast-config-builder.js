import { CombatSnapshot } from "../combat-snapshot.js";

/**
 * CastConfigBuilder — Computes the data model for WodCastDialog.
 * Handles instrument bonuses, difficulty breakdown, Technocrat gate,
 * combat mode routing, and Quintessence/Willpower spending.
 *
 * STORY-018: Domain logic for the cast dialog.
 * ADR-017: Classification is ALWAYS GM's determination — player never sets it.
 * ADR-019: Capability-based gate (canCastEffects, requiresInstrumentsToCast).
 */
export class CastConfigBuilder {
  /** Maximum difficulty reduction from any source. */
  static MAX_DIFF_REDUCTION = 3;

  /**
   * Check if an actor can open the cast dialog.
   * @param {Object} snapshot — CombatSnapshot
   * @returns {{ canCast: boolean, reason?: string }}
   */
  static checkEligibility(snapshot) {
    if (!snapshot?.capabilities?.canCastEffects) {
      return { canCast: false, reason: "No Arete or Primal Utility — cannot cast" };
    }
    return { canCast: true };
  }

  /**
   * Check if instruments are required (Technocrat gate).
   * @param {Object} snapshot
   * @returns {boolean}
   */
  static requiresInstruments(snapshot) {
    return snapshot?.capabilities?.requiresInstrumentsToCast ?? false;
  }

  /**
   * Get available instruments from actor items + biography.
   * @param {Object} actor — live actor or snapshot with items
   * @returns {InstrumentOption[]}
   */
  static getInstruments(actor) {
    const instruments = [];

    // Item-based instruments
    const items = actor.items ?? [];
    for (const item of items) {
      const inst = item.system?.instrument;
      if (!inst?.isInstrument) continue;
      instruments.push({
        id: item.id ?? item._id,
        name: item.name,
        source: "item",
        isPersonalized: inst.isPersonalized ?? false,
        isUnique: inst.isUnique ?? false,
        sphereAffinity: inst.sphereAffinity ?? null,
      });
    }

    return instruments;
  }

  /**
   * Compute instrument difficulty bonus.
   * @param {InstrumentOption[]} selectedInstruments
   * @param {string[]} selectedSpheres — spheres being used for this cast
   * @returns {{ bonus: number, breakdown: string[] }}
   */
  static computeInstrumentBonus(selectedInstruments, selectedSpheres = []) {
    let bonus = 0;
    const breakdown = [];

    for (const inst of selectedInstruments) {
      let instBonus = 0;
      const isSpecialized = inst.sphereAffinity && selectedSpheres.includes(inst.sphereAffinity);

      if (inst.isUnique && isSpecialized) {
        instBonus = -2; // Unique + specialized stack (R03)
        breakdown.push(`${inst.name}: −2 (unique + specialized)`);
      } else {
        if (inst.isUnique) {
          instBonus -= 1;
          breakdown.push(`${inst.name}: −1 (unique)`);
        }
        if (isSpecialized) {
          instBonus -= 1;
          breakdown.push(`${inst.name}: −1 (specialized)`);
        }
        if (inst.isPersonalized && instBonus === 0) {
          instBonus = -1;
          breakdown.push(`${inst.name}: −1 (personalized)`);
        }
      }

      bonus += instBonus;
    }

    // Cap at max reduction
    bonus = Math.max(-CastConfigBuilder.MAX_DIFF_REDUCTION, bonus);

    return { bonus, breakdown };
  }

  /**
   * Build the complete difficulty breakdown for display.
   * @param {Object} params
   * @returns {DifficultyBreakdown}
   */
  static buildDifficultyBreakdown(params = {}) {
    const {
      instrumentBonus = 0,
      quintessenceSpend = 0,
      isFastCast = false,
      isUsingFocusWeapon = false,
      noInstrumentsUsed = false,
      requiresInstruments = false,
    } = params;

    const modifiers = [];

    // Fast-cast penalty (in combat, unless weapon IS an instrument)
    if (isFastCast && !isUsingFocusWeapon) {
      modifiers.push({ label: "Fast-cast (combat)", value: 1 });
    }

    // Instrument bonus (capped at -3)
    if (instrumentBonus < 0) {
      modifiers.push({ label: "Instruments", value: instrumentBonus });
    }

    // No instruments penalty (mages who normally use them)
    if (noInstrumentsUsed && !requiresInstruments) {
      // This is a GM-discretion penalty, not auto-applied for mages
      // Technocrats can't cast at all without instruments (blocked at dialog level)
    }

    // Quintessence spending (capped at -3)
    const qReduction = Math.min(quintessenceSpend, CastConfigBuilder.MAX_DIFF_REDUCTION);
    if (qReduction > 0) {
      modifiers.push({ label: "Quintessence", value: -qReduction });
    }

    const totalModifier = modifiers.reduce((sum, m) => sum + m.value, 0);

    return {
      baseLabel: "Highest Sphere + ? (pending GM classification)",
      modifiers,
      totalModifier,
    };
  }

  /**
   * Build the SpellResolver config from dialog inputs.
   * @param {Object} inputs — dialog form values
   * @returns {Object} — config for SpellResolver
   */
  static buildSpellConfig(inputs = {}) {
    return {
      spheres: inputs.spheres ?? [],
      intent: inputs.intent ?? "",
      castMode: inputs.castMode ?? "effect",
      instrumentBonus: inputs.instrumentBonus ?? 0,
      quintessenceSpent: Math.min(inputs.quintessenceSpend ?? 0, CastConfigBuilder.MAX_DIFF_REDUCTION),
      willpowerSpent: inputs.willpowerSpend ? 1 : 0,
      isRote: inputs.isRote ?? false,
      isFastCast: inputs.isFastCast ?? false,
      requiresGmInput: true,
      requiresClassification: true,
      interceptReason: "Spell cast requires GM classification (ADR-017)",
    };
  }

  /**
   * Get the SpellResolver method name for a combat mode.
   * @param {string} castMode
   * @returns {string}
   */
  static getResolverMethod(castMode) {
    const map = {
      effect: "resolveEffect",
      vaf: "resolveViolenceAsFocus",
      vem: "resolveViolenceEnhancesMagick",
      mev: "resolveMagickEnhancesViolence",
    };
    return map[castMode] ?? "resolveEffect";
  }
}
