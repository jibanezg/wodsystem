/**
 * WodCountermagickDialog — Advanced Countermagick mode selector (STORY-049).
 * Opens when a Mage/Technocrat clicks the countermagick action.
 * Lets the player select one of four advanced modes when advancedCountermagickEnabled is true.
 *
 * Modes:
 *  - standard: Default countermagick (Arete/sphere pool, diff 7)
 *  - protective: Intercept attacks aimed at allies
 *  - offensive: Reflect attacks back at caster
 *  - anti-magick: Harden reality against target's next casting
 *  - unweaving: Dismantle an existing persistent Effect
 *
 * Foundry Dialog rendering deferred to runtime.
 */
export class WodCountermagickDialog {
  static MODES = [
    { id: "standard",    label: "Standard Countermagick",  hint: "Sphere-based defense (difficulty 7)" },
    { id: "protective",  label: "Protective Countermagick", hint: "Intercept spells targeting allies" },
    { id: "offensive",   label: "Offensive Countermagick",  hint: "Reflect attack back at the caster" },
    { id: "anti-magick", label: "Anti-Magick",              hint: "Harden reality against next casting" },
    { id: "unweaving",   label: "Unweaving",                hint: "Dismantle a persistent Effect" },
  ];

  /**
   * Prompt the mage to select a countermagick mode.
   * @param {Actor} caster
   * @param {Object} [context={}] — { advancedEnabled, targetActor }
   * @returns {Promise<{ mode: string }|null>}
   */
  static async prompt(caster, context = {}) {
    const dialogData = WodCountermagickDialog.buildDialogData(caster, context);
    return { dialogData, selectedMode: "standard" };
  }

  static buildDialogData(caster, context = {}) {
    const advancedEnabled = context.advancedEnabled ?? false;
    const modes = advancedEnabled
      ? WodCountermagickDialog.MODES
      : WodCountermagickDialog.MODES.filter(m => m.id === "standard");

    const arete = caster?.system?.arete ?? 0;
    const pool = arete; // base countermagick pool

    return {
      casterName: caster?.name ?? "Mage",
      pool,
      modes,
      advancedEnabled,
      targetName: context.targetActor?.name ?? null,
    };
  }
}
