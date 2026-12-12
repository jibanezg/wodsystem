import { isMeleeCategory } from "../actions/weapon-stats.js";
import { mergeFeatures } from "../../items/feature-registry.js";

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
 *
 * STORY-13.6 — MODES on any item (PROP-010): profiles generalised. Any item (weapon, armor, gear)
 * can carry `system.modes` (same shape as a profile). A weapon's `system.profiles` are read as
 * modes too (no data migration). A weapon's own stats stay its first mode; an armor / gear item's
 * own stats are never an attack — only its modes are (spiked armor's spikes, a vehicle's mounted
 * guns), and they don't inherit the item's armor / gear fields.
 */

/** Profile stats that fall back to the weapon's own when left blank. */
export const INHERITED_FIELDS = ["weapon_category", "damage", "difficulty", "range", "rate", "clip", "ammo_tags"];

const isBlank = (field, v) => v === null || v === undefined || v === ""
  || (Array.isArray(v) && v.length === 0)
  || (field === "difficulty" && !(Number(v) > 0));

const asFeatureList = (raw) => (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : []))
  .filter(f => f && typeof f.id === "string");

const asList = (raw) => (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : []))
  .filter(p => p && p.id);

/** The extra profiles on a weapon's system data (always an array). */
export function weaponProfiles(system) {
  return asList(system?.profiles);
}

/** Every mode on an item's system data: its profiles (weapons) then its modes (any item). */
export function itemModes(system) {
  return [...asList(system?.profiles), ...asList(system?.modes)];
}

/** Which stored list holds a mode: "profiles" | "modes" | null. */
export function modeListKey(system, modeId) {
  if (asList(system?.profiles).some(p => p.id === modeId)) return "profiles";
  if (asList(system?.modes).some(p => p.id === modeId)) return "modes";
  return null;
}

/**
 * Features that belong to one firing mode, never passed from the weapon to its other modes —
 * like the AUTO tick and the blast fields (review 2026-12-12): a slug mode isn't explosive
 * because the grenade mode is, and a launcher mode doesn't fire full-auto.
 */
export const PER_MODE_FEATURES = ["auto", "area"];

/** What a mode of an armor / gear item starts from: weapon defaults, none of the item's own fields. */
const NON_WEAPON_BASE = { weapon_category: "", damage: "", difficulty: 6, range: "-", rate: 1, clip: "-", concealment: "N" };

/**
 * The stats an attack with this weapon/profile uses: the weapon's system data with the
 * profile's own values laid over it, and the profile's own clip.
 */
export function effectiveSystem(system = {}, profileId = null, { isWeapon = true } = {}) {
  const { profiles, modes, ...own } = system ?? {};
  const base = isWeapon ? own : { ...NON_WEAPON_BASE, equipped: own.equipped ?? false };
  if (!profileId) return base;
  const profile = itemModes(system).find(p => p.id === profileId);
  if (!profile) return base;
  const merged = {
    ...base,
    ammo: profile.ammo ?? null,
    spare_clips: profile.spare_clips ?? "",
    spent_clips: profile.spent_clips ?? 0,
    // STORY-13.8: each clip records the ammunition loaded in it (null = standard)
    loaded_ammo: profile.loaded_ammo ?? null,
    auto_capable: profile.auto_capable === true,
    revolver: false,
    crossbow: profile.crossbow === true,
    // The blast is the mode's own too (old fields): a mode is explosive only if it says so
    blast_area: profile.blast_area ?? 0,
    blast_power: profile.blast_power ?? 0,
    burn: profile.burn === true,
    // STORY-13.7: a weapon's own features apply to its modes unless the mode has its own entry
    // (full auto and area excepted — see PER_MODE_FEATURES); an armor / gear item's features
    // (shield, grants effects) never become a mode's
    features: mergeFeatures(isWeapon ? asFeatureList(base.features).filter(f => !PER_MODE_FEATURES.includes(f.id)) : [], profile.features),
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
    const isWeapon = !item.type || item.type === "weapon";
    const modes = itemModes(item.system);
    if (!isWeapon && !modes.length) continue; // armor / gear attack only through modes
    const itemId = item._id ?? item.id;
    const name = item.name ?? "Weapon";
    const variants = [
      ...(isWeapon ? [{ profileId: null, label: name }] : []),
      ...modes.map(p => ({ profileId: p.id, label: `${name} — ${p.name || "Mode"}` })),
    ];
    for (const v of variants) {
      const system = effectiveSystem(item.system, v.profileId, { isWeapon });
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
 * Item update that writes a weapon's, profile's or mode's clip (ammo / spare_clips) — into the
 * stored list that holds that mode (profiles or modes).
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
  const key = modeListKey(system, profileId) ?? "profiles";
  // Every stored entry is written back as it was (a half-filled one without an id included)
  const raw = system?.[key];
  const stored = Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : []);
  const list = stored.map(p => (p?.id === profileId ? { ...p, ...changes } : p));
  return { [`system.${key}`]: list };
}

/** M20 strafing: successes split evenly between the targets; any left over go in target order. */
export function strafeShare(totalSuccesses, targetCount, index) {
  const total = Math.max(0, Number(totalSuccesses) || 0);
  const n = Math.max(1, Number(targetCount) || 1);
  return Math.floor(total / n) + (index < total % n ? 1 : 0);
}
