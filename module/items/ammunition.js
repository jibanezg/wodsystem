/**
 * Ammunition (STORY-13.8, PROP-010 Q6) — pure, no Foundry globals.
 *
 * Penetration and the like belong to the bullet, not the gun. Special ammunition is a gear item
 * (`subtype: "ammo"`); a launcher's rounds are explosive gear items (`round_of: "grenade" |
 * "rocket"`). Each clip — the weapon's own and each mode's — records what's loaded in it:
 * `loaded_ammo: itemId | null` (null = standard).
 *
 *  - What a gun accepts: `ammo_tags` on the weapon / mode (e.g. "shotgun", "technocratic"); any
 *    gun (ranged-gun / ranged-military) also takes ammo for every firearm. A launcher takes only
 *    the rounds it loads.
 *  - Ammo `usable_in: []` = any firearm; otherwise one of the listed tags.
 *  - Rounds in a clip are counted shot by shot (AMMO), whatever is loaded; spare clips count
 *    reloads. Loading special bullets doesn't use up the ammo item. A launcher's grenade / rocket
 *    item IS used up: one from its quantity per round fired (user decision 2026-12-12). A thrown
 *    explosive (feature `expends`) uses one from its quantity per throw.
 *  - A round's own statuses (`causesStatus` on the ammo / grenade item) land on whoever it hits.
 */
import { featureParams, featureEntries, areaOf, reloadKind } from "./feature-registry.js";
import { parseWeaponDamage } from "../combat/actions/weapon-stats.js";
import { reload, spareClips, spentClips, loadedRounds } from "../combat/domain/ranged-weapon.js";

/** A quantity left blank isn't counted (carried, never runs out); a number is. */
const untracked = (q) => q === undefined || q === null || q === "";
export const hasLeft = (item) => untracked(item?.system?.quantity) || Number(item.system.quantity) > 0;
const causesOf = (system) => featureEntries(system ?? {}, "causesStatus").filter(c => c.status);

const FIREARM_CATEGORIES = new Set(["ranged-gun", "ranged-military"]);
const DAMAGE_TYPES = new Set(["B", "L", "A"]);

const itemId = (i) => i?._id ?? i?.id ?? null;

/** Tags of the ammunition this weapon / mode (effective system) takes. */
export function ammoTags(system = {}) {
  const launcher = featureParams(system, "launcher");
  if (launcher) return [`round:${launcher.loads}`];
  const tags = new Set(Array.isArray(system.ammo_tags) ? system.ammo_tags : []);
  if (FIREARM_CATEGORIES.has(system.weapon_category)) tags.add("firearm");
  return [...tags];
}

/** Can this gear item be loaded into a weapon with these tags? */
export function ammoFits(ammoSystem = {}, tags = []) {
  if (ammoSystem.subtype === "explosive") return !!ammoSystem.round_of && tags.includes(`round:${ammoSystem.round_of}`);
  if (ammoSystem.subtype !== "ammo") return false;
  const usable = Array.isArray(ammoSystem.usable_in) ? ammoSystem.usable_in : [];
  if (!tags.includes("firearm") && !usable.length) return false;
  return usable.length ? usable.some(t => tags.includes(t)) : true;
}

/** The actor's carried special ammunition this weapon / mode can load (quantity > 0). */
export function compatibleAmmo(items = [], weaponSystem = {}) {
  const tags = ammoTags(weaponSystem);
  if (!tags.length) return [];
  return (items ?? [])
    .filter(i => i?.type === "gear" && ammoFits(i.system ?? {}, tags))
    .filter(hasLeft)
    .map(i => ({ id: itemId(i), name: i.name ?? "Ammo", system: i.system }));
}

/** The gear item loaded in this clip, or null (standard / gone from the inventory). */
export function loadedAmmoItem(items = [], weaponSystem = {}) {
  const id = weaponSystem?.loaded_ammo;
  if (!id) return null;
  const item = (items ?? []).find(i => itemId(i) === id);
  return item && item.type === "gear" ? item : null;
}

/**
 * What the loaded round changes about the shot.
 * @returns {{ name, damageRating: number|null, damageType: string|null, armorReduction: number,
 *   armorOldDouble: boolean, area: Object|null, effects: Object }}
 *   `damageRating` replaces the gun's own damage bonus; null keeps it.
 */
