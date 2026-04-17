/**
 * WodGeneralActionRollDialog — GM dialog for Mook General Action Roll (STORY-047 / R45a).
 * Opens when the GM clicks "General Action Roll" on a mook-flagged combatant.
 * Lets the GM choose a difficulty (7=Easy, 8=Challenging, 9=Hard, 10=Near Impossible)
 * and see how many mooks are downed in a single resisted roll.
 *
 * Foundry Dialog rendering deferred to runtime.
 */
export class WodGeneralActionRollDialog {
  static DIFFICULTIES = [
    { value: 7, label: "Easy" },
    { value: 8, label: "Challenging" },
    { value: 9, label: "Hard" },
    { value: 10, label: "Near Impossible" },
  ];

  /**
   * Prompt the GM for a general action roll against a mook wave.
   * @param {Object} attacker — actor snapshot or actor
   * @param {Object[]} mooks — array of mook combatants
   * @returns {Promise<GeneralActionRollConfig|null>}
   */
  static async prompt(attacker, mooks) {
    const dialogData = WodGeneralActionRollDialog.buildDialogData(attacker, mooks);
    return { dialogData, selectedDifficulty: 8 };
  }

  static buildDialogData(attacker, mooks) {
    const pool = (attacker?.system?.attributes?.dexterity ?? 0)
      + (attacker?.system?.abilities?.brawl ?? 0);

    return {
      attackerName: attacker?.name ?? "Attacker",
      pool,
      mookCount: mooks?.length ?? 0,
      mookNames: (mooks ?? []).map(m => m.name ?? "Mook").join(", "),
      difficulties: WodGeneralActionRollDialog.DIFFICULTIES,
    };
  }
}
