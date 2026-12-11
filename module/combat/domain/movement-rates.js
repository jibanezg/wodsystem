/**
 * Movement rates — pure rules (no Foundry calls). M20 Movement Rates (combat-rules R02):
 *
 *   Walk  7 yards per turn
 *   Jog   12 + Dexterity yards per turn
 *   Run   20 + (3 × Dexterity) yards per turn   — the most a character can move in a turn
 *
 * Characters at the Injured Health Level or worse move at half their normal rate;
 * an Incapacitated character can't move.
 */

export const MOVEMENT_BANDS = ["walk", "jog", "run"];

/** Ruler colours: green walk, amber jog, red run, grey = beyond reach. */
export const MOVEMENT_COLORS = { walk: 0x4caf50, jog: 0xffb300, run: 0xe53935, over: 0x616161 };

const INJURED_LEVEL_INDEX = 2; // Bruised, Hurt, Injured, ...

/**
 * @param {Object} params
 * @param {number} params.dexterity
 * @param {Array<{marked?: boolean}>} [params.healthLevels] — the health track, best → worst
 * @param {boolean} [params.incapacitated]
 * @returns {{ walk: number, jog: number, run: number, halved: boolean }} yards per turn
 */
export function movementRates({ dexterity = 0, healthLevels = [], incapacitated = false } = {}) {
  const dex = Math.max(0, Number(dexterity) || 0);
  if (incapacitated) return { walk: 0, jog: 0, run: 0, halved: false };
  const halved = !!healthLevels?.[INJURED_LEVEL_INDEX]?.marked;
  const factor = halved ? 0.5 : 1;
  return {
    walk: 7 * factor,
    jog: (12 + dex) * factor,
    run: (20 + 3 * dex) * factor,
    halved,
  };
}

/**
 * Which pace a cumulative distance this turn corresponds to.
 * @returns {"walk"|"jog"|"run"|"over"}
 */
export function movementBand(yards, rates) {
  const d = Number(yards) || 0;
  const eps = 1e-6;
  if (d <= rates.walk + eps) return "walk";
  if (d <= rates.jog + eps) return "jog";
  if (d <= rates.run + eps) return "run";
  return "over";
}

/** Yards still available this turn (never negative). */
export function remainingYards(usedYards, rates) {
  return Math.max(0, rates.run - (Number(usedYards) || 0));
}

/**
 * M20: a character can move up to half her running distance in a turn and still act without
 * penalty; past that, each action that turn loses one die per yard moved beyond half.
 * @returns {number} dice lost (0 or more)
 */
export function movementActionPenalty(yards, rates) {
  const excess = (Number(yards) || 0) - (rates?.run ?? 0) / 2;
  return excess > 1e-6 ? Math.floor(excess + 1e-6) : 0;
}