export function roundEffects(items = [], weaponSystem = {}) {
  const item = loadedAmmoItem(items, weaponSystem);
  const launcher = featureParams(weaponSystem, "launcher");
  const none = { name: null, damageRating: null, damageType: null, armorReduction: 0, armorOldDouble: false, area: null, effects: {}, causes: [] };

  if (launcher) {
    const round = item && ammoFits(item.system, ammoTags(weaponSystem)) ? item : null;
    if (round) {
      const s = round.system ?? {};
      // Its blast: the "Area" feature or the old blast boxes; a gas grenade has an area but no
      // blast dice — still an area round
      const area = areaOf(s)
        ?? (Number(s.blast_area) > 0 ? { size: Number(s.blast_area), power: 0, falloff: 1, fire: false } : null);
      return { ...none, name: round.name, itemId: itemId(round), damageType: DAMAGE_TYPES.has(s.damage_type) ? s.damage_type : "L", area,
        effects: { afterHit: s.after_hit ?? null, toxin: s.toxin ?? null }, causes: causesOf(s) };
    }
    // The loaded grenade / rocket is gone from the inventory: nothing fires until it's reloaded
    if (weaponSystem?.loaded_ammo) return { ...none, missing: true };
    // The standard round — an area only when the launcher says how big
    const size = Number(launcher.size) || 0;
    const power = Number(launcher.power) || 0;
    return { ...none, name: launcher.roundName || null, damageType: DAMAGE_TYPES.has(launcher.damageType) ? launcher.damageType : "L",
      area: size > 0 || power > 0 ? { size, power, falloff: 1, fire: launcher.fire === true } : null };
  }

  if (!item || item.system?.subtype !== "ammo") return none;
  const s = item.system;
  const o = s.damage_override ?? {};
  const rating = Number(o.rating);
  return {
    name: item.name,
    damageRating: o.rating !== null && o.rating !== undefined && o.rating !== "" && Number.isFinite(rating) ? rating : null,
    damageType: DAMAGE_TYPES.has(o.type) ? o.type : null,
    armorReduction: Math.max(0, Number(s.armor_reduction) || 0),
    armorOldDouble: s.armor_old_double === true,
    // Its own area: the old `area` field or an "Area" feature set in the editor (13-10)
    area: areaOf(s),
    // After-hit damage (13-9); ignites / toxin / note are for the GM
    effects: { afterHit: s.after_hit ?? null, ignites: s.ignites === true, toxin: s.toxin ?? null, note: s.damage_note ?? null },
    // The round's own statuses (Tear Gas Rounds: Gassed)
    causes: causesOf(s),
  };
}

/**
 * The shot's damage with the round applied: { bonus, type } — the round's rating replaces the
 * gun's own bonus (Strength, for thrown weapons, is added by the caller as before).
 */
export function shotDamage(weaponSystem = {}, round = null) {
  const gun = parseWeaponDamage(weaponSystem);
  return {
    bonus: round?.damageRating ?? gun.bonus,
    type: round?.damageType ?? gun.type ?? "L",
    addsStrength: round?.damageRating != null ? false : gun.addsStrength,
  };
}

/** The area the shot hits: the round's (launchers, explosive shells), else the weapon's own. */
export function shotArea(weaponSystem = {}, round = null) {
  return round?.area ?? areaOf(weaponSystem);
}

/**
 * Total armor of these worn pieces against this round. Teflon (−1): the total, never below 0.
 * Flechettes (−2, old armor double): modern pieces' total −2; old-style thick pieces (`old_style`)
 * count double. No reduction: the plain sum.
 * @param {Array<Object>} systems — worn armor pieces' system data
 * @param {(system) => number} soakOf — one piece's soak dice
 * @param {{ reduction?: number, oldDouble?: boolean }|null} ammoArmor
 */
export function armorTotalAgainst(systems = [], soakOf, ammoArmor = null) {
  const reduction = Math.max(0, Number(ammoArmor?.reduction) || 0);
  const oldDouble = ammoArmor?.oldDouble === true;
  let modern = 0;
  let old = 0;
  for (const s of systems) {
    const v = Math.max(0, Number(soakOf(s)) || 0);
    if (oldDouble && s?.old_style === true) old += v * 2;
    else modern += v;
  }
  return Math.max(0, modern - reduction) + old;
}

/**
 * Reload with this round (null = standard): a full clip of ANOTHER round is swapped — ejected
 * and a fresh clip put in — instead of refused as "already full".
 */
export function reloadWith(system = {}, ammoId = null) {
  const outcome = reload(system);
  const switching = (ammoId ?? null) !== (system.loaded_ammo ?? null);
  // A full clip of another round, or loose rounds topped up with a different kind: eject first
  if (switching && (outcome.error === "full" || (reloadKind(system) === "bulletByBullet" && (loadedRounds(system) ?? 0) > 0))) {
    return ejectAndReload(system);
  }
  return outcome;
}

/**
 * Eject what's loaded and load fresh (review 2026-12-12): the rounds that come out aren't lost —
 * a clip / speed-loader / arrow goes back with the spares, loose rounds back to SPARE.
 */
function ejectAndReload(system) {
  const kind = reloadKind(system);
  const spares = spareClips(system);
  const loaded = loadedRounds(system) ?? 0;
  // Nothing to put in its place (no spare clip / arrow / loose round of any kind)
  if (spares === 0 && kind !== "revolver") return { error: kind === "nock" || kind === "crossbow" ? "no-arrows" : "no-spares" };
  let back = system.spare_clips;
  if (spares != null) back = kind === "bulletByBullet" ? spares + loaded : kind === "revolver" ? spares : spares + 1;
  const outcome = reload({ ...system, ammo: 0, spare_clips: back });
  if (outcome.error || !("spent_clips" in outcome)) return outcome;
  return { ...outcome, spent_clips: spentClips(system) }; // the ejected clip isn't an empty one
}

/** Can this weapon / mode be reloaded now — topped up, or switched to another round (standard included)? */
export function canReloadNow(system = {}, items = []) {
  if (!("error" in reload(system))) return true;
  if (reload(system).error !== "full") return false;
  const others = compatibleAmmo(items, system).map(a => a.id).filter(id => id !== (system.loaded_ammo ?? null));
  if (system.loaded_ammo) others.push(null); // back to standard
  return others.some(id => !("error" in reloadWith(system, id)));
}
