/**
 * Shields and hands (M20 "Armor and Shields", 2026-12-11). Pure helpers, no Foundry globals.
 *
 * A shield is an armor item with `armor_type: "shield"` (TYPE select on the sheet's armor row):
 *   - hand-to-hand: an attacker facing it is +shield_difficulty (+1 or +2, by size) to hit
 *   - projectiles (bottles, rocks, bullets): it acts as armor, taking one success off the
 *     blow for every level of shield_rating
 *   - a mundane shield occupies a hand: no two-handed weapons while it's equipped
 *     (`shield_free_hand` = a magical shield that doesn't)
 *   - its Dexterity penalty (PEN) applies like armor's; it adds NO soak dice
 */

import { explicitFeature } from "./feature-registry.js";

const num = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

/** Is this armor item a shield? (Catalog shields made before the TYPE field have shield_rating.) */
export function isShield(system = {}) {
  if (system.armor_type === "shield" || explicitFeature(system, "shield")) return true;
  return (system.armor_type === undefined || system.armor_type === "")
    && system.shield_rating !== undefined && system.shield_rating !== null;
}

/** A shield's combat numbers. */
export function shieldStats(system = {}) {
  // A "shield" feature (STORY-13.7) wins over the sheet's shield boxes
  const f = explicitFeature(system, "shield");
  return {
    rating: Math.max(0, num(f ? f.rating : system.shield_rating)),
    // shield_block_bonus: the catalog's first name for the same number
    difficulty: Math.max(0, Math.min(2, num(f ? f.difficulty : (system.shield_difficulty ?? system.shield_block_bonus), 1))),
    soaksAggravated: system.soaks_aggravated === true,
    occupiesHand: system.shield_free_hand !== true,
  };
}

/**
 * The best shield an actor has equipped, or null.
 * @param {Array} items — actor items ({ type, name, system })
 */
export function equippedShield(items = []) {
  let best = null;
  for (const i of items ?? []) {
    // An armor item marked shield, or any item with a "shield" feature (STORY-13.7)
    if (!i?.system?.equipped || !isShield(i.system) || (i.type !== "armor" && !explicitFeature(i.system, "shield"))) continue;
    const s = { name: i.name, ...shieldStats(i.system) };
    if (!best || s.rating + s.difficulty > best.rating + best.difficulty) best = s;
    else if (s.occupiesHand) best.occupiesHand = true; // any mundane shield fills a hand
  }
  return best;
}

/** Does this weapon (or weapon profile's effective system) need both hands? */
export function isTwoHanded(system = {}) {
  const grips = explicitFeature(system ?? {}, "grips"); // a "grips" feature wins over the box
  return grips ? grips.twoHanded === true : system?.two_handed === true;
}

/**
 * M20 weapon-chart grips: how the off hand changes a weapon.
 *   two_hand_damage     — +N damage dice when wielded with both hands (Katana: +1)
 *   one_hand_difficulty — +N difficulty when used one-handed (Polearm: +2)
 * The off hand is taken when a mundane shield is equipped; otherwise the weapon is assumed
 * to be wielded with both hands when that helps.
 * @param {Object} weaponSystem — the weapon's (effective) system data
 * @param {Object|null} shield — snapshot.capabilities.shield
 * @returns {{ damage: number, difficulty: number, note: string|null }}
 */
export function gripModifiers(weaponSystem = {}, shield = null) {
  weaponSystem = weaponSystem ?? {};
  const offHandTaken = !!shield?.occupiesHand;
  const grips = explicitFeature(weaponSystem, "grips"); // a "grips" feature wins over the boxes
  const bonus = Math.max(0, num(grips ? grips.twoHandDamage : weaponSystem.two_hand_damage));
  const penalty = Math.max(0, num(grips ? grips.oneHandDifficulty : weaponSystem.one_hand_difficulty));
  if (offHandTaken) {
    return { damage: 0, difficulty: penalty, note: penalty ? `one-handed (shield): +${penalty} difficulty` : null };
  }
  return { damage: bonus, difficulty: 0, note: bonus ? `two-handed: +${bonus} damage` : null };
}

/**
 * The shield is brought to bear only against an attacker in front: not when the attacker
 * is flanking or behind (SpatialDetector conditions).
 */
export function shieldFacesAttacker(spatialModifiers = []) {
  return !(spatialModifiers ?? []).some(m => m?.conditionId === "flanked" || m?.conditionId === "rearExposed");
}
