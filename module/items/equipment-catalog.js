/**
 * Equipment catalog (2026-12-03) — pick weapons, armor and gear from the M20 equipment lists
 * instead of typing their stats in. The data lives in datasource/M20/weapons.json, armor.json and
 * gear.json (STORY-13.2)
 * (ADR-018: copyrighted M20 data, local only, never shipped). Without those files the catalog
 * is simply empty and the sheet's "+" creates a blank item as before.
 *
 * Pure helpers (no Foundry globals) + a cached loader.
 */

/** Profile fields a weapon profile carries (blank = use the weapon's own; own clip). */
const PROFILE_DEFAULTS = {
  weapon_category: "", damage: "", difficulty: "", range: "", rate: "", clip: "",
  ammo: null, spare_clips: "", spent_clips: 0, crossbow: false, auto_capable: false,
};

/** Same defaults as a blank weapon made with the sheet's "+" (wod-actor-sheet _onAddWeapon). */
export const BLANK_WEAPON_SYSTEM = {
  equipped: false,
  weapon_category: "",
  damage: "1",
  difficulty: 6,
  range: "-",
  rate: 1,
  auto_capable: false,
  clip: "-",
  two_handed: false,
  concealment: "P",
  description: "",
  grantsEffects: [],
};

/** Same defaults as a blank armor piece made with the sheet's "+" (wod-actor-sheet _onAddArmor). */
export const BLANK_ARMOR_SYSTEM = {
  equipped: false,
  armor_type: "armor",   // "armor" | "shield" (TYPE on the sheet row)
  rating: 1,
  penalty: 0,
  soaks_lethal: true,
  soaks_aggravated: false,
  no_dex_penalty: false,
  description: "",
  grantsEffects: [],
};

/**
 * Item data for a new weapon made from a catalog entry. Every stat the combat engine reads is
 * filled; the clip starts full (ammo null = never fired) and each profile gets its own clip.
 */
export function catalogEntryToItemData(entry) {
  const system = { ...BLANK_WEAPON_SYSTEM, ...(entry?.system ?? {}), equipped: false, ammo: null };
  system.profiles = (entry?.system?.profiles ?? []).map(p => ({ ...PROFILE_DEFAULTS, ...p }));
  return { name: entry?.name ?? "New Weapon", type: "weapon", system };
}

/** Item data for a new armor piece / shield made from a catalog entry (unequipped). */
export function armorEntryToItemData(entry) {
  const system = { ...BLANK_ARMOR_SYSTEM, ...(entry?.system ?? {}), equipped: false };
  return { name: entry?.name ?? "New Armor", type: "armor", system };
}

/** Same defaults as a blank gear item made with the sheet's "+" (template.json gear). */
export const BLANK_GEAR_SYSTEM = {
  equipped: false,
  subtype: "gear",
  quantity: 1,
  weight: "",
  description: "",
};

/**
 * Item data for a new gear item made from a catalog entry (STORY-13.2): ammunition, sights,
 * explosives, toxins / drugs / diseases, vehicles. Subtype fields are kept as they are.
 */
export function gearEntryToItemData(entry) {
  const system = { ...BLANK_GEAR_SYSTEM, ...(entry?.system ?? {}), equipped: false };
  return { name: entry?.name ?? "New Gear", type: "gear", system };
}

const signed = (n) => (n > 0 ? `+${n}` : `${n}`).replace("-", "−");

/**
 * One-line summary for gear, by subtype: "6/L · area 6 dice · shotgun / technocratic" (ammo),
 * "diff −2 · aim 2 turns · +2 dice first shot" (sight), "area 3 · 12 dice" (explosive),
 * "toxin 3 · diff 7 · L" (toxin), "speed 70/130 · maneuver 6 · durability 3" (vehicle).
 */
const has = (v) => v !== undefined && v !== null && v !== "";

