/**
 * WodSettings — Centralized Settings (PROP-004)
 * All system settings registered here. All access via typed static getters.
 * No bare game.settings.get("wodsystem", ...) elsewhere in the codebase.
 *
 * STORY-046: All optional-rule settings consolidated here.
 * Organized by section: Core, Damage & Soak, Combat Actions, Recovery, Magick, Spatial, Narrative.
 */
import { setRememberedRulings } from "../combat/domain/effect-catalog.js";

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
    // Wound penalties on rolls made from the character sheet (combat rolls always apply them)
    WodSettings.#reg("sheetRollWoundPenalties", Boolean, true);

    // --- Magick ---
    WodSettings.#reg("hollywoodReality", Boolean, false);
    WodSettings.#reg("advancedCountermagickEnabled", Boolean, false);
    WodSettings.#reg("magickDodgeEnabled", Boolean, false);
    // HDYDT optional rule "A Bit of Spirit?" — spirit-rooted practices add Spirit 2 (the GM ticks it per cast)
    WodSettings.#reg("bitOfSpirit", Boolean, false);
    // PROP-016 (19-3): book picks the GM chose to remember for this world (rulingId → { pick, label, optionLabel })
    game.settings.register("wodsystem", "bookRulings", {
      scope: "world", config: false, type: Object, default: {},
      onChange: (v) => setRememberedRulings(v),
    });

    // --- Spatial Awareness ---
    WodSettings.#reg("spatialAwarenessEnabled", Boolean, true);
    WodSettings.#reg("tokenFacingEnabled", Boolean, true);

    // --- Roll Record (PROP-013) — every roll and combat interaction, saved to the world folder ---
    WodSettings.#reg("recordRolls", Boolean, true);

    // --- Narrative ---
    WodSettings.#reg("psychologicalAftermath", Boolean, false);

    // --- Encounters ---
    // Follow the turn: pan to the token whose turn it is, select your own (per user)
    WodSettings.#reg("followTurn", Boolean, true, { scope: "client" });

    // --- UI / styling ---
    // STORY-11.11 Phase 0: rollback flag for the character-sheet CSS cleanup.
    // When true, the frozen pre-cleanup CSS in `styles/legacy/` is injected on top
    // of the live bundle, restoring 2026-04-26-baseline behavior.
    WodSettings.#reg("useLegacyStylesheets", Boolean, false, {
      scope: "client",
      onChange: () => {
        // Hot-toggle: ask the user to refresh so the page-level <link> tags reflect the change.
        ui.notifications?.info?.("Legacy stylesheets toggled — refresh the page (F5) to apply.");
      },
    });

    // STORY-12.3: Global flag for the v2 UI overhaul. When true, the v2 stylesheets
    // and ui-v2 entrypoint are loaded; when false (default), the legacy UI runs.
    // All-or-nothing rollout — no per-feature flags.
    WodSettings.#reg("useNewUI", Boolean, false, {
      scope: "client",
      onChange: () => {
        ui.notifications?.info?.("New UI toggled — refresh the page (F5) to apply.");
      },
    });

    // --- Migration (hidden, not shown in settings UI) ---
    game.settings.register("wodsystem", "specialtyMigrationComplete", {
      scope: "world",
      config: false,
      type: Boolean,
      default: false,
    });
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

  // --- Roll Record ---
  // --- Book rulings (PROP-016) ---
  static get bookRulings() { return game.settings.get("wodsystem", "bookRulings") ?? {}; }
  static async setBookRulings(map) { return game.settings.set("wodsystem", "bookRulings", map ?? {}); }
  /** Load the remembered picks into the catalog (on ready; the setting's onChange keeps them in sync). */
  static syncBookRulings() { try { setRememberedRulings(WodSettings.bookRulings); } catch { /* settings not ready */ } }

  static get recordRolls() { return game.settings.get("wodsystem", "recordRolls") !== false; }

  // --- Core ---
  static get followTurn() { return game.settings.get("wodsystem", "followTurn") !== false; }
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
  static get sheetRollWoundPenalties() { return game.settings.get("wodsystem", "sheetRollWoundPenalties"); }
  static get standoffEnabled() { return game.settings.get("wodsystem", "standoffEnabled"); }

  // --- Recovery ---
  static get patchEmUpEnabled() { return game.settings.get("wodsystem", "patchEmUpEnabled"); }

  // --- Magick ---
  static get hollywoodReality() { return game.settings.get("wodsystem", "hollywoodReality"); }
  static get advancedCountermagickEnabled() { return game.settings.get("wodsystem", "advancedCountermagickEnabled"); }
  static get magickDodgeEnabled() { return game.settings.get("wodsystem", "magickDodgeEnabled"); }
  static get bitOfSpirit() { return game.settings.get("wodsystem", "bitOfSpirit"); }

  // --- Spatial Awareness ---
  static get spatialAwarenessEnabled() { return game.settings.get("wodsystem", "spatialAwarenessEnabled"); }
  static get tokenFacingEnabled() { return game.settings.get("wodsystem", "tokenFacingEnabled"); }

  // --- Narrative ---
  static get psychologicalAftermath() { return game.settings.get("wodsystem", "psychologicalAftermath"); }

  // --- UI / styling ---
  static get useLegacyStylesheets() { return game.settings.get("wodsystem", "useLegacyStylesheets"); }
  static get useNewUI() { return game.settings.get("wodsystem", "useNewUI"); }

  // --- Migration ---
  static get specialtyMigrationComplete() { return game.settings.get("wodsystem", "specialtyMigrationComplete"); }
}
