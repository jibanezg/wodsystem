import { isMeleeCategory } from "../actions/weapon-stats.js";

/**
 * Weapon choice and weapon profiles — pure rules (no Foundry calls).
 *
 * A character can have several weapons equipped; the player picks which one an attack uses
 * (the palette's Ranged / Melee selectors). A special weapon (the Bolan Mk.13) can also carry
 * extra PROFILES — firing modes with their own stats — stored on the item as
 * `system.profiles: [{ id, name, weapon_category, damage, difficulty, range, rate, clip,
 *   ammo, spare_clips, auto_capable }]`.
 *
 *  - The weapon's own row is its first profile; each extra profile is another choice,
 *    shown as "Weapon — Profile".
 *  - A blank profile stat falls back to the weapon's own (category, damage, difficulty,
 *    range, rate, clip).
 *  - Each profile has its OWN clip: AMMO and SPARE are never inherited.
 *  - AUTO is the profile's own tick.
 *
 * A choice is identified by a key: the item id, or "itemId:profileId" for an extra profile.
 */

/** Profile stats that fall back to the weapon's own when left blank. */
export const INHERITED_FIELDS = ["weapon_category", "damage", "difficulty", "range", "rate", "clip"];

const isBlank = (field, v) => v === null || v === undefined || v === ""
  || (field === "difficulty" && !(Number(v) > 0));

/** The extra profiles on a weapon's system data (always an array). */
export function weaponProfiles(system) {
  const raw = system?.profiles;
  const list = Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : []);
  return list.filter(p => p && p.id);
}

/**
 * The stats an attack with this weapon/profile uses: the weapon's system data with the
 * profile's own values laid over it, and the profile's own clip.
 */
export function effectiveSystem(system = {}, profileId = null) {
  const { profiles, ...base } = system ?? {};
  if (!profileId) return base;
  const profile = weaponProfiles(system).find(p => p.id === profileId);
  if (!profile) return base;
  const merged = {
    ...base,
    ammo: profile.ammo ?? null,
    spare_clips: profile.spare_clips ?? "",
    auto_capable: profile.auto_capable === true,
    revolver: false,
  };
  for (const field of INHERITED_FIELDS) {
    if (!isBlank(field, profile[field])) merged[field] = profile[field];
  }
  return merged;
}

/** "melee" | "ranged" | null (no category chosen yet). */
export function weaponKind(category) {
  if (isMeleeCategory(category)) return "melee";
  return String(category ?? "").startsWith("ranged") ? "ranged" : null;
}

export const weaponKey = (itemId, profileId = null) => (profileId ? `${itemId}:${profileId}` : itemId);

/**
 * Every equipped weapon/profile an attack of this kind can use, in sheet order.
 * @param {Array} items — actor items (documents or plain objects)
 * @param {"melee"|"ranged"|null} kind — null = both
 * @returns {Array<{ key, itemId, profileId, label, system, item }>}
 */
export function weaponOptions(items = [], kind = null) {
  const out = [];
  for (const item of items ?? []) {
    if (!item?.system?.equipped) continue;
    if (item.type && item.type !== "weapon") continue;
    const itemId = item._id ?? item.id;
    const name = item.name ?? "Weapon";
    const variants = [
      { profileId: null, label: name },
      ...weaponProfiles(item.system).map(p => ({ profileId: p.id, label: `${name} — ${p.name || "Profile"}` })),
    ];
    for (const v of variants) {
      const system = effectiveSystem(item.system, v.profileId);
      const k = weaponKind(system.weapon_category);
      if (!k || (kind && k !== kind)) continue;
      out.push({ key: weaponKey(itemId, v.profileId), itemId, profileId: v.profileId, label: v.label, system, item });
    }
  }
  return out;
}

/** The chosen weapon (by key), else the first one of that kind; null when there is none. */
export function selectWeapon(items, kind, key = null) {
  const options = weaponOptions(items, kind);
  return (key && options.find(o => o.key === key)) || options[0] || null;
}

/**
 * The choice as a weapon-like object (`name`, `system`, `_id`) for code that reads weapons:
 * `system` holds the effective stats, `name` the "Weapon — Profile" label.
 */
export function asWeapon(option) {
  if (!option) return null;
  return {
    ...(option.item ?? {}),
    _id: option.itemId,
    id: option.itemId,
    name: option.label,
    system: option.system,
    profileId: option.profileId,
    key: option.key,
  };
}

/**
 * Item update that writes a weapon's or profile's clip (ammo / spare_clips).
 * @param {Object} system — the item's stored system data
 * @param {string|null} profileId
 * @param {{ ammo?: number, spare_clips?: number }} changes
 */
export function clipUpdate(system, profileId, changes) {
  if (!profileId) {
    const update = {};
    for (const [k, v] of Object.entries(changes)) update[`system.${k}`] = v;
    return update;
  }
  const profiles = weaponProfiles(system).map(p => (p.id === profileId ? { ...p, ...changes } : p));
  return { "system.profiles": profiles };
}

/** M20 strafing: successes split evenly between the targets; any left over go in target order. */
export function strafeShare(totalSuccesses, targetCount, index) {
  const total = Math.max(0, Number(totalSuccesses) || 0);
  const n = Math.max(1, Number(targetCount) || 1);
  return Math.floor(total / n) + (index < total % n ? 1 : 0);
}