export function gearSummary(entry) {
  const s = entry?.system ?? {};
  switch (s.subtype) {
    case "ammo": {
      const d = s.damage_override ?? {};
      const parts = [d.rating ? `${d.rating}/${d.type ?? "L"}` : d.type ? `damage ${d.type}` : ""];
      if (s.armor_reduction) parts.push(`armor ${signed(-s.armor_reduction)}`);
      if (s.area) parts.push(s.area.power ? `area ${s.area.power} dice` : "area");
      if (s.usable_in?.length) parts.push(s.usable_in.join(" / "));
      return parts.filter(Boolean).join(" · ");
    }
    case "sight": {
      const parts = [`diff ${signed(s.difficulty_mod ?? 0)}`];
      if (s.aim_turns) parts.push(`aim ${s.aim_turns} turn${s.aim_turns > 1 ? "s" : ""}`);
      if (s.first_shot_dice) parts.push(`+${s.first_shot_dice} dice first shot`);
      if (s.dark_only) parts.push("dark only");
      return parts.join(" · ");
    }
    case "explosive": {
      // Only the parts the entry has (a half-filled proposal shows no "undefined")
      const area = s.blast_area_text ?? s.blast_area;
      const power = s.blast_power_text ?? (has(s.blast_power) ? `${s.blast_power} dice` : "");
      return [has(area) ? `area ${area}` : "", power,
        s.damage_type && s.damage_type !== "L" ? s.damage_type : "", s.burn ? "burns" : ""].filter(Boolean).join(" · ");
    }
    case "toxin":
      return [has(s.toxin_rating) ? `toxin ${s.toxin_rating}` : "", has(s.toxin_difficulty) ? `diff ${s.toxin_difficulty}` : "",
        s.damage_type, s.cloud ? "cloud" : ""].filter(Boolean).join(" · ");
    case "vehicle":
      return [has(s.safe_speed) || has(s.max_speed) ? `speed ${s.safe_speed ?? "?"}/${s.max_speed ?? "?"}` : "",
        has(s.maneuver) ? `maneuver ${s.maneuver}` : "", has(s.durability) ? `durability ${s.durability}` : "",
        s.weapons_notes ? "armed" : ""].filter(Boolean).join(" · ");
    default:
      return s.quantity > 1 ? `×${s.quantity}` : "";
  }
}

/** One-line stat summary for weapons: "Str+2/L · diff 6" / "7/L · diff 6 · rng 150 · rate 3 · clip 42+1 · auto". */
export function catalogSummary(entry) {
  const s = entry?.system ?? {};
  const parts = [s.damage];
  const ranged = String(s.weapon_category ?? "").startsWith("ranged-") && s.weapon_category !== "ranged-thrown";
  parts.push(`diff ${s.difficulty ?? 6}`);
  if (ranged) {
    if (s.range && s.range !== "-") parts.push(`rng ${s.range}`);
    if (s.rate) parts.push(`rate ${s.rate}`);
    if (s.clip && s.clip !== "-") parts.push(`clip ${s.clip}`);
    if (s.auto_capable) parts.push("auto");
  }
  if (s.profiles?.length) parts.push(`+${s.profiles.length} modes`);
  return parts.filter(Boolean).join(" · ");
}

/** One-line summary for armor: "RAT 3 · PEN −1" / shields "Shield 4 · +2 diff to hit · PEN −2". */
export function armorSummary(entry) {
  const s = entry?.system ?? {};
  const pen = Number(s.penalty) || 0;
  const penText = pen ? `PEN ${pen}` : "no penalty";
  if (s.armor_type === "shield" || s.shield_rating !== undefined) {
    return `Shield ${s.shield_rating ?? 0} · +${s.shield_difficulty ?? s.shield_block_bonus ?? 1} diff to hit · ${penText}`;
  }
  return `RAT ${s.rating ?? 0} · ${penText}`;
}

