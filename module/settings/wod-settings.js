/**
 * WodSettings — Centralized Settings (PROP-004)
 * All system settings registered here. All access via typed static getters.
 * No bare game.settings.get("wodsystem", ...) elsewhere in the codebase.
 *
 * STORY-046: All optional-rule settings consolidated here.
 * Organized by section: Core, Damage & Soak, Combat Actions, Recovery, Magick, Spatial, Narrative.
 */
export class WodSettings {
  static register() {
    // --- Core ---
    WodSettings.#reg("swiftMode", Boolean, false);
    WodSettings.#reg("autoRerollInitiative", Boolean, true);
    WodSettings.#reg("timerEnabled", Boolean, false);
    WodSettings.#reg("timerDuration", Number, 60, { range: { min: 15, max: 300, step: 15 } });
    WodSettings.#reg("defenseTimeout", Number, 30, { range: { min: 0, max: 120, step: 5 } });

    // --- Declaration Order ---
    WodSettings.#reg("reverseDeclarationOrder", Boolean, false, {
      onChange: () => {
        // Force combat to re-sort turns when this setting changes
        if (game.combat) {
          game.combat.setupTurns();
          game.combat.collection?.render();
          ui.combat?.render();
        }
      },
    });

    // --- Damage & Soak ---
    WodSettings.#reg("cinematicDamage", Boolean, false);
    WodSettings.#reg("weaponLengthEnabled", Boolean, false);

    // --- Combat Actions ---
    WodSettings.#reg("stuntsEnabled", Boolean, false);
    WodSettings.#reg("knockoutRules", Boolean, false);
    WodSettings.#reg("mookRules", Boolean, false);
    WodSettings.#reg("drunkenStyleEnabled", Boolean, false);
    WodSettings.#reg("standoffEnabled", Boolean, false);

    // --- Recovery ---
    WodSettings.#reg("patchEmUpEnabled", Boolean, false);

    // --- Magick ---
    WodSettings.#reg("hollywoodReality", Boolean, false);
    WodSettings.#reg("advancedCountermagickEnabled", Boolean, false);
    WodSettings.#reg("magickDodgeEnabled", Boolean, false);

    // --- Spatial Awareness ---
    WodSettings.#reg("spatialAwarenessEnabled", Boolean, true);
    WodSettings.#reg("tokenFacingEnabled", Boolean, true);

    // --- Narrative ---
    WodSettings.#reg("psychologicalAftermath", Boolean, false);
  }

  /**
   * Register a single setting with consistent defaults.
   * @param {string} key
   * @param {Function} type — Boolean, Number, String
   * @param {*} defaultValue
   * @param {Object} [extra={}] — additional config (range, choices, etc.)
   */
  static #reg(key, type, defaultValue, extra = {}) {
    game.settings.register("wodsystem", key, {
      name: game.i18n.localize(`WODSYSTEM.Settings.${key}.Name`),
      hint: game.i18n.localize(`WODSYSTEM.Settings.${key}.Hint`),
      scope: "world",
      config: true,
      type,
      default: defaultValue,
      ...extra,
    });
  }

  // --- Core ---
  static get swiftMode() { return game.settings.get("wodsystem", "swiftMode"); }
  static get autoRerollInitiative() { return game.settings.get("wodsystem", "autoRerollInitiative"); }
  static get timerEnabled() { return game.settings.get("wodsystem", "timerEnabled"); }
  static get timerDuration() { return game.settings.get("wodsystem", "timerDuration"); }
  static get defenseTimeout() { return game.settings.get("wodsystem", "defenseTimeout"); }

  // --- Declaration Order ---
  static get reverseDeclarationOrder() { return game.settings.get("wodsystem", "reverseDeclarationOrder"); }

  // --- Damage & Soak ---
  static get cinematicDamage() { return game.settings.get("wodsystem", "cinematicDamage"); }
  static get weaponLengthEnabled() { return game.settings.get("wodsystem", "weaponLengthEnabled"); }

  // --- Combat Actions ---
  static get stuntsEnabled() { return game.settings.get("wodsystem", "stuntsEnabled"); }
  static get knockoutRules() { return game.settings.get("wodsystem", "knockoutRules"); }
  static get mookRules() { return game.settings.get("wodsystem", "mookRules"); }
  static get drunkenStyleEnabled() { return game.settings.get("wodsystem", "drunkenStyleEnabled"); }
  static get standoffEnabled() { return game.settings.get("wodsystem", "standoffEnabled"); }

  // --- Recovery ---
  static get patchEmUpEnabled() { return game.settings.get("wodsystem", "patchEmUpEnabled"); }

  // --- Magick ---
  static get hollywoodReality() { return game.settings.get("wodsystem", "hollywoodReality"); }
  static get advancedCountermagickEnabled() { return game.settings.get("wodsystem", "advancedCountermagickEnabled"); }
  static get magickDodgeEnabled() { return game.settings.get("wodsystem", "magickDodgeEnabled"); }

  // --- Spatial Awareness ---
  static get spatialAwarenessEnabled() { return game.settings.get("wodsystem", "spatialAwarenessEnabled"); }
  static get tokenFacingEnabled() { return game.settings.get("wodsystem", "tokenFacingEnabled"); }

  // --- Narrative ---
  static get psychologicalAftermath() { return game.settings.get("wodsystem", "psychologicalAftermath"); }
}
