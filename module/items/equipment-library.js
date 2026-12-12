/**
 * Equipment Library (STORY-13.1, PROP-010) — pure helpers, no Foundry globals.
 *
 * The library is ONE world compendium of Items that everyone browses (players read, the GM
 * writes; players propose additions — STORY-13.4). The GM fills it from the local M20 lists
 * (ADR-018: datasource/ never ships) with "Import M20 equipment":
 *  - every imported entry is tagged flags.wodsystem.library = { source: "M20", sourceId, group };
 *  - importing again updates M20 entries that changed (by sourceId) and NEVER touches entries
 *    without source "M20" (what the GM or players added);
 *  - code review 2026-12-11 (user decision): an M20 entry the GM edited is tagged `edited` and
 *    left alone by later imports; one the GM deleted is remembered (world setting) and not re-created.
 */
import { catalogEntryToItemData, armorEntryToItemData, gearEntryToItemData, weaponSheetFields } from "./equipment-catalog.js";
import { isShield } from "./shield.js";
import { WEAPON_CATEGORIES, CONCEALMENT_LEVELS } from "./item-schema.js";

/** The world compendium that holds the library. */
export const LIBRARY_PACK_NAME = "wod-equipment-library";
export const LIBRARY_PACK_ID = `world.${LIBRARY_PACK_NAME}`;
export const LIBRARY_PACK_LABEL = "WoD Equipment Library";
export const M20_SOURCE = "M20";

/** Catalog kinds and how an entry becomes item data. */
const TO_ITEM = {
  weapon: catalogEntryToItemData,
  armor: armorEntryToItemData,
  gear: gearEntryToItemData,
};

/** Library metadata of an item (or item data): { source, sourceId, group } or {}. */
export function libraryInfo(item) {
  return item?.flags?.wodsystem?.library ?? {};
}

/** Stable id of an M20 entry in the library: "weapon:glock-17". */
export const m20SourceId = (kind, entry) => `${kind}:${entry?.id ?? entry?.name ?? ""}`;

/**
 * Item data for the library from an M20 catalog entry: the same stats the sheet's "+" gives,
 * a resource tier (stored, not enforced yet — PROP-010 decision 3) and the library tag.
 * @param {"weapon"|"armor"|"gear"} kind
 */
export function libraryItemData(kind, entry) {
  const toItem = TO_ITEM[kind];
  if (!toItem) throw new Error(`Unknown library kind: ${kind}`);
  const data = toItem(entry);
  data.system = { ...data.system, resource_tier: Number(entry?.system?.resource_tier) || 0 };
  data.flags = {
    wodsystem: { library: { source: M20_SOURCE, sourceId: m20SourceId(kind, entry), group: entry?.group ?? "" } },
  };
  return data;
}