/** The catalogs the sheet's "+" buttons offer. */
export const CATALOGS = {
  weapon: {
    path: "systems/wodsystem/datasource/M20/weapons.json", key: "weapons",
    toItemData: catalogEntryToItemData, summary: catalogSummary,
    title: "Add weapon", searchHint: "Search: name, type (gun, blade, bow...), notes",
  },
  armor: {
    path: "systems/wodsystem/datasource/M20/armor.json", key: "armor",
    toItemData: armorEntryToItemData, summary: armorSummary,
    title: "Add armor", searchHint: "Search: name, notes (kevlar, shield, Technocracy...)",
  },  gear: {
    path: "systems/wodsystem/datasource/M20/gear.json", key: "gear",
    toItemData: gearEntryToItemData, summary: gearSummary,
    title: "Add gear", searchHint: "Search: name, type (ammo, sight, explosive, toxin, vehicle...), notes",
  },
};
/** Kept for callers / tests written against the weapon-only catalog. */
export const WEAPON_CATALOG_PATH = CATALOGS.weapon.path;

/**
 * Catalog entries matching a search, grouped for display (catalog order kept).
 * @param {Array} entries
 * @param {string} [query] — every word must match the name, group, weapon type or notes
 * @returns {Array<{ group: string, entries: Array }>}
 */
export function groupCatalog(entries = [], query = "") {
  const q = String(query ?? "").trim().toLowerCase();
  const groups = new Map();
  for (const e of entries) {
    const hay = `${e.name} ${e.group} ${e.system?.weapon_category ?? ""} ${e.system?.subtype ?? ""} ${e.system?.description ?? ""}`.toLowerCase();
    if (q && !q.split(/\s+/).every(word => hay.includes(word))) continue;
    if (!groups.has(e.group)) groups.set(e.group, []);
    groups.get(e.group).push(e);
  }
  return [...groups].map(([group, list]) => ({ group, entries: list }));
}

const cache = new Map();

/**
 * Load a catalog (once per kind). Missing / unreadable file → [] (public install: no M20 data).
 * @param {"weapon"|"armor"|"gear"} kind
 * @param {Function} [fetcher] — injectable for tests
 */
export async function loadCatalog(kind, fetcher = globalThis.fetch) {
  if (cache.has(kind)) return cache.get(kind);
  const def = CATALOGS[kind];
  let list = [];
  if (def) {
    try {
      const res = await fetcher(def.path);
      if (res?.ok) {
        const data = await res.json();
        list = Array.isArray(data?.[def.key]) ? data[def.key] : [];
      }
    } catch {
      list = [];
    }
  }
  cache.set(kind, list);
  return list;
}

/** Weapon catalog (kept for existing callers). */
export const loadWeaponCatalog = (fetcher) => loadCatalog("weapon", fetcher);

/** Tests only. */
export function _resetCatalogCache() { cache.clear(); }
export const _resetWeaponCatalogCache = _resetCatalogCache;

/**
 * Which boxes a weapon row shows for its TYPE (CAT). Stats of hidden boxes are kept, just not shown.
 *   melee      — DMG, DIF, CON, 2H, grip (two-handed damage bonus / one-handed difficulty)
 *   thrown     — DMG, DIF, RNG, CON
 *   bow        — DMG, DIF, RNG, RAT, CLP (+ ammo; SPARE = arrows / bolts), CON, 2H, XBOW (crossbow)
 *   gun / military — everything (RNG, RAT, CLP, ammo, EMPTY clips, revolver, AUTO, 2H)
 *   no type yet — as a gun: every box (older weapons — Earthbound ones especially — had no CAT
 *                 and always showed RNG / RAT / CLP / ammo; code review 2026-12-12)
 */
export function weaponSheetFields(category) {
  const c = String(category ?? "");
  const firearm = c === "" || c === "ranged-gun" || c === "ranged-military";
  const bow = c === "ranged-bow";
  return {
    range: c === "" || c.startsWith("ranged-"),
    rate: firearm || bow,
    clip: firearm || bow,
    revolver: firearm,
    spentClips: firearm,
    crossbow: bow,
    auto: firearm,
    twoHanded: c.startsWith("melee-") || firearm || bow,
    grip: c.startsWith("melee-"),
  };
}
