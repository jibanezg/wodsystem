/**
 * Roll adjustments — pure helpers behind the sheet roll dialog's quick controls
 * (bonus/penalty dice, difficulty stepper, spend Willpower). No Foundry UI imports,
 * so it is unit-testable.
 */

/** Modifier type understood by WodDicePool: +N successes that 1s never cancel. */
export const WILLPOWER_MODIFIER_TYPE = "willpower";

export const MIN_DIFFICULTY = 2;
export const MAX_DIFFICULTY = 10;

/**
 * Temporary Willpower pool an actor can spend, or null if the actor has none
 * (e.g. Spirits, whose Willpower is a single rating rather than a spendable pool).
 * @param {Actor} actor
 * @returns {{ current: number, permanent: number, path: string } | null}
 */
export function getSpendableWillpower(actor) {
  const wp = actor?.system?.miscellaneous?.willpower;
  if (!wp || wp.temporary === undefined || wp.temporary === null) return null;
  return {
    current: Math.max(0, Number(wp.temporary) || 0),
    permanent: Math.max(0, Number(wp.permanent) || 0),
    path: "system.miscellaneous.willpower.temporary",
  };
}

export function clampDifficulty(value) {
  const n = Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : 6;
  return Math.max(MIN_DIFFICULTY, Math.min(MAX_DIFFICULTY, n));
}

/**
 * Modifiers contributed by the dialog's quick controls, in WodDicePool's
 * legacy (instance API) vocabulary.
 * @param {{ diceBonus?: number, spendWillpower?: boolean, labels?: { dice?: string, willpower?: string } }} opts
 * @returns {Array<{name: string, type: string, value: number, quick: true}>}
 */
export function buildQuickModifiers({ diceBonus = 0, spendWillpower = false, labels = {} } = {}) {
  const mods = [];
  const dice = Math.trunc(Number(diceBonus) || 0);
  if (dice !== 0) {
    mods.push({ name: labels.dice ?? "Situational dice", type: "poolBonus", value: dice, quick: true });
  }
  if (spendWillpower) {
    mods.push({ name: labels.willpower ?? "Willpower", type: WILLPOWER_MODIFIER_TYPE, value: 1, quick: true });
  }
  return mods;
}

/** Rolls wounds never reduce (same list as the "Wounded" status effect's exclusions). */
export const WOUND_EXEMPT_TRAITS = ["arete", "enlightenment", "torment", "willpower", "faith"];

/**
 * Penalties the roll window applies on its own:
 *  - wound penalty (if the GM's setting is on, the roll isn't exempt, and Willpower isn't spent
 *    to ignore it — M20: a Willpower point lets a character ignore wound penalties for a turn)
 *  - armor's Dexterity penalty, when Dexterity is in the pool
 * @param {{ woundPenalty?: number, armorPenalty?: number, traits?: Array<{name: string}|string>,
 *           applyWounds?: boolean, ignoreWounds?: boolean, labels?: {wound?: string, armor?: string} }} opts
 * @returns {{ modifiers: Array, woundApplies: boolean, armorApplies: boolean }}
 */
export function automaticPenalties({ woundPenalty = 0, armorPenalty = 0, traits = [], applyWounds = true, ignoreWounds = false, labels = {} } = {}) {
  const names = (traits ?? []).map(t => String(t?.name ?? t ?? "").trim().toLowerCase());
  const wound = Math.min(0, Math.trunc(Number(woundPenalty) || 0));
  const armor = Math.max(0, Math.trunc(Number(armorPenalty) || 0));
  const woundApplies = applyWounds && wound < 0 && !names.some(n => WOUND_EXEMPT_TRAITS.includes(n));
  const armorApplies = armor > 0 && names.includes("dexterity");
  const modifiers = [];
  if (woundApplies && !ignoreWounds) modifiers.push({ name: labels.wound ?? "Wound penalty", type: "poolBonus", value: wound, auto: true });
  if (armorApplies) modifiers.push({ name: labels.armor ?? "Armor (Dexterity)", type: "poolBonus", value: -armor, auto: true });
  return { modifiers, woundApplies, armorApplies };
}

/**
 * What the roll will look like once every modifier is applied — mirrors the
 * clamping in WodDicePool so the dialog preview matches the chat card.
 * @param {{ basePool: number, difficulty: number, modifiers?: Array<{type: string, value: number}> }} opts
 * @returns {{ pool: number, difficulty: number, autoSuccesses: number, autoFails: number, willpowerSuccesses: number }}
 */
export function previewRoll({ basePool = 0, difficulty = 6, modifiers = [] } = {}) {
  let pool = Number(basePool) || 0;
  let diff = Number(difficulty) || 6;
  let autoSuccesses = 0;
  let autoFails = 0;
  let willpowerSuccesses = 0;
  for (const mod of modifiers) {
    const v = Number(mod?.value) || 0;
    switch (mod?.type) {
      case "poolBonus":
      case "dice":
        pool += v; break;
      case "difficultyMod":
      case "difficulty":
        diff += v; break;
      case "autoSuccess":
        autoSuccesses += v; break;
      case "autoFail":
        autoFails += v; break;
      case WILLPOWER_MODIFIER_TYPE:
        willpowerSuccesses += Math.max(0, v); break;
      default:
        pool += v; // same legacy fallback as WodDicePool
    }
  }
  return {
    pool: Math.max(1, pool),
    difficulty: clampDifficulty(diff),
    autoSuccesses,
    autoFails,
    willpowerSuccesses,
  };
}