/** JSON with sorted keys — equal data gives equal text whatever the key order. */
function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${stableJson(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * Does the library item already hold this data (name, the imported system fields, library tag)?
 * Only the fields the import writes are compared: Foundry adds the item type's other defaults
 * (template.json) when it stores an item, and those must not count as a change.
 */
function sameData(existing, data) {
  const stored = existing?.system ?? {};
  return existing?.name === data.name
    && Object.entries(data.system ?? {}).every(([k, v]) => stableJson(stored[k]) === stableJson(v))
    && stableJson(libraryInfo(existing)) === stableJson(libraryInfo(data));
}

/**
 * What an import must do.
 * @param {Array} existing — the library's items ({ _id, name, system, flags })
 * @param {Array} incoming — item data from libraryItemData()
 * @param {{ deleted?: string[] }} [opts] — sourceIds of M20 entries the GM deleted
 * @returns {{ create: Array, update: Array, unchanged: number, custom: number, kept: number, skipped: number }}
 *   create — new M20 entries; update — `{ _id, ...data }` for M20 entries that changed;
 *   unchanged — M20 entries already up to date; custom — entries the import leaves alone;
 *   kept — M20 entries the GM edited (left as they are); skipped — M20 entries the GM deleted.
 */
export function planImport(existing = [], incoming = [], { deleted = [] } = {}) {
  const gone = new Set(deleted);
  const bySource = new Map();
  let custom = 0;
  for (const item of existing) {
    const info = libraryInfo(item);
    if (info.source === M20_SOURCE && info.sourceId) bySource.set(info.sourceId, item);
    else custom += 1;
  }
  const create = [];
  const update = [];
  let unchanged = 0, kept = 0, skipped = 0;
  const seen = new Set();
  for (const data of incoming) {
    const sourceId = libraryInfo(data).sourceId;
    if (!sourceId || seen.has(sourceId)) continue; // duplicate ids in a list: first one wins
    seen.add(sourceId);
    const current = bySource.get(sourceId);
    if (!current) {
      if (gone.has(sourceId)) skipped += 1;
      else create.push(data);
    } else if (libraryInfo(current).edited === true) kept += 1;
    else if (sameData(current, data)) unchanged += 1;
    else update.push({ _id: current._id ?? current.id, ...data });
  }
  return { create, update, unchanged, custom, kept, skipped };
}

/**
 * Library items matching a search, grouped for the list (group from the library tag, else the
 * item type), in library order.
 * @param {Array} items
 * @param {{ query?: string, type?: "weapon"|"armor"|"gear"|null }} [opts]
 * @returns {Array<{ group: string, items: Array }>}
 */
export function groupLibrary(items = [], { query = "", type = null } = {}) {
  const words = String(query ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  const groups = new Map();
  for (const item of items) {
    if (type && item?.type !== type) continue;
    const group = libraryInfo(item).group || item?.type || "Other";
    const s = item?.system ?? {};
    const hay = `${item?.name ?? ""} ${group} ${s.weapon_category ?? ""} ${s.armor_type ?? ""} ${s.subtype ?? ""} ${s.description ?? ""}`.toLowerCase();
    if (words.length && !words.every(w => hay.includes(w))) continue;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(item);
  }
  return [...groups].map(([group, list]) => ({ group, items: list }));
}

// ---------------------------------------------------------------------------
// Library window view-model (STORY-13.3)
// ---------------------------------------------------------------------------

/** Sheet-row labels for the stats the window shows / edits. Unknown keys get a readable label. */
const FIELD_LABELS = {
  weapon_category: "Type", damage: "Damage", difficulty: "Difficulty", range: "Range", rate: "Rate",
  clip: "Clip", auto_capable: "Full auto", two_handed: "Two-handed", revolver: "Revolver", crossbow: "Crossbow",
  concealment: "Concealment", strength_minimum: "Strength minimum",
  armor_type: "Armor type", rating: "Rating", penalty: "Dex penalty", soaks_lethal: "Soaks lethal",
  soaks_aggravated: "Soaks aggravated", no_dex_penalty: "No Dex penalty",
  shield_rating: "Shield rating", shield_difficulty: "Shield difficulty",
  subtype: "Kind", quantity: "Quantity", weight: "Weight",
  armor_reduction: "Armor reduction", difficulty_mod: "Difficulty change", aim_turns: "Turns to aim",
  first_shot_dice: "Dice on first shot", dark_only: "Dark only",
  blast_area: "Blast area", blast_power: "Blast power", blast_area_text: "Blast area (book)",
  blast_power_text: "Blast power (book)", burn: "Burns", burn_text: "Burns (book)", damage_type: "Damage type",
  dodge_difficulty: "Dodge difficulty",
  toxin_rating: "Toxin rating", toxin_difficulty: "Resist difficulty", interval: "Interval", cloud: "Cloud",
  drugConditionId: "Condition",
  safe_speed: "Safe speed", max_speed: "Max speed", maneuver: "Maneuver", crew: "Crew",
  durability: "Durability", structure: "Structure", weapons_notes: "Weapons",
  resource_tier: "Resources",
  old_style: "Old-style thick armor", round_of: "Launcher round",
};

/** Fields never shown as stats: per-character state, long text shown separately, structured data (modes / features — STORY-13.10 edits them). */
const HIDDEN_FIELDS = new Set([
  "equipped", "ammo", "spare_clips", "spent_clips", "description", "weapons_notes",
  "grantsEffects", "equipmentEffects", "profiles", "modes", "features",
  "damage_per_turn", "duration", "sizeUnit", "loaded_ammo", "ammo_tags",
]);

const readable = (key) => String(key).replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, c => c.toUpperCase());

/** Label of a stat field. */
export const fieldLabel = (key) => FIELD_LABELS[key] ?? readable(key);

/** Fields with a fixed set of values: a select in the edit / proposal form. */
export const FIELD_OPTIONS = {
  weapon_category: ["", ...WEAPON_CATEGORIES],
  concealment: CONCEALMENT_LEVELS,
  damage_type: ["B", "L", "A"],
  armor_type: ["armor", "shield"],
  interval: ["perTurn", "perDose", "perScene", "perHour", "perWeek"],
};

const isScalar = (v) => v === null || ["string", "number", "boolean"].includes(typeof v);

/**
 * Fields that only some kinds of the item type have — shown only when they apply (the same boxes
 * the sheet row shows for the weapon's type / armor or shield).
 */
function fieldApplies(item, key) {
  const s = item?.system ?? {};
  if (item?.type === "weapon" || "weapon_category" in s) {
    const f = weaponSheetFields(s.weapon_category);
    const byField = { range: f.range, rate: f.rate, clip: f.clip, revolver: f.revolver, crossbow: f.crossbow,
      auto_capable: f.auto, two_handed: f.twoHanded, two_hand_damage: f.grip, one_hand_difficulty: f.grip };
    if (key in byField) return byField[key] !== false;
  }
  if (item?.type === "armor" || "armor_type" in s) {
    const shield = isShield(s);
    if (["shield_rating", "shield_difficulty", "shield_free_hand"].includes(key)) return shield;
    if (["rating", "soaks_lethal", "no_dex_penalty"].includes(key)) return !shield;
  }
  return true;
}

/**
 * The item's simple stats, in a stable order, for the details panel and the GM's edit form:
 * `[{ key, label, value, kind: "number"|"boolean"|"text" }]`. Empty values are left out of the
 * details (`forEdit` keeps them so the GM can fill them).
 */
export function libraryStats(item, { forEdit = false } = {}) {
  const s = item?.system ?? {};
  const order = Object.keys(FIELD_LABELS);
  const keys = Object.keys(s)
    .filter(k => !HIDDEN_FIELDS.has(k) && isScalar(s[k]) && fieldApplies(item, k))
    .sort((a, b) => {
      const ia = order.indexOf(a), ib = order.indexOf(b);
      return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a.localeCompare(b);
    });
  return keys
    .filter(k => forEdit || (s[k] !== null && s[k] !== "" && s[k] !== false))
    .map(k => ({
      key: k, label: fieldLabel(k), value: s[k],
      kind: FIELD_OPTIONS[k] ? "select" : typeof s[k] === "boolean" ? "boolean" : typeof s[k] === "number" ? "number" : "text",
      ...(FIELD_OPTIONS[k] ? { options: FIELD_OPTIONS[k].map(o => ({ value: o, label: o || "—", selected: o === s[k] })) } : {}),
    }));
}

/**
 * Structured extras for the details panel: weapon modes (profiles), ammunition / sight details.
 * Read-only here; STORY-13.10 adds the editor.
 */
/** One-line text for an explicit feature (STORY-13.9 — sights, statuses, Strength, flat damage). */
export function describeFeature(f) {
  const p = f?.params ?? {};
  switch (f?.id) {
    case "sight": return `Sight ${p.difficulty ?? 0} diff${p.aimTurns ? ` after ${p.aimTurns} turn${p.aimTurns > 1 ? "s" : ""} aiming` : ""}${p.firstShotDice ? `, +${p.firstShotDice} dice aimed shot` : ""}${p.darkOnly ? ", dark only" : ""}`;
    case "causesStatus": {
      const when = p.when === "damage" ? "on damage" : p.when === "successes" ? `on ${p.minSuccesses}+ successes` : "on a hit";
      const time = p.perSuccess ? ", 1 turn/success" : p.duration ? `, ${p.duration} turns` : "";
      const resist = p.resistAttribute ? `, resisted with ${p.resistAttribute} (${p.resistDifficulty ?? 6})` : "";
      return `Causes ${p.status} ${when}${time}${resist}`;
    }
    case "flatDamage": return "No extra damage from successes";
    case "strengthMinimum": return `Strength ${p.value}+`;
    case "expends": return "Used up when used";
    case "area": return `Area ${p.size} · ${p.power} dice${p.fire ? " · fire" : ""}`;
    default: return null;
  }
}

export function libraryExtras(item) {
  const s = item?.system ?? {};
  const out = [];
  for (const p of [...(s.profiles ?? []), ...(s.modes ?? [])]) {
    const bits = [p.damage, p.difficulty && `diff ${p.difficulty}`, p.range && `rng ${p.range}`, p.rate && `rate ${p.rate}`, p.clip && `clip ${p.clip}`, p.auto_capable && "auto",
      ...(p.features ?? []).map(describeFeature)].filter(Boolean);
    out.push({ key: "mode", name: p.name ?? p.id ?? "?", label: `Mode: ${p.name ?? p.id ?? "?"}`, value: bits.join(" · ") });
  }
  const own = (s.features ?? []).map(describeFeature).filter(Boolean);
  if (own.length) out.push({ key: "features", label: "Features", value: own.join(" · ") });
  if (s.damage_override) {
    const d = s.damage_override;
    out.push({ key: "ammoDamage", label: "Damage (ammo)", value: d.rating ? `${d.rating}/${d.type ?? "L"}` : `as the gun, ${d.type ?? "L"}` });
  }
  if (s.area) out.push({ key: "area", label: "Area", value: [s.area.shape, s.area.size ? `size ${s.area.size}${s.area.sizeUnit ?? ""}` : "", s.area.power ? `${s.area.power} dice` : "", s.area.falloff ? `−${s.area.falloff}/yard` : ""].filter(Boolean).join(" · ") });
  if (s.after_hit) out.push({ key: "afterHit", label: "After a hit", value: `${s.after_hit.dice} ${s.after_hit.type} for ${s.after_hit.turns} turn${s.after_hit.turns > 1 ? "s" : ""}` });
  if (s.usable_in?.length) out.push({ key: "usableIn", label: "Usable in", value: s.usable_in.join(", ") });
  // STORY-13.8: what ammunition the gun takes; a launcher's standard round
  if (s.ammo_tags?.length) out.push({ key: "ammoTags", label: "Takes ammo for", value: s.ammo_tags.join(", ") });
  const launcher = (s.features ?? []).find(f => f?.id === "launcher")?.params
    ?? [...(s.profiles ?? []), ...(s.modes ?? [])].flatMap(p => p.features ?? []).find(f => f?.id === "launcher")?.params;
  if (launcher) out.push({ key: "launches", label: "Launches", value: `${launcher.loads}s — standard: ${launcher.roundName || "?"} (area ${launcher.size}, ${launcher.power} dice)` });
  if (s.weapons_notes) out.push({ key: "weapons", label: "Weapons", value: s.weapons_notes });
  return out;
}

/**
 * Turn the GM's edit-form text back into a value of the field's original kind.
 * Numbers that don't parse keep the old value.
 */
export function parseLibraryField(kind, raw, previous) {
  if (kind === "boolean") return raw === true || raw === "true" || raw === "on";
  if (kind === "number") {
    const n = Number(String(raw ?? "").trim());
    return String(raw ?? "").trim() === "" || !Number.isFinite(n) ? previous : n;
  }
  // A field stored empty (null) stays null when left blank
  if (previous === null && String(raw ?? "") === "") return null;
  return String(raw ?? "");
}

/** The window's type filter → item type ("all" = no filter). Sheet equipment tabs map to it too. */
export const LIBRARY_TYPES = ["all", "weapon", "armor", "gear"];
export function libraryTypeFromSheetFilter(filter) {
  return { weapons: "weapon", armor: "armor", gear: "gear" }[filter] ?? "weapon";
}

/**
 * Item data to put a library item on a character (STORY-13.3 "Add to sheet" — 13-5 uses it for
 * the "+" pickers): a copy, unequipped, clip(s) full, keeping the library tag so we know its source.
 */
export function libraryItemToActorData(item) {
  const data = structuredClone({ name: item?.name, type: item?.type, img: item?.img, system: item?.system ?? {}, flags: item?.flags ?? {} });
  if (!data.img) delete data.img;
  data.system.equipped = false;
  if ("ammo" in data.system) data.system.ammo = null;
  if ("loaded_ammo" in data.system) data.system.loaded_ammo = null; // STORY-13.8: standard rounds
  if (Array.isArray(data.system.profiles)) data.system.profiles = data.system.profiles.map(p => ({ ...p, ammo: null, loaded_ammo: null }));
  if (Array.isArray(data.system.modes)) data.system.modes = data.system.modes.map(m => ({ ...m, ammo: null, loaded_ammo: null })); // STORY-13.6
  return data;
}

/**
 * Library items of one type as picker entries (STORY-13.5 — the sheet's "+"): `{ id, name, group,
 * system, item }`, in library order; custom entries grouped under "Custom".
 */
export function libraryPickEntries(items = [], type) {
  return items
    .map(i => (typeof i?.toObject === "function" ? { ...i.toObject(), _id: i.id ?? i._id } : i))
    .filter(data => data?.type === type)
    .map(data => ({ id: data._id ?? data.id, name: data.name, group: libraryInfo(data).group || "Custom", system: data.system ?? {}, item: data }));
}
