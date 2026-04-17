/**
 * WodCombat — Extends Foundry's Combat document with WoD-specific schema.
 * No combat logic lives here — this is data shape only + turn order.
 * Logic lives in WodCombatManager (STORY-033).
 *
 * Schema additions:
 *  - system.swiftMode: boolean (default: false) — Swift as a Sword Blow toggle
 *  - system.combatMode: string (default: "standard") — combat mode identifier
 *  - system.autoRerollInitiative: boolean (default: true) — auto-reroll each round
 *  - system.gmIntercept: boolean (default: false) — GM pre-roll intercept toggle (ADR-017)
 */
export class WodCombat extends Combat {

  /** @override */
  _initialize(options) {
    super._initialize?.(options);
    // Ensure system defaults exist
    this.system = foundry.utils.mergeObject({
      swiftMode: false,
      combatMode: "standard",
      autoRerollInitiative: true,
      gmIntercept: false,
    }, this.system || {});
  }

  /**
   * Override turn order sort.
   * Default: highest initiative first (standard Foundry behavior).
   * When reverseDeclarationOrder is ON: lowest initiative first (declares first).
   *
   * IMPORTANT: Resolution order (STORY-062) always uses highest-first regardless
   * of this setting — it sorts by stored initiative values, not turn order.
   * This ONLY affects the declaration turn sequence in the tracker.
   *
   * @override
   */
  _sortCombatants(a, b) {
    const ia = Number.isNumeric(a.initiative) ? a.initiative : -Infinity;
    const ib = Number.isNumeric(b.initiative) ? b.initiative : -Infinity;

    // Check setting — must use try/catch because this can be called before settings are ready
    let reverse = false;
    try {
      reverse = game.settings?.get?.("wodsystem", "reverseDeclarationOrder") ?? false;
    } catch { /* settings not ready yet */ }

    // When setting is OFF (default): highest initiative declares first (Foundry standard)
    // When setting is ON: lowest initiative declares first (M20 purist — declare blind)
    return (reverse ? (ia - ib) : (ib - ia)) || (a.id > b.id ? 1 : -1);
  }

  /**
   * Schema fields for WodCombat.
   */
  static get SYSTEM_DEFAULTS() {
    return {
      swiftMode: false,
      combatMode: "standard",
      autoRerollInitiative: true,
      gmIntercept: false,
    };
  }
}
