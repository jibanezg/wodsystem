/**
 * Rituals in a fight (Project Lead 2026-12-16): an Effect that needs more successes than the caster has
 * dice is cast as a ritual over consecutive turns — and the GM says whether that's possible in this fight.
 *
 * The rules are M20 core "Rituals, Rolls, and Extended Successes" (Magic.md L1925–2109, pp.538–540):
 * - "a ritual allows you to roll until you get the number of successes your mage's Effect requires" (L1962–1963)
 * - Maximum rolls: "equal to your permanent Willpower Trait plus your Arete" (L2042–2044)
 * - Failed rolls: "Each failed roll … adds +1 to the difficulty of those subsequent rolls"; past 9 "a +1
 *   difficulty adds one more success to the total you need" (L2069–2079)
 * - Botches: "spend one turn, a temporary Willpower point, and one previously rolled success" to hold it
 *   together, then "+1"; "A second botch, however, spells immediate disaster" (L2080–2087)
 * - Interference: "a Willpower roll, difficulty 8, or else botch the entire deal … proceeds as if there had
 *   been a botch rolled; a second turn of interference brings … the ritual to a crashing halt" (L2088–2094)
 * - Paradox: "every roll after the first one adds one point of Paradox … If the ritual concludes successfully,
 *   then those extra points of Paradox go away"; a botch adds them to the backlash; "does not reset after a
 *   botch" (L2095–2109)
 * Project Lead 2026-12-16: a turn without a ritual roll ends it — the successes are lost and the extra
 * Paradox goes away (unless a botch was waiting to be held: then nothing held it, and it blows up).
 * Not built: Stamina per hour and Rite / Ceremony (hours, not turns); the two-Effects limit (L2052–2063).
 */

/** Flag holding a ritual in progress on the caster. */
export const RITUAL_FLAG = "castRitual";

/** Successes the whole cast needs: the Effect, +1 per extra target, +1 per Duration level (Dividing Successes). */
export function castTotal({ needed = 1, targets = 1, area = false, extraDuration = 0 } = {}) {
  return Math.max(1, Number(needed) || 1)
    + (area ? 0 : Math.max(0, (Number(targets) || 1) - 1))
    + Math.max(0, Math.trunc(Number(extraDuration) || 0));
}

/** More successes than the dice she rolls: a ritual (Project Lead 2026-12-16). */
export const needsRitual = (total, pool) => (Number(total) || 0) > Math.max(0, Number(pool) || 0);

/** permanent Willpower + Arete (L2042–2044) */
export const ritualMaxRolls = (willpower, arete) => Math.max(1, (Number(willpower) || 0) + (Number(arete) || 0));

/**
 * The difficulty with the ritual's penalties (failed rolls, held botches). Past 9 each further +1 is one more
 * success needed instead (L2075–2079). A difficulty already above 9 stays as it was built.
 * @returns {{ difficulty: number, extraSuccesses: number }}
 */
export function ritualDifficulty(difficulty, penalty) {
  const d = Number(difficulty) || 6;
  const p = Math.max(0, Number(penalty) || 0);
  const ceiling = Math.max(9, d);
  const raw = d + p;
  return { difficulty: Math.min(raw, ceiling), extraSuccesses: Math.max(0, raw - ceiling) };
}

/** A new ritual's state. */
export function startRitual({ total, maxRolls, combatId = null, name = null, cast = null, targets = [], vulgarity = null }) {
  return { total, maxRolls, combatId, name, cast, targets, vulgarity,
    successes: 0, rolls: 0, penalty: 0, botches: 0, interferences: 0, holding: false,
    paradoxAdded: 0, paradoxKept: 0, lastRound: null };
}

/**
 * One ritual roll: the next state and what happened.
 * @param {object} state
 * @param {{ gained: number, botch: boolean, extraNeeded: number }} roll — successes this roll added (after
 *   countermagick); extraNeeded: successes the penalties past 9 add (ritualDifficulty)
 * @returns {{ state, outcome: "continue"|"done"|"holding"|"disaster"|"exhausted", paradoxNow: number }}
 *   paradoxNow: the extra point this roll adds (every roll after the first)
 */
export function ritualRoll(state, { gained = 0, botch = false, extraNeeded = 0 } = {}) {
  const s = { ...state };
  s.rolls += 1;
  const paradoxNow = s.rolls > 1 ? 1 : 0;
  s.paradoxAdded += paradoxNow;
  if (botch) {
    s.botches += 1;
    // the extra Paradox so far is taken for good (L2105–2109)
    s.paradoxKept += s.paradoxAdded;
    s.paradoxAdded = 0;
    if (s.botches >= 2) return { state: s, outcome: "disaster", paradoxNow };
    s.holding = true;
    return { state: s, outcome: "holding", paradoxNow };
  }
  const g = Math.max(0, Number(gained) || 0);
  s.successes += g;
  if (g <= 0) s.penalty += 1;
  if (s.successes >= s.total + Math.max(0, Number(extraNeeded) || 0)) return { state: s, outcome: "done", paradoxNow };
  if (s.rolls >= s.maxRolls) return { state: s, outcome: "exhausted", paradoxNow };
  return { state: s, outcome: "continue", paradoxNow };
}

/**
 * The turn spent holding a botched ritual together: a temporary Willpower point and one rolled success,
 * then +1 difficulty. Without them it blows up.
 * @returns {{ state, outcome: "continue"|"disaster" }}
 */
export function holdRitual(state, { willpower = 0 } = {}) {
  const s = { ...state };
  if ((Number(willpower) || 0) < 1 || s.successes < 1) return { state: s, outcome: "disaster" };
  s.successes -= 1;
  s.penalty += 1;
  s.holding = false;
  return { state: s, outcome: "continue" };
}

/**
 * Interference (L2088–2094): the Willpower roll at difficulty 8. Failed — the whole thing botches.
 * Passed — as if a botch was rolled (held next turn); a second turn of it ends the ritual in disaster.
 * @returns {{ state, outcome: "holding"|"disaster" }}
 */
export function interfere(state, { passed }) {
  const s = { ...state };
  s.interferences += 1;
  if (!passed || s.interferences >= 2) return { state: s, outcome: "disaster" };
  s.botches += 1;
  s.paradoxKept += s.paradoxAdded;
  s.paradoxAdded = 0;
  if (s.botches >= 2) return { state: s, outcome: "disaster" };
  s.holding = true;
  return { state: s, outcome: "holding" };
}
