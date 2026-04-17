import { SpatialDetector } from "../domain/spatial-detector.js";

/**
 * WodSpatialSuggestionsPanel — Non-blocking spatial suggestion panel (STORY-057 / ADR-022).
 * Detects positional relationships between tokens (flanking, rear, cover, range, elevation,
 * multiple opponents) and shows the GM a list of suggested status effects.
 * GM accepts or denies each suggestion. Accepted effects are applied via CoreEffectsManager.
 * Never auto-applies — GM is always final authority (ADR-017).
 *
 * Shown as a non-modal panel alongside the combat tracker.
 * Foundry rendering deferred to runtime.
 */
export class WodSpatialSuggestionsPanel {
  static #instance = null;

  static open() {
    if (WodSpatialSuggestionsPanel.#instance) {
      WodSpatialSuggestionsPanel.#instance.bringToTop?.();
      return WodSpatialSuggestionsPanel.#instance;
    }
    const inst = new WodSpatialSuggestionsPanel();
    WodSpatialSuggestionsPanel.#instance = inst;
    return inst;
  }

  static close() {
    WodSpatialSuggestionsPanel.#instance = null;
  }

  /**
   * Build the suggestion data for the current combat state.
   * @param {Object} attacker — token or actor
   * @param {Object} target — token or actor
   * @param {Object} [scene=null] — Foundry Scene (used for canvas distances)
   * @returns {SuggestionPanelData}
   */
  static buildSuggestions(attacker, target, scene = null) {
    const detections = SpatialDetector.detect(attacker, target, scene);

    const suggestions = detections.map(detection => ({
      conditionId: detection.conditionId,
      label: detection.label,
      description: detection.description ?? "",
      targetActor: detection.target === "target" ? target : attacker,
      direction: detection.direction ?? null,
      accepted: false,
      dismissed: false,
    }));

    return {
      attacker: attacker?.name ?? "Attacker",
      target: target?.name ?? "Target",
      suggestions,
      hasSuggestions: suggestions.length > 0,
    };
  }

  /**
   * Accept a suggestion — apply the condition via CoreEffectsManager.
   * @param {Object} suggestion — from buildSuggestions()
   * @returns {Promise<void>}
   */
  static async acceptSuggestion(suggestion) {
    const manager = game?.wod?.coreEffectsManager;
    if (!manager) return;
    await manager.enableCoreEffect(suggestion.targetActor, suggestion.conditionId);
  }
}
