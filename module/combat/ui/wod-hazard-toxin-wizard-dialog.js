import { HAZARD_TYPES, TOXIN_TYPES } from "../domain/hazard-toxin-registry.js";
import { EnvironmentalHazardApplicator } from "../domain/environmental-hazard-applicator.js";
import { ToxinApplicator } from "../domain/toxin-applicator.js";

/**
 * WodHazardToxinWizardDialog — Multi-step GM wizard for applying hazards and toxins (STORY-056).
 * Accessible from the 🔥 button in the combat tracker header.
 *
 * Step 1: Choose category (Hazard or Toxin/Drug)
 * Step 2: Pick a type from the registry
 * Step 3: Configure params (blast power, area, etc.) and select affected combatants
 * Step 4: Confirm and apply
 *
 * Routes to EnvironmentalHazardApplicator.apply() for hazards,
 * ToxinApplicator.apply() for toxins/drugs.
 *
 * Foundry Dialog rendering deferred to runtime.
 */
export class WodHazardToxinWizardDialog {
  static #instance = null;

  static open() {
    if (WodHazardToxinWizardDialog.#instance) {
      WodHazardToxinWizardDialog.#instance.bringToTop?.();
      return WodHazardToxinWizardDialog.#instance;
    }
    const inst = new WodHazardToxinWizardDialog();
    WodHazardToxinWizardDialog.#instance = inst;
    return inst;
  }

  static close() {
    WodHazardToxinWizardDialog.#instance = null;
  }

  /**
   * Build step 1 data (category selection).
   */
  static buildStep1Data() {
    return {
      step: 1,
      categories: [
        { id: "hazard", label: "Environmental Hazard", icon: "💥" },
        { id: "toxin", label: "Toxin / Drug", icon: "☠️" },
      ],
    };
  }

  /**
   * Build step 2 data (type selection).
   * @param {string} category — "hazard" or "toxin"
   */
  static buildStep2Data(category) {
    const types = category === "hazard" ? HAZARD_TYPES : TOXIN_TYPES;
    return {
      step: 2,
      category,
      types,
    };
  }

  /**
   * Build step 3 data (params + combatant selection).
   * @param {string} category
   * @param {string} typeId
   * @param {Object[]} [combatants=[]] — available combatants
   */
  static buildStep3Data(category, typeId, combatants = []) {
    const types = category === "hazard" ? HAZARD_TYPES : TOXIN_TYPES;
    const typeDef = types.find(t => t.id === typeId);

    return {
      step: 3,
      category,
      typeDef,
      combatants: combatants.map(c => ({
        id: c.id,
        name: c.name ?? c.actor?.name ?? "Combatant",
        selected: false,
      })),
      params: typeDef?.params ?? [],
    };
  }

  /**
   * Apply a configured hazard or toxin to selected targets.
   * @param {string} category
   * @param {string} typeId
   * @param {Object} params — configured parameters
   * @param {Object[]} targets — selected actor targets
   * @returns {Promise<Object[]>} — results per target
   */
  static async apply(category, typeId, params, targets) {
    const results = [];
    for (const target of targets) {
      if (category === "hazard") {
        const result = await EnvironmentalHazardApplicator.apply(target, {
          hazardType: typeId,
          ...params,
        });
        results.push({ actorId: target.id, result });
      } else {
        const types = TOXIN_TYPES;
        const toxinDef = types.find(t => t.id === typeId);
        if (toxinDef) {
          const result = await ToxinApplicator.apply(target, {
            pool: toxinDef.rating,
            difficulty: toxinDef.difficulty,
            damageType: toxinDef.damageType,
            drugConditionId: toxinDef.drugConditionId,
            ...params,
          });
          results.push({ actorId: target.id, result });
        }
      }
    }
    return results;
  }
}
