/**
 * Ranged weapons — pure rules (no Foundry calls): range bands, dodge difficulty, ammunition.
 *
 * M20 Range: the listed Range (yards) is the weapon's medium effective range — difficulty 6
 * (or the weapon's own difficulty). Up to twice the Range: difficulty 8 (+2). Within 2 metres
 * (table ruling; the book says two yards): point-blank, difficulty 4 (−2). Beyond twice the Range the weapon can't reach.
 *
 * M20 Dodging: a hand-to-hand strike is easy to dodge (5); firearms at close range are far
 * harder (9 or 10). Only a dodge works against firearms — bullets can't be blocked or parried.
 * Table ruling (2026-12-02): dodging gunfire means diving for cover, so it needs cover within
 * reach (the GM confirms), and the difficulty is 10 − 1 per 2 yards (one space) of distance,
 * never below 6; touching tokens are always 10.
 *
 * M20 Ammunition (combat-rules R13 + Reloading): single shot = 1 round, three-round burst = 3,
 * full-auto needs at least half a clip and empties it. Reloading a clip (or a speed-loader)
 * takes one action. The sheet's CLP field is the capacity ("17+1" = 18); AMMO is what's loaded.
 */

import { selectWeapon, asWeapon } from "./weapon-profiles.js";
import { reloadKind } from "../../items/feature-registry.js";

// Point-blank: M20 says "within two yards"; this table rules within 2 metres (2.19 yd).
export const POINT_BLANK_METERS = 2;
export const POINT_BLANK_YARDS = POINT_BLANK_METERS / 0.9144;
export const RANGE_BAND_DELTA = { "point-blank": -2, normal: 0, long: 2 };
export const DODGE_DIFFICULTY = { handToHand: 5, firearmPointBlank: 10, firearmMin: 6, firearmUnmeasured: 8, ranged: 6 };
const METERS_PER_YARD = 0.9144;

