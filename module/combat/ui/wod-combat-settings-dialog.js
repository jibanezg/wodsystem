/**
 * WodCombatSettingsDialog — GM-only in-tracker dialog for optional rule toggles.
 * Gear button in tracker header opens this dialog.
 * Single instance — calling open() twice reuses the same window.
 *
 * STORY-046: Surfaces all optional-rule toggles as live-saving checkboxes.
 * Settings are registered in WodSettings.register().
 */
export class WodCombatSettingsDialog {
  static #instance = null;

  /**
   * Setting definitions organized by section.
   * Each entry: { key, type, label }
   */
  static SECTIONS = [
    {
      label: "Core",
      settings: [
        { key: "swiftMode", type: "checkbox" },
        { key: "autoRerollInitiative", type: "checkbox" },
        { key: "timerEnabled", type: "checkbox" },
        { key: "timerDuration", type: "number" },
        { key: "defenseTimeout", type: "number" },
      ],
    },
    {
      label: "Damage & Soak",
      settings: [
        { key: "cinematicDamage", type: "checkbox" },
        { key: "weaponLengthEnabled", type: "checkbox" },
      ],
    },
    {
      label: "Combat Actions",
      settings: [
        { key: "stuntsEnabled", type: "checkbox" },
        { key: "knockoutRules", type: "checkbox" },
        { key: "mookRules", type: "checkbox" },
        { key: "drunkenStyleEnabled", type: "checkbox" },
        { key: "standoffEnabled", type: "checkbox" },
      ],
    },
    {
      label: "Recovery",
      settings: [
        { key: "patchEmUpEnabled", type: "checkbox" },
        { key: "sheetRollWoundPenalties", type: "checkbox" },
      ],
    },
    {
      label: "Magick",
      settings: [
        { key: "hollywoodReality", type: "checkbox" },
        { key: "advancedCountermagickEnabled", type: "checkbox" },
        { key: "magickDodgeEnabled", type: "checkbox" },
      ],
    },
    {
      label: "Spatial Awareness",
      settings: [
        { key: "spatialAwarenessEnabled", type: "checkbox" },
        { key: "tokenFacingEnabled", type: "checkbox" },
      ],
    },
    {
      label: "Narrative",
      settings: [
        { key: "psychologicalAftermath", type: "checkbox" },
      ],
    },
  ];

  /**
   * Open the dialog. Single-instance — reuses existing window.
   * GM-only guard.
   * @returns {WodCombatSettingsDialog|null}
   */
  static open() {
    if (!game.user?.isGM) return null;

    if (WodCombatSettingsDialog.#instance) {
      WodCombatSettingsDialog.#instance.bringToTop?.();
      return WodCombatSettingsDialog.#instance;
    }

    WodCombatSettingsDialog.#instance = new WodCombatSettingsDialog();
    return WodCombatSettingsDialog.#instance;
  }

  /**
   * Close the dialog and clear instance reference.
   */
  static close() {
    WodCombatSettingsDialog.#instance = null;
  }

  /**
   * Get the current instance (for testing).
   * @returns {WodCombatSettingsDialog|null}
   */
  static get instance() {
    return WodCombatSettingsDialog.#instance;
  }

  /**
   * Handle a setting change (live save).
   * @param {string} key — setting key
   * @param {*} value — new value
   */
  static async onSettingChange(key, value) {
    await game.settings.set("wodsystem", key, value);
  }

  /**
   * Get all setting keys across all sections.
   * @returns {string[]}
   */
  static getAllSettingKeys() {
    return WodCombatSettingsDialog.SECTIONS.flatMap(s => s.settings.map(r => r.key));
  }
}
