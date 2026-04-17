import { ManeuverRegistry } from "../domain/maneuver-registry.js";
import { registerGeneralStunts } from "../domain/general-stunts.js";
import { CombatSnapshot } from "../combat-snapshot.js";

/**
 * WodStuntPickerDialog — Cinematic stunt selection UI (STORY-042).
 * Opens when a player clicks a stunt-eligible action button.
 * Returns a ManeuverConfig for the selected stunt, or null (cancelled).
 *
 * Foundry Dialog rendering deferred to runtime.
 */
export class WodStuntPickerDialog {
  static #registry = null;

  static getRegistry() {
    if (!WodStuntPickerDialog.#registry) {
      const r = new ManeuverRegistry();
      registerGeneralStunts(r);
      WodStuntPickerDialog.#registry = r;
    }
    return WodStuntPickerDialog.#registry;
  }

  /**
   * Prompt the player to pick a stunt.
   * @param {Actor} actor
   * @param {string} actionId — triggering action
   * @param {Object} [context={}] — { stuntsEnabled }
   * @returns {Promise<ManeuverConfig|null>}
   */
  static async prompt(actor, actionId, context = {}) {
    const registry = WodStuntPickerDialog.getRegistry();
    const snapshot = CombatSnapshot.from(actor);
    const dialogData = WodStuntPickerDialog.buildDialogData(actor, actionId, registry, snapshot, context);
    return { dialogData, selectedStunt: null };
  }

  /**
   * Build the data model for the stunt picker.
   */
  static buildDialogData(actor, actionId, registry, snapshot, context = {}) {
    const available = registry.getAvailable(actionId, snapshot, { ...context, stuntsEnabled: true });

    const rows = available.map((def, idx) => {
      const config = registry.compute(def.id, snapshot, context);
      return {
        index: idx + 1,
        id: def.id,
        label: def.label,
        pool: config?.pool ?? 0,
        difficulty: config?.difficulty ?? 6,
        specialEffects: config?.specialEffects ?? [],
        description: def.description ?? "",
      };
    });

    return {
      actionId,
      actorName: actor?.name ?? "Actor",
      rows,
    };
  }
}