/** Sheet RNG text → yards (null when the weapon has no listed range: "-", "", "Str x3"…). */
export function parseRangeYards(range) {
  const n = parseFloat(String(range ?? "").replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
}

export const metersToYards = (meters) => Number(meters) / METERS_PER_YARD;

/**
 * @param {number|null} distanceYards — null when the distance couldn't be measured
 * @param {number|null} rangeYards — the weapon's listed Range
 * @returns {"point-blank"|"normal"|"long"|"out-of-range"|null}
 */
export function rangeBand(distanceYards, rangeYards) {
  if (distanceYards == null || !Number.isFinite(distanceYards)) return null;
  if (distanceYards <= POINT_BLANK_YARDS + 1e-6) return "point-blank";
  if (rangeYards == null) return "normal";
  if (distanceYards <= rangeYards + 1e-6) return "normal";
  if (distanceYards <= rangeYards * 2 + 1e-6) return "long";
  return "out-of-range";
}

/**
 * Do two tokens touch on the grid (side or corner)? Touching is always point-blank, even when a
 * diagonal measures a little over 2 m. Rects are { x, y, w, h } in pixels; elevation in grid units.
 */
export function tokensTouch(a, b, gridSize, gridDistance = 1) {
  if (!a || !b || !(gridSize > 0)) return false;
  const cells = (r) => ({
    x0: Math.round(r.x / gridSize), y0: Math.round(r.y / gridSize),
    x1: Math.round(r.x / gridSize) + Math.max(1, Math.round(r.w / gridSize)) - 1,
    y1: Math.round(r.y / gridSize) + Math.max(1, Math.round(r.h / gridSize)) - 1,
  });
  const A = cells(a), B = cells(b);
  const gapX = Math.max(0, Math.max(A.x0, B.x0) - Math.min(A.x1, B.x1) - 1);
  const gapY = Math.max(0, Math.max(A.y0, B.y0) - Math.min(A.y1, B.y1) - 1);
  const sameLevel = Math.abs((Number(a.elevation) || 0) - (Number(b.elevation) || 0)) <= gridDistance + 1e-6;
  return gapX === 0 && gapY === 0 && sameLevel;
}

/** Difficulty change for the band, relative to the weapon's base difficulty. */
export function rangeBandDelta(band) {
  return RANGE_BAND_DELTA[band] ?? 0;
}

/** Firearms (as opposed to bows and thrown weapons) — the categories with clips and fire modes. */
export const FIREARM_CATEGORIES = ["ranged-gun", "ranged-military"];
export const isFirearm = (system) => FIREARM_CATEGORIES.includes(system?.weapon_category);

/**
 * Dodge difficulty for the attack being dodged.
 * @param {"melee"|"ranged"|string} attackType
 * @param {{ firearm?: boolean, band?: string|null }} [opts]
 */
export function dodgeDifficulty(attackType, { firearm = false, band = null, distanceYards = null } = {}) {
  if (attackType !== "ranged") return DODGE_DIFFICULTY.handToHand;
  if (!firearm) return DODGE_DIFFICULTY.ranged; // bows, thrown weapons: you can see them coming
  // Point-blank (touching, diagonals included, or within 2 m) is always 10
  if (band === "point-blank") return DODGE_DIFFICULTY.firearmPointBlank;
  if (distanceYards == null || !Number.isFinite(distanceYards)) return DODGE_DIFFICULTY.firearmUnmeasured;
  return Math.max(DODGE_DIFFICULTY.firearmMin, DODGE_DIFFICULTY.firearmPointBlank - Math.floor(distanceYards / 2 + 1e-6));
}

/** Dodging gunfire needs cover within reach (table ruling). */
export const dodgeNeedsCover = (defenseActionId, attackType, firearm) =>
  defenseActionId === "dodge" && attackType === "ranged" && !!firearm;

/** Block and Parry only work against hand-to-hand attacks. */
export const defenseWorksAgainst = (defenseActionId, attackType) =>
  attackType !== "ranged" || !["block", "parry"].includes(defenseActionId);

/** CLP text → capacity ("17+1" → 18, "6" → 6); null = the weapon doesn't use a clip. */
export function clipCapacity(clip) {
  const text = String(clip ?? "").trim();
  if (!/^\d+(\s*\+\s*\d+)?$/.test(text)) return null;
  return text.split("+").reduce((sum, part) => sum + parseInt(part, 10), 0);
}

/**
 * Rounds the weapon / mode holds: its CLP, or 1 for a bow / crossbow left at "-" (one arrow or
 * bolt nocked — code review 2026-12-12). null = nothing to track (thrown weapons, melee).
 */
export function capacityOf(system = {}) {
  const capacity = clipCapacity(system?.clip);
  if (capacity != null) return capacity;
  return ["nock", "crossbow"].includes(reloadKind(system ?? {})) ? 1 : null;
}

/** Rounds loaded right now; a weapon never fired yet counts as fully loaded. null = no clip. */
export function loadedRounds(system = {}) {
  const capacity = capacityOf(system);
  if (capacity == null) return null;
  const n = Number(system.ammo);
  if (system.ammo === null || system.ammo === undefined || system.ammo === "" || !Number.isFinite(n)) return capacity;
  return Math.max(0, Math.min(capacity, Math.floor(n)));
}

/**
 * Rounds a shot uses, or why it can't be fired.
 * @returns {{ rounds: number } | { error: string }}
 */
export function roundsForShot(system, fireMode = "single") {
  const loaded = loadedRounds(system);
  if (loaded == null) return { rounds: 0 }; // thrown weapons: nothing to track
  const capacity = capacityOf(system);
  if (loaded === 0) return { error: "empty" };
  if (fireMode === "burst") return loaded >= 3 ? { rounds: 3 } : { error: "burst" };
  // Full-auto and strafing (full-auto hosed across several targets) empty the clip
  if (fireMode === "autofire" || fireMode === "strafe") return loaded * 2 >= capacity ? { rounds: loaded } : { error: "autofire" };
  return { rounds: 1 };
}

/** Spare clips: blank = not tracked (unlimited); a number = how many are left. */
export function spareClips(system = {}) {
  const v = system.spare_clips;
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : null;
}

/**
 * Reload: fill to capacity, using one spare clip when spares are tracked.
 * @returns {{ ammo: number, spare_clips?: number } | { error: string }}
 */
export function reload(system = {}) {
  const capacity = capacityOf(system);
  if (capacity == null) return { error: "no-clip" };
  if (loadedRounds(system) >= capacity) return { error: "full" };
  const spares = spareClips(system);
  // A spare clip / speed-loader used up becomes an empty one (refilled later: refillClip)
  const spent = { spent_clips: spentClips(system) + 1 };
  // STORY-13.7: the weapon's / mode's reload feature decides (bow / XBOW / revolver read as one)
  const kind = reloadKind(system);
  // M20 bows: SPARE counts arrows / bolts. A bow is nocked and drawn as one action (no roll,
  // no dice lost — that's a gun rule); a crossbow takes a whole turn to ready, whatever the skill.
  if (kind === "nock" || kind === "crossbow") {
    if (spares === 0) return { error: "no-arrows" };
    const base = spares == null ? { ammo: capacity } : { ammo: capacity, spare_clips: spares - 1 };
    return kind === "crossbow" ? { ...base, fullTurn: true, crossbow: true } : { ...base, nock: true };
  }
  // M20 revolvers: a primed speed-loader (SPARE) goes in as one action; without one the gun is
  // loaded bullet by bullet — a full turn, no other actions that turn.
  if (kind === "revolver") {
    if (spares != null && spares > 0) return { ammo: capacity, spare_clips: spares - 1, speedLoader: true, ...spent };
    return { ammo: capacity, fullTurn: true };
  }
  // Loaded one round at a time (tube magazines, single-shot launchers loaded by hand): the whole turn
  // SPARE counts loose rounds here (blank = not tracked); none left, nothing to load
  if (kind === "bulletByBullet") {
    if (spares === 0) return { error: "no-spares" };
    if (spares == null) return { ammo: capacity, fullTurn: true, byHand: true };
    const loaded = loadedRounds(system) ?? 0;
    const n = Math.min(spares, capacity - loaded);
    return { ammo: loaded + n, spare_clips: spares - n, fullTurn: true, byHand: true };
  }
  if (spares === 0) return { error: "no-spares" };
  return spares == null ? { ammo: capacity } : { ammo: capacity, spare_clips: spares - 1, ...spent };
}

/**
 * A reload (clip / speed-loader) or a bow's nock declared earlier this turn: the shot after it
 * may be declared even though the weapon is empty right now (it's loaded by the time it fires).
 */
export const reloadDeclared = (declarations = []) =>
  declarations.some(d => d?.actionId === "reload" && (d.quickReload || d.nock));

/** The weapon keys ("itemId" / "itemId:modeId") a reload / nock declared this turn loads. */
export const reloadedWeaponKeys = (declarations = []) => new Set(declarations
  .filter(d => d?.actionId === "reload" && (d.quickReload || d.nock) && d.weaponKey)
  .map(d => d.weaponKey));

/** Bows (long, short, hunting, crossbows): Dexterity + Archery. */
export const isBow = (system) => system?.weapon_category === "ranged-bow";
/** Crossbows: a bow with the XBOW box ticked (or a crossbow reload feature) — a whole turn to ready. */
export const isCrossbow = (system) => reloadKind(system) === "crossbow";
/** M20: Archery 3+ nocks, draws and looses as a single action. */
export const ARCHERY_QUICK_SHOT = 3;

/** Empty clips / speed-loaders carried (spent by Reload, refilled by Refill). */
export function spentClips(system = {}) {
  const n = Number(system.spent_clips);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
}

/**
 * M20: "Reloading a spent clip or speed-loader with fresh bullets requires a Dexterity +
 * Firearms roll (difficulty 6) and an entire turn." Only when spares are tracked (blank SPARE
 * = unlimited, nothing to refill) and there's an empty one.
 * @returns {{ spare_clips: number, spent_clips: number } | { error: string }}
 */
export function refillClip(system = {}) {
  if (!isFirearm(system) || clipCapacity(system.clip) == null) return { error: "no-clip" };
  const spares = spareClips(system);
  if (spares == null) return { error: "untracked" };
  const spent = spentClips(system);
  if (spent <= 0) return { error: "none-spent" };
  return { spare_clips: spares + 1, spent_clips: spent - 1 };
}

/**
 * Archery 3+ with an un-nocked bow: the shot nocks, draws and looses in one action, using an
 * arrow from SPARE. null when that doesn't apply; { error } when there's no arrow left.
 */
export function quickShot(system = {}, archery = 0) {
  if (reloadKind(system) !== "nock" || (Number(archery) || 0) < ARCHERY_QUICK_SHOT) return null;
  if (loadedRounds(system) !== 0) return null;
  const spares = spareClips(system);
  if (spares === 0) return { error: "no-arrows" };
  return spares == null ? { autoNock: true } : { autoNock: true, spare_clips: spares - 1 };
}

/**
 * The ranged weapon an attack uses — same pick as AttackRangedAction: the chosen weapon /
 * profile (key), else the first equipped ranged one. `system` holds the profile's stats.
 */
export function equippedRangedWeapon(items = [], key = null) {
  return asWeapon(selectWeapon(items, "ranged", key));
}
