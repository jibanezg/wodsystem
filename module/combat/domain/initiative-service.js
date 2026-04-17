/**
 * InitiativeService — M20 initiative rolling.
 * Formula: Dexterity + Wits + 1d10
 * Ties broken by Dexterity, then GM decision.
 *
 * Static methods only — no stored state.
 * Reads from CombatSnapshot; returns result (does NOT write to combatant).
 * ADR-009: Combat Domain Architecture
 */
export class InitiativeService {
  /**
   * Roll initiative for a combatant.
   * Initiative is a RAW SUM (Dex + Wits + 1d10), NOT a success-count roll.
   * @param {Object} snapshot - CombatSnapshot of the combatant
   * @returns {Promise<{total: number, dieResult: number, bonus: number, formula: string}>}
   */
  static async roll(snapshot) {
    const dex = snapshot.system?.attributes?.dexterity ?? 0;
    const wits = snapshot.system?.attributes?.wits ?? 0;
    const bonus = dex + wits;

    // Roll 1d10 — raw die result, not a success-count pool
    const roll = new Roll("1d10");
    await roll.evaluate();
    const dieResult = roll.dice?.[0]?.results?.[0]?.result ?? roll.total ?? 0;

    return {
      total: bonus + dieResult,
      dieResult,
      bonus,
      formula: `1d10 + ${bonus} (Dex ${dex} + Wits ${wits})`,
    };
  }

  /**
   * Roll initiative for a Spirit combatant.
   * Spirits use Willpower instead of Dex + Wits (R15).
   * @param {Object} snapshot - CombatSnapshot of the spirit combatant
   * @returns {Promise<{total: number, dieResult: number, bonus: number, formula: string}>}
   */
  static async rollSpirit(snapshot) {
    const willpower = snapshot.system?.attributes?.willpower ?? 0;

    const roll = new Roll("1d10");
    await roll.evaluate();
    const dieResult = roll.dice?.[0]?.results?.[0]?.result ?? roll.total ?? 0;

    return {
      total: willpower + dieResult,
      dieResult,
      bonus: willpower,
      formula: `1d10 + ${willpower} (Willpower)`,
    };
  }
}
