/**
 * What items do to an attack beyond its numbers (STORY-13.9, PROP-010 Q6) — pure, no Foundry globals.
 *
 *  - causesStatus: statuses the hit puts on the target (any status in the registry), when / for how
 *    long / unless resisted.
 *  - strengthMinimum: +1 difficulty per missing Strength dot (heavy weapons, the Bolan).
 *  - sight: after aiming its turns, −difficulty; a scope's dice on that aimed shot; night vision
 *    only in the dark. The weapon's own sight (Bolan laser) or an equipped sight item (mounted on
 *    `mounted_on`, else on any firearm) — the best one counts.
 *  - lingering damage from the round (Incendiary, Taser bullets): `after_hit` on the ammo item.
 */
import { featureEntries, featureParams } from "./feature-registry.js";

const FIREARM_CATEGORIES = new Set(["ranged-gun", "ranged-military"]);

/** The causesStatus entries of a weapon / mode's (effective) system data. */
export function statusCauses(system = {}) {
  return featureEntries(system, "causesStatus").filter(c => c.status);
}

/**
 * Does this cause fire, given the attack's result?
 * @param {Object} cause — causesStatus params
 * @param {{ netSuccesses: number, netDamage: number }} result
 */
export function causeTriggered(cause, { netSuccesses = 0, netDamage = 0 } = {}) {
  if (netSuccesses <= 0) return false;
  if (cause.when === "damage") return netDamage > 0;
  if (cause.when === "successes") return netSuccesses >= (Number(cause.minSuccesses) || 1);
  return true;
}

/** Turns the status lasts: fixed, or 1 per success (M20 tear gas); 0 = no timer. */
export function causeDuration(cause, netSuccesses = 0) {
  if (cause.perSuccess) return Math.max(1, Number(netSuccesses) || 0);
  return Math.max(0, Number(cause.duration) || 0);
}

/** Strength-minimum difficulty: +perDot for each dot short, with a label for the round summary. */
export function strengthPenalty(system = {}, strength = 0) {
  const p = featureParams(system, "strengthMinimum");
  if (!p) return null;
  const missing = Math.max(0, (Number(p.value) || 0) - (Number(strength) || 0));
  if (!missing) return null;
  return { label: `Strength ${strength} < ${p.value}`, type: "difficulty", value: missing * (Number(p.perDot) || 1) };
}

/**
 * Every sight on this shot: the weapon / mode's own `sight` feature, and equipped sight items
 * mounted on this weapon (or, with no mount set, on any firearm). A sight always lowers the
 * difficulty: one entered as "+2" counts as −2 (review 2026-12-12).
 * @returns {Array<{ name, difficulty, aimTurns, firstShotDice, darkOnly }>}
 */
export function sightsFor(items = [], weapon = null) {
  if (!weapon) return [];
  const sys = weapon.system ?? {};
  const candidates = [];
  const own = featureParams(sys, "sight");
  if (own) candidates.push({ name: `${weapon.name ?? "Weapon"} sight`, ...own });
  const weaponId = weapon._id ?? weapon.id ?? null;
  for (const i of items ?? []) {
    const s = i?.system ?? {};
    if (i?.type !== "gear" || s.subtype !== "sight" || !s.equipped) continue;
    if (s.mounted_on ? s.mounted_on !== weaponId : !FIREARM_CATEGORIES.has(sys.weapon_category)) continue;
    const p = featureParams(s, "sight");
    if (p) candidates.push({ name: i.name ?? "Sight", ...p });
  }
  return candidates.map(c => ({ ...c, difficulty: -Math.abs(Number(c.difficulty) || 0) }));
}

/** The sight that lowers the difficulty most (ignoring whether it works right now). */
export function sightFor(items = [], weapon = null) {
  const all = sightsFor(items, weapon);
  return all.length ? all.sort((a, b) => a.difficulty - b.difficulty)[0] : null;
}

/** What one sight gives this shot. */
function oneSight(sight, aimedTurns, isDark) {
  if (!sight) return [];
  if (sight.darkOnly && !isDark) return [];
  const needs = Math.max(0, Number(sight.aimTurns) || 0);
  const out = [];
  const diff = -Math.abs(Number(sight.difficulty) || 0);
  // The difficulty cut once aimed the turns it needs (none needed: always, e.g. night vision);
  // a scope's dice only on a shot that was aimed (M20: each new shot must be aimed again)
  if (diff && aimedTurns >= needs) out.push({ label: sight.name, type: "difficulty", value: diff });
  if (Number(sight.firstShotDice) && aimedTurns >= Math.max(1, needs)) out.push({ label: `${sight.name} (aimed shot)`, type: "dice", value: Number(sight.firstShotDice) });
  return out;
}

/**
 * What the sight(s) give this shot: the best one that WORKS now (aimed long enough, dark enough)
 * — a night scope in daylight doesn't hide the laser. `aimedTurns`: turns of Aim spent on it.
 * @param {Object|Array} sights — one sight or every candidate (sightsFor)
 * @returns {Array<{ label, type: "dice"|"difficulty", value }>}
 */
export function sightModifiers(sights, { aimedTurns = 0, isDark = false } = {}) {
  const list = (Array.isArray(sights) ? sights : [sights]).filter(Boolean);
  let best = [];
  let bestScore = 0;
  for (const s of list) {
    const mods = oneSight(s, aimedTurns, isDark);
    // a point of difficulty off is worth about two dice
    const score = mods.reduce((t, m) => t + (m.type === "difficulty" ? -m.value * 2 : m.value), 0);
    if (score > bestScore) { best = mods; bestScore = score; }
  }
  return best;
}

/**
 * The sights a shot may use, for the GM's Round Review (ADR-017: the GM sees what the roll will
 * get): "Laser sight −1 diff after 1 turn aiming; Night scope −2 diff (dark only)". "" = none.
 */
export function describeSights(sights = []) {
  return (sights ?? []).map(s => {
    const parts = [];
    const turns = Math.max(0, Number(s.aimTurns) || 0);
    if (Number(s.difficulty)) parts.push(`${-Math.abs(Number(s.difficulty))} diff${turns ? ` after ${turns} turn${turns === 1 ? "" : "s"} aiming` : ""}`);
    if (Number(s.firstShotDice)) parts.push(`+${Number(s.firstShotDice)} dice on an aimed shot`);
    if (s.darkOnly) parts.push("dark only");
    return parts.length ? `${s.name} ${parts.join(", ")}` : null;
  }).filter(Boolean).join("; ");
}

/**
 * Lingering damage from the round: { name, dice, levels, type, turns } or null.
 * Ammo `after_hit: { dice, type, turns, levels }` — `levels: true` means the number is levels, not dice.
 */
export function lingeringFromRound(round) {
  const a = round?.effects?.afterHit;
  if (!a || !(Number(a.dice) > 0) || !(Number(a.turns) > 0)) return null;
  return {
    name: round.name ?? "Round",
    dice: a.levels ? 0 : Number(a.dice),
    levels: a.levels ? Number(a.dice) : 0,
    type: ["B", "L", "A"].includes(a.type) ? a.type : "L",
    turns: Number(a.turns),
  };
}
