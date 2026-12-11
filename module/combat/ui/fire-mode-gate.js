/**
 * Fire-mode gate — STORY-11.8.
 *
 * Pure helper (no Foundry globals) that derives the list of fire-mode options
 * available to an actor based on their first equipped firearm. Consumed by the
 * action palette panel to populate the Fire Mode dropdown.
 *
 * Canonical modes: "single", "burst", "autofire".
 * Gate rules (combat-rules.md R13):
 *   - single   — always, when any firearm is equipped
 *   - burst    — when the firearm has rate >= 3
 *   - autofire — when the firearm has auto_capable === true
 * Only `ranged-gun` and `ranged-military` categories count as firearms; bows
 * and thrown weapons never show the dropdown.
 */

import { FIREARM_CATEGORIES, clipCapacity, loadedRounds, equippedRangedWeapon } from "../domain/ranged-weapon.js";

/**
 * @param {Actor|{items: Array}|null} actor
 * @param {string|null} [weaponKey] — the weapon / profile chosen on the palette
 * @returns {{ hasFirearm: boolean, fireModes: string[] }}
 */
export function computeFireModes(actor, weaponKey = null) {
  const items = [...(actor?.items ?? [])].filter(i => i?.type === "weapon");
  const weapon = equippedRangedWeapon(items, weaponKey);
  const firearm = weapon
    && FIREARM_CATEGORIES.includes(weapon.system?.weapon_category)
    && clipCapacity(weapon.system?.clip) > 0 // clip is free text: "17+1", "6"
    ? weapon : null;
  if (!firearm) return { hasFirearm: false, fireModes: [] };

  const rate = Number(firearm.system?.rate);
  const safeRate = Number.isFinite(rate) ? rate : 0;
  // R13: a burst needs 3 rounds loaded; full-auto needs at least half a clip.
  const loaded = loadedRounds(firearm.system) ?? 0;
  const capacity = clipCapacity(firearm.system?.clip) ?? 0;
  const fireModes = ["single"];
  if (safeRate >= 3 && loaded >= 3) fireModes.push("burst");
  if (firearm.system?.auto_capable === true && loaded * 2 >= capacity && loaded > 0) {
    fireModes.push("autofire");
    fireModes.push("strafe"); // M20 full-auto strafing: one roll, successes split between targets
  }
  return { hasFirearm: true, fireModes };
}

/**
 * Why each firing maneuver can't be used right now with the chosen weapon / profile, so the
 * maneuver picker can show it greyed out with the reason instead of hiding it.
 * @returns {{ isGun: boolean, weaponName: string|null, reasons: Object<string, string|null> }}
 *   isGun — the chosen ranged weapon is a gun (bows / thrown never get firing maneuvers);
 *   reasons[mode] — null when the mode is available, otherwise what's missing.
 */
export function fireModeReasons(actor, weaponKey = null) {
  const items = [...(actor?.items ?? [])].filter(i => i?.type === "weapon");
  const weapon = equippedRangedWeapon(items, weaponKey);
  const isGun = !!weapon && FIREARM_CATEGORIES.includes(weapon.system?.weapon_category);
  const reasons = { burst: null, autofire: null, strafe: null };
  if (!isGun) return { isGun, weaponName: weapon?.name ?? null, reasons };

  const name = weapon.name;
  const capacity = clipCapacity(weapon.system?.clip) ?? 0;
  const loaded = loadedRounds(weapon.system) ?? 0;
  const rate = Number(weapon.system?.rate);
  if (!(capacity > 0)) {
    const r = `${name} has no clip size: set CLP on the sheet`;
    return { isGun, weaponName: name, reasons: { burst: r, autofire: r, strafe: r } };
  }
  if (!(Number.isFinite(rate) && rate >= 3)) reasons.burst = `${name}'s RAT is below 3`;
  else if (loaded < 3) reasons.burst = `needs 3 rounds loaded (${loaded} in the clip)`;
  if (weapon.system?.auto_capable !== true) reasons.autofire = `AUTO isn't ticked on ${name}`;
  else if (!(loaded > 0 && loaded * 2 >= capacity)) reasons.autofire = `needs half a clip loaded (${loaded}/${capacity})`;
  reasons.strafe = reasons.autofire;
  return { isGun, weaponName: name, reasons };
}
