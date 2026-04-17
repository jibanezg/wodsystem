/**
 * WodMagickDodgeDialog — Reflexive Magick Dodge declaration UI (STORY-050 / R17).
 * Shown to a qualifying Mage/Technocrat before explosion damage is applied.
 * Player declares which sphere to use for the reflexive dodge (Entropy/Forces/Life/Matter/Time).
 * Non-blocking: if player ignores or declines, explosion proceeds normally.
 *
 * Foundry Dialog rendering deferred to runtime.
 */
export class WodMagickDodgeDialog {
  static QUALIFYING_SPHERES = ["entropy", "forces", "life", "matter", "time"];

  /**
   * Prompt the mage to declare a magick dodge.
   * @param {Actor} mage
   * @param {Object} explosion — { pool, damageType, sourceDescription }
   * @returns {Promise<{ sphere: string, pool: number }|null>} — null = no dodge
   */
  static async prompt(mage, explosion) {
    const dialogData = WodMagickDodgeDialog.buildDialogData(mage, explosion);
    if (!dialogData.canDodge) return null;
    return { dialogData, selectedSphere: null };
  }

  static buildDialogData(mage, explosion) {
    const spheres = mage?.system?.spheres ?? {};
    const qualifying = WodMagickDodgeDialog.QUALIFYING_SPHERES
      .filter(s => (spheres[s] ?? 0) >= 2)
      .map(s => ({
        id: s,
        label: s.charAt(0).toUpperCase() + s.slice(1),
        rating: spheres[s],
        pool: (mage?.system?.arete ?? 0) + (spheres[s] ?? 0),
      }));

    return {
      mageName: mage?.name ?? "Mage",
      explosion,
      qualifying,
      canDodge: qualifying.length > 0,
      timeout: 20,
    };
  }
}
