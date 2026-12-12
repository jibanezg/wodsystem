/**
 * Modes & features editor (STORY-13.10, PROP-010 §3) — pure view-model + edits. The only global
 * it touches is `game.i18n` (optional — labels fall back to English).
 *
 * The same editor sits under an item row on the character sheet and in the Equipment Library
 * window. It shows:
 *  - the item's own features: a weapon's; a round's (special ammunition, grenades / rockets — its
 *    blast and the statuses it causes); armor / other gear's own features never reach an attack;
 *  - a round's own fields (ammunition: damage, armor piercing, which guns it fits, after-hit
 *    damage; explosives: what launches it) and the round tags a weapon takes;
 *  - every mode (a weapon's `profiles`, any item's `modes`): name, attack stats, its features.
 *    A weapon mode shows the features it gets from the weapon ("from the item") and may turn one off.
 *
 * Numbers change with − / + steppers, choices with selects — the only typing is names / tags.
 *
 * `editorView(system, opts)` builds what the template shows. `applyEdit(system, edit, opts)`
 * returns the system fields to write — the caller turns that into an item update (GM), a
 * proposal draft (player) or a library draft.
 *
 * Code review 2026-12-12 (Epic 13 group 4): ammunition fields; per-mode inherited features and
 * old blast fields; armor / gear modes as real attacks (+ full auto, burst, reload, own clip);
 * difficulty back to "same as item"; unique mode names; modes without an id kept; i18n;
 * change proposals apply only what the player changed (`changeProposalPatch` with a base).
 */
import { FEATURES, featuresOf, withDefaults } from "./feature-registry.js";

/** Features the editor offers on a weapon / a weapon's mode (the rest have their own boxes on the row). */
export const EDITOR_FEATURES = ["area", "launcher", "expends", "causesStatus", "strengthMinimum", "sight", "flatDamage"];

/** An armor / gear mode has no row of its own: its fire modes and reload are set here too. */
const NON_WEAPON_MODE_FEATURES = ["auto", "burst", "reload", ...EDITOR_FEATURES];

/** Features that belong to each mode and are never inherited from the weapon (weapon-profiles.js). */
const PER_MODE = ["auto", "area"];

/** Old dedicated fields a feature was read from; cleared once the editor writes the feature. */
const LEGACY_FIELDS = {
  area: { blast_area: 0, blast_power: 0, area: null },
  strengthMinimum: { strength_minimum: 0 },
};

/** Attack stats a mode carries (blank = the weapon's own). */
export const MODE_STATS = ["weapon_category", "damage", "difficulty", "range", "rate", "clip"];
/** An armor / gear mode's own clip (a weapon profile shows these on its row). */
const NON_WEAPON_MODE_CLIP = ["ammo", "spare_clips"];
/** Per-mode state that belongs to the character, never to a proposal: each mode's clip. */
export const MODE_STATE = ["ammo", "spare_clips", "spent_clips", "loaded_ammo"];

export const WEAPON_CATEGORY_OPTIONS = [
  "", "melee-axe", "melee-blade", "melee-club", "melee-fist", "melee-improvised", "melee-whip",
  "ranged-gun", "ranged-bow", "ranged-thrown", "ranged-military",
];

/** Round tags a gun / round can carry out of the box (M20 special ammunition). */
export const KNOWN_ROUND_TAGS = ["shotgun", "technocratic"];

const PARAM_LABELS = {
  size: "Blast area (10-ft steps)", power: "Blast dice", falloff: "Lost per yard", fire: "Fire",
  loads: "Loads", roundName: "Standard round", damageType: "Damage",
  status: "Status", when: "When", minSuccesses: "Successes needed", duration: "Turns (0 = until removed)",
  perSuccess: "1 turn per success", resistAttribute: "Resisted with", resistDifficulty: "Resist difficulty",
  value: "Strength", perDot: "Difficulty per missing dot", difficulty: "Difficulty", aimTurns: "Turns aiming",
  firstShotDice: "Dice on aimed shot", darkOnly: "Dark only", kind: "Reload",
};

const OPTION_LABELS = {
  when: { hit: "On a hit", damage: "When it deals damage", successes: "With enough successes" },
  resistAttribute: { "": "Not resisted", strength: "Strength", dexterity: "Dexterity", stamina: "Stamina", wits: "Wits", perception: "Perception", willpower: "Willpower" },
  damageType: { "": "Same as the gun", B: "Bashing", L: "Lethal", A: "Aggravated" },
  loads: { grenade: "Grenades", rocket: "Rockets" },
  roundOf: { "": "Not a launcher round", grenade: "Grenade launchers", rocket: "Rocket launchers" },
  kind: { clip: "Clip", revolver: "Revolver", bulletByBullet: "Bullet by bullet", nock: "Nock (bow)", crossbow: "Crossbow" },
};

const STAT_LABELS = {
  weapon_category: "Type", damage: "Damage", difficulty: "Difficulty", range: "Range", rate: "Rate", clip: "Clip",
  ammo: "Ammo", spare_clips: "Spare",
};

const ROUND_LABELS = {
  damageRating: "Damage (0 = the gun's)", damageType: "Damage type", armorReduction: "Armor reduced by",
  roundOf: "Fired from", afterHitDice: "After-hit dice", afterHitType: "After-hit damage", afterHitTurns: "For turns",
};

/** − / + limits per number param (anything else: 0–99). */
const PARAM_RANGE = {
  size: [0, 50], power: [0, 30], falloff: [0, 5],
  minSuccesses: [1, 10], duration: [0, 20], resistDifficulty: [2, 10],
  value: [1, 5], perDot: [1, 3],
  difficulty: [-3, 3], aimTurns: [0, 5], firstShotDice: [0, 5],
  damageRating: [0, 15], armorReduction: [0, 5], afterHitDice: [0, 15], afterHitTurns: [1, 10],
};
const MODE_DIFFICULTY_RANGE = [2, 10];

/** A param shown only when another one has a value. */
const VISIBLE_IF = {
  causesStatus: {
    minSuccesses: (p) => p.when === "successes",
    duration: (p) => !p.perSuccess,
    resistDifficulty: (p) => !!p.resistAttribute,
  },
};

// ── i18n (falls back to English when there's no game / key) ──
function tr(fullKey, fallback, data = null) {
  const i18n = globalThis.game?.i18n;
  const s = data ? i18n?.format?.(fullKey, data) : i18n?.localize?.(fullKey);
  return typeof s === "string" && s && s !== fullKey ? s : fallback;
}
const L = (key, fallback, data) => tr(`WODSYSTEM.ModesEditor.${key}`, fallback, data);
const pascal = (s) => String(s).split(/[-_ ]/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join("");

const readable = (key) => String(key).replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, c => c.toUpperCase());
const listOf = (raw) => (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : []))
  .filter(x => x && typeof x === "object");
const featureList = (raw) => listOf(raw).filter(f => typeof f.id === "string");
/** Modes with an id; one without (older / hand-made data) gets one from its place — kept, not dropped. */
const modeList = (raw, key = "modes") => listOf(raw).map((m, i) => (m.id ? m : { ...m, id: `${key}-${i}` }));
const clamp = (n, [lo, hi]) => Math.min(hi, Math.max(lo, n));
const randomId = () => Math.random().toString(36).slice(2, 12).padEnd(10, "0").slice(0, 10);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Which features the item itself (not a mode) may carry, by item type (and gear kind). */
export function itemLevelFeatures(itemType = "weapon", subtype = null) {
  if (itemType === "weapon") return EDITOR_FEATURES;
  if (itemType === "gear" && (subtype === "ammo" || subtype === "explosive")) return ["area", "causesStatus"];
  return [];
}

/** Features a mode may carry. */
const modeFeatureIds = (itemType) => (itemType === "weapon" ? EDITOR_FEATURES : NON_WEAPON_MODE_FEATURES);

/** The weapon's own features a weapon mode inherits (weapon-profiles.js `mergeFeatures`). */
function inheritedFeatures(system, itemType) {
  if (itemType !== "weapon") return [];
  return featuresOf(system).filter(f => EDITOR_FEATURES.includes(f.id) && !PER_MODE.includes(f.id));
}

// ---------------------------------------------------------------------------
// View-model
// ---------------------------------------------------------------------------

function optionLabel(key, o) {
  return L(`Option.${key}.${o === "" ? "none" : o}`, OPTION_LABELS[key]?.[o] ?? (o === "" ? "—" : readable(o)));
}

function paramView(featureId, key, def, params, ref, statuses) {
  const value = params[key];
  let label = L(`Param.${key}`, PARAM_LABELS[key] ?? readable(key));
  if (key === "size" && params.sizeUnit) label = L("Param.sizeIn", `Blast area (${params.sizeUnit})`, { unit: params.sizeUnit });
  const out = { key, label, type: def.type, value, ...ref, param: key };
  if (def.type === "select" || def.type === "status") {
    const options = def.type === "status"
      ? [{ value: "", label: "—" }, ...statuses.map(s => ({ value: s.id, label: s.name ?? s.id }))]
      : def.options.map(o => ({ value: o, label: optionLabel(key, o) }));
    if (value && !options.some(o => o.value === value)) options.push({ value, label: String(value) });
    out.type = "select";
    out.options = options.map(o => ({ ...o, selected: o.value === (value ?? "") }));
  }
  return out;
}

/**
 * One feature row: `{ id, label, description, on, multiple, canAdd, inherited, turnedOff,
 * unavailable, entries: [{ index, params }] }`.
 * @param {Array} current — the entries in force ({ id, params }): explicit, read from old fields, or inherited
 */
function featureRow(id, current, modeId, statuses, { inherited = false, turnedOff = false } = {}) {
  const def = FEATURES[id];
  const entries = current.filter(f => f.id === id);
  const on = entries.length > 0;
  // "Causes a status" with no status installed (public install without the status list) can't be set
  const unavailable = id === "causesStatus" && !statuses.length && !on;
  return {
    id, modeId, on, inherited: on && inherited, turnedOff, unavailable,
    label: L(`Feature.${id}.Label`, def.label), description: L(`Feature.${id}.Hint`, def.description),
    multiple: def.multiple === true, canAdd: on && def.multiple === true,
    entries: entries.map((f, index) => {
      const params = withDefaults(id, f.params ?? {});
      const ref = { modeId, featureId: id, index };
      return {
        index,
        removable: def.multiple === true,
        params: Object.entries(def.params ?? {})
          .filter(([key]) => VISIBLE_IF[id]?.[key]?.(params) ?? true)
          .map(([key, d]) => paramView(id, key, d, params, ref, statuses)),
      };
    }),
  };
}

function categoryLabel(o, itemType) {
  if (!o) return itemType === "weapon" ? L("SameAsItem", "Same as item") : L("NoAttack", "No attack");
  const fallback = readable(o.replace(/^(melee|ranged)-/, "")) + (o.startsWith("melee") ? " (melee)" : " (ranged)");
  return tr(`WODSYSTEM.CharacterSheet.Equipment.WeaponCategory.${pascal(o)}`, fallback);
}

function modeStatsView(mode, modeId, itemType) {
  const keys = itemType === "weapon" ? MODE_STATS : [...MODE_STATS, ...NON_WEAPON_MODE_CLIP];
  return keys.map(key => {
    const value = mode[key] ?? "";
    const base = { key, label: L(`Stat.${key}`, STAT_LABELS[key] ?? readable(key)), value, modeId, field: key };
    if (key === "weapon_category") {
      return { ...base, type: "select", options: WEAPON_CATEGORY_OPTIONS.map(o => ({ value: o, label: categoryLabel(o, itemType), selected: o === value })) };
    }
    if (key === "difficulty") return { ...base, type: "number", value: Number(value) > 0 ? Number(value) : "", clearable: Number(value) > 0 };
    return { ...base, type: "text" };
  });
}

/** Tag checkboxes: the known ones + whatever the item already has. */
function tagsView(list, modeId = "", listKey) {
  const have = Array.isArray(list) ? list.filter(t => typeof t === "string" && t && !t.startsWith("round:")) : [];
  const all = [...new Set([...KNOWN_ROUND_TAGS, ...have])];
  return { listKey, modeId, tags: all.map(tag => ({ tag, label: L(`Tag.${tag}`, readable(tag)), on: have.includes(tag) })) };
}

/** A round's own fields (ammunition / launcher round), or null. */
function roundView(system, itemType) {
  if (itemType !== "gear") return null;
  const step = (key, value) => ({ key, label: L(`Round.${key}`, ROUND_LABELS[key]), type: "number", value });
  const select = (key, value, options, optKey) => ({ key, label: L(`Round.${key}`, ROUND_LABELS[key]), type: "select",
    options: options.map(o => ({ value: o, label: optionLabel(optKey, o), selected: o === (value ?? "") })) });
  if (system.subtype === "explosive") {
    return { params: [select("roundOf", system.round_of ?? "", ["", "grenade", "rocket"], "roundOf")], tags: null };
  }
  if (system.subtype !== "ammo") return null;
  const o = system.damage_override ?? {};
  const a = system.after_hit ?? {};
  const params = [
    step("damageRating", Number(o.rating) || 0),
    select("damageType", o.type ?? "", ["", "B", "L", "A"], "damageType"),
    step("armorReduction", Number(system.armor_reduction) || 0),
    step("afterHitDice", Number(a.dice) || 0),
  ];
  if (Number(a.dice) > 0) {
    params.push(select("afterHitType", a.type ?? "L", ["B", "L", "A"], "damageType"));
    params.push(step("afterHitTurns", Number(a.turns) || 1));
  }
  return { params, tags: tagsView(system.usable_in, "", "usable_in") };
}

/** A mode's features in force: its own, read from its old fields, then inherited (not turned off). */
function modeCurrent(m, inherited) {
  const all = featureList(m.features);
  const off = all.filter(f => f.off).map(f => f.id);
  const own = all.filter(f => !f.off);
  const ownIds = new Set(all.map(f => f.id));
  const legacy = featuresOf({ ...m, features: [] }).filter(f => !ownIds.has(f.id));
  const have = new Set([...own, ...legacy].map(f => f.id));
  const inh = inherited.filter(f => !have.has(f.id) && !off.includes(f.id));
  return { current: [...own, ...legacy, ...inh], off, own, all, have };
}

/**
 * What the editor shows for an item.
 * @param {Object} system — the item's system data (with any draft laid over it)
 * @param {{ itemType?: string, statuses?: Array<{id, name}>, showModeStats?: "all"|"modes"|"none",
 *   knownProfileIds?: string[] }} [opts]
 *   showModeStats: "modes" on the sheet — a weapon profile already on the item has its own row
 *   (knownProfileIds), so only the others show stats here; "all" in the library.
 */
export function editorView(system = {}, { itemType = "weapon", statuses = [], showModeStats = "all", knownProfileIds = [] } = {}) {
  const allowed = itemLevelFeatures(itemType, system.subtype);
  const own = featuresOf(system).filter(f => allowed.includes(f.id));
  const inherited = inheritedFeatures(system, itemType);
  const modes = [
    ...modeList(system.profiles, "profiles").map(m => ({ m, listKey: "profiles" })),
    ...modeList(system.modes, "modes").map(m => ({ m, listKey: "modes" })),
  ].map(({ m, listKey }) => {
    const { current, off, have } = modeCurrent(m, inherited);
    const showStats = showModeStats === "all"
      || (showModeStats === "modes" && (listKey === "modes" || !knownProfileIds.includes(m.id)));
    return {
      id: m.id, name: m.name ?? "", listKey,
      stats: showStats ? modeStatsView(m, m.id, itemType) : null,
      tags: itemType === "weapon" ? tagsView(m.ammo_tags, m.id, "ammo_tags") : null,
      features: modeFeatureIds(itemType).map(id => featureRow(id, current, m.id, statuses, {
        inherited: !have.has(id) && inherited.some(f => f.id === id), turnedOff: off.includes(id),
      })),
    };
  });
  return {
    itemFeatures: allowed.length ? allowed.map(id => featureRow(id, own, "", statuses)) : null,
    round: roundView(system, itemType),
    weaponTags: itemType === "weapon" ? tagsView(system.ammo_tags, "", "ammo_tags") : null,
    modes,
    hasModes: modes.length > 0,
  };
}

// ---------------------------------------------------------------------------
// Edits
// ---------------------------------------------------------------------------

/** The value an input sends, as the param's own kind. */
function parseParam(def, raw, previous) {
  if (!def) return raw;
  if (def.type === "boolean") return raw === true || raw === "true" || raw === "on";
  if (def.type === "number") {
    if (String(raw ?? "").trim() === "") return previous;
    const n = Number(raw);
    return Number.isFinite(n) ? n : previous;
  }
  return String(raw ?? "");
}

/**
 * Apply one edit to a feature list. `current` is what's in force (explicit + read from old
 * fields / inherited); the result is the explicit list to store.
 */
function editFeatures(explicit, current, edit) {
  const { op, featureId: id } = edit;
  const def = FEATURES[id];
  if (!def) return explicit;
  const others = explicit.filter(f => f.id !== id);
  // Entries of this feature in force: explicit ones, else the one read from old fields / inherited
  let entries = explicit.filter(f => f.id === id);
  if (!entries.length) entries = current.filter(f => f.id === id).map(f => ({ id, params: { ...f.params } }));
  entries = entries.map(f => ({ id, params: withDefaults(id, f.params ?? {}) }));

  switch (op) {
    case "toggleFeature":
      return edit.value ? (entries.length ? [...others, ...entries] : [...others, { id, params: withDefaults(id, {}) }]) : others;
    case "addEntry":
      return def.multiple ? [...others, ...entries, { id, params: withDefaults(id, {}) }] : explicit;
    case "removeEntry":
      return [...others, ...entries.filter((_, i) => i !== Number(edit.index))];
    case "param":
    case "step": {
      const i = Number(edit.index) || 0;
      if (!entries[i]) return explicit;
      const pdef = def.params?.[edit.key];
      if (!pdef) return explicit;
      const prev = entries[i].params[edit.key];
      let value;
      if (op === "step") value = clamp((Number(prev) || 0) + (Number(edit.step) || 0), PARAM_RANGE[edit.key] ?? [0, 99]);
      else value = parseParam(pdef, edit.value, prev);
      if (pdef.type === "number" && op === "param") value = clamp(value, PARAM_RANGE[edit.key] ?? [-99, 99]);
      entries[i] = { id, params: { ...entries[i].params, [edit.key]: value } };
      return [...others, ...entries];
    }
    default:
      return explicit;
  }
}

/** The old fields to clear on `obj` once `featureId` is written as a feature (only those it has). */
function legacyClears(obj, featureId) {
  return Object.fromEntries(Object.entries(LEGACY_FIELDS[featureId] ?? {}).filter(([k]) => k in (obj ?? {})));
}

/** A new mode (own stats blank = the weapon's; own clip). An armor / gear mode starts as an attack. */
export function newMode(name, id = randomId(), itemType = "weapon") {
  return {
    id, name, weapon_category: itemType === "weapon" ? "" : "melee-improvised",
    damage: "", difficulty: "", range: "", rate: "", clip: "",
    ammo: null, spare_clips: "", auto_capable: false, features: [],
  };
}

/** Next free default name: "Mode 3" is skipped while a "Mode 3" exists. */
function freeName(existing, modeName, start) {
  const names = new Set(existing.map(m => String(m.name ?? "")));
  for (let n = start; n < start + 100; n++) if (!names.has(modeName(n))) return modeName(n);
  return modeName(start); // a namer that ignores the number: take it as it is
}

function toggleTag(list, tag, on) {
  const have = Array.isArray(list) ? list.filter(t => typeof t === "string" && t) : [];
  const t = String(tag ?? "").trim().toLowerCase().replace(/\s+/g, "-");
  if (!t) return have;
  return on ? [...new Set([...have, t])] : have.filter(x => x !== t);
}

/** A round's own field (ammunition / launcher round). */
function roundEdit(system, edit) {
  const key = edit.key;
  const o = { rating: null, type: null, ...(system.damage_override ?? {}) };
  const a = system.after_hit ?? null;
  const stepped = (prev) => (edit.op === "roundStep"
    ? clamp((Number(prev) || 0) + (Number(edit.step) || 0), PARAM_RANGE[key] ?? [0, 99])
    : clamp(Number(edit.value) || 0, PARAM_RANGE[key] ?? [0, 99]));
  const override = (next) => (next.rating === null && !next.type ? { damage_override: null } : { damage_override: next });
  switch (key) {
    case "damageRating": { const n = stepped(o.rating); return override({ ...o, rating: n > 0 ? n : null }); }
    case "damageType": return override({ ...o, type: ["B", "L", "A"].includes(edit.value) ? edit.value : null });
    case "armorReduction": return { armor_reduction: stepped(system.armor_reduction) };
    case "afterHitDice": {
      const n = stepped(a?.dice);
      return { after_hit: n > 0 ? { type: "L", turns: 1, ...(a ?? {}), dice: n } : null };
    }
    case "afterHitType": return a ? { after_hit: { ...a, type: ["B", "L", "A"].includes(edit.value) ? edit.value : "L" } } : {};
    case "afterHitTurns": return a ? { after_hit: { ...a, turns: stepped(a.turns ?? 1) } } : {};
    case "roundOf": return { round_of: ["grenade", "rocket"].includes(edit.value) ? edit.value : "" };
    default: return {};
  }
}

/** A feature edit on one mode: own entries, its old fields, inherited ones (turn off = `{ id, off: true }`). */
function editModeFeature(m, edit, inherited) {
  const id = edit.featureId;
  const { current, off, own, all } = modeCurrent(m, inherited);
  const fromItem = inherited.some(f => f.id === id);
  const offEntries = all.filter(f => f.off && f.id !== id);
  if (edit.op === "toggleFeature" && edit.value && off.includes(id)) {
    // Back on: inherit the weapon's again
    return { ...m, features: [...own, ...offEntries] };
  }
  if (edit.op === "toggleFeature" && !edit.value) {
    const features = [...own.filter(f => f.id !== id), ...offEntries, ...(fromItem ? [{ id, off: true }] : [])];
    return { ...m, features, ...legacyClears(m, id) };
  }
  const features = editFeatures(own, current, edit);
  return { ...m, features: [...features, ...offEntries], ...legacyClears(m, id) };
}

/**
 * Apply one editor edit.
 * @param {Object} system — the item's system data (with any draft laid over it)
 * @param {{ op: string, modeId?: string, featureId?: string, index?: number, key?: string,
 *   field?: string, value?: any, step?: number, list?: string, tag?: string }} edit
 * @param {{ itemType?: string, newId?: () => string, modeName?: (n: number) => string }} [opts]
 * @returns {Object} system fields to write (empty when nothing changed)
 */
export function applyEdit(system = {}, edit = {}, { itemType = "weapon", newId = randomId, modeName = (n) => L("DefaultModeName", `Mode ${n}`, { n }) } = {}) {
  const profiles = modeList(system.profiles, "profiles");
  const modes = modeList(system.modes, "modes");

  if (edit.op === "addMode") {
    // A weapon's modes are its profiles (they get a row of their own on the sheet)
    const listKey = itemType === "weapon" ? "profiles" : "modes";
    const list = listKey === "profiles" ? profiles : modes;
    const name = freeName([...profiles, ...modes], modeName, profiles.length + modes.length + 1);
    return { [listKey]: [...list, newMode(name, newId(), itemType)] };
  }

  if (edit.op === "roundField" || edit.op === "roundStep") {
    if (itemType !== "gear" || !["ammo", "explosive"].includes(system.subtype)) return {};
    return roundEdit(system, edit);
  }

  if ((edit.op === "toggleTag" || edit.op === "addTag") && !edit.modeId) {
    const list = edit.list === "usable_in" ? "usable_in" : "ammo_tags";
    if (list === "usable_in" ? !(itemType === "gear" && system.subtype === "ammo") : itemType !== "weapon") return {};
    return { [list]: toggleTag(system[list], edit.tag ?? edit.value, edit.op === "addTag" ? true : edit.value === true) };
  }

  if (edit.modeId) {
    const listKey = profiles.some(m => m.id === edit.modeId) ? "profiles" : modes.some(m => m.id === edit.modeId) ? "modes" : null;
    if (!listKey) return {};
    const list = listKey === "profiles" ? profiles : modes;
    if (edit.op === "removeMode") return { [listKey]: list.filter(m => m.id !== edit.modeId) };
    const inherited = inheritedFeatures(system, itemType);
    const next = list.map(m => {
      if (m.id !== edit.modeId) return m;
      if (edit.op === "modeField") {
        if (edit.field === "name") return { ...m, name: String(edit.value ?? "") };
        const keys = itemType === "weapon" ? MODE_STATS : [...MODE_STATS, ...NON_WEAPON_MODE_CLIP];
        if (!keys.includes(edit.field)) return m;
        if (edit.field === "difficulty") {
          const n = Number(edit.value);
          return { ...m, difficulty: String(edit.value ?? "").trim() === "" || !Number.isFinite(n) ? "" : clamp(n, MODE_DIFFICULTY_RANGE) };
        }
        if (edit.field === "ammo") {
          const raw = String(edit.value ?? "").trim();
          return { ...m, ammo: raw === "" ? null : Math.max(0, parseInt(raw, 10) || 0) };
        }
        return { ...m, [edit.field]: String(edit.value ?? "").trim() };
      }
      if (edit.op === "modeStep" && edit.field === "difficulty") {
        // First step starts from the difficulty in force: the weapon's own (else 6)
        const prev = Number(m.difficulty) > 0 ? Number(m.difficulty) : (Number(system.difficulty) > 0 ? Number(system.difficulty) : 6);
        return { ...m, difficulty: clamp(prev + (Number(edit.step) || 0), MODE_DIFFICULTY_RANGE) };
      }
      if (edit.op === "toggleTag" || edit.op === "addTag") {
        if (itemType !== "weapon") return m;
        return { ...m, ammo_tags: toggleTag(m.ammo_tags, edit.tag ?? edit.value, edit.op === "addTag" ? true : edit.value === true) };
      }
      if (!modeFeatureIds(itemType).includes(edit.featureId)) return m;
      return editModeFeature(m, edit, inherited);
    });
    return same(next, list) ? {} : { [listKey]: next };
  }

  // The item's own features
  if (!itemLevelFeatures(itemType, system.subtype).includes(edit.featureId)) return {};
  const explicit = featureList(system.features);
  const current = featuresOf(system);
  const features = editFeatures(explicit, current, edit);
  // Once written as a feature, the old field it was read from is cleared (one source of truth)
  return { features, ...legacyClears(system, edit.featureId) };
}

/**
 * Item update (dot paths) from `applyEdit`'s result.
 * @returns {Object} e.g. { "system.features": [...], "system.strength_minimum": 0 }
 */
export function toItemUpdate(patch = {}) {
  return Object.fromEntries(Object.entries(patch).map(([k, v]) => [`system.${k}`, v]));
}

/** Scalar fields the editor owns — the library's stat boxes leave them out (one place to edit). */
export const EDITOR_SCALARS = ["strength_minimum", "blast_area", "blast_power", "armor_reduction", "round_of"];

/** The fields the editor owns: what a player's change proposal carries. */
export const EDITOR_OWNED = [...new Set([
  "features", "profiles", "modes", "ammo_tags", "usable_in", "damage_override", "after_hit",
  ...Object.values(LEGACY_FIELDS).flatMap(o => Object.keys(o)), "armor_reduction", "round_of",
])];

/** The editor-owned part of an item's system data (a player's working copy / a proposal). */
export function editorPart(system = {}) {
  const out = {};
  for (const key of EDITOR_OWNED) if (key in (system ?? {})) out[key] = structuredClone(system[key]);
  return out;
}

const keepState = (cur) => Object.fromEntries(MODE_STATE.filter(f => f in (cur ?? {})).map(f => [f, cur[f]]));
const stats = (m) => Object.fromEntries(Object.entries(m ?? {}).filter(([k]) => !MODE_STATE.includes(k)));

/**
 * The item update for an approved change proposal. With the item as it was when the player started
 * (`base`), only what the player changed is applied — anything changed on the item since (the
 * GM's edits, shots fired, another approved change) stays. Each mode keeps the clip state it has
 * NOW. Without a base (older proposals) the proposed modes / features are written whole.
 * @param {Object} currentSystem — the item's system data now
 * @param {Object} proposed — the proposal's system part (editor-owned fields)
 * @param {Object|null} [base] — the editor-owned part of the item when the player started
 * @returns {Object} system fields to write
 */
export function changeProposalPatch(currentSystem = {}, proposed = {}, base = null) {
  const out = {};
  for (const key of EDITOR_OWNED) {
    if (!(key in proposed)) continue;
    if (base && same(proposed[key], base[key])) continue; // the player didn't touch it
    if (key === "profiles" || key === "modes") {
      const nowList = modeList(currentSystem?.[key], key);
      const proposedList = modeList(proposed[key], key);
      if (!base) {
        const now = new Map(nowList.map(m => [m.id, m]));
        out[key] = proposedList.map(m => ({ ...m, ...keepState(now.get(m.id)) }));
        continue;
      }
      const baseMap = new Map(modeList(base[key], key).map(m => [m.id, m]));
      const propMap = new Map(proposedList.map(m => [m.id, m]));
      const nowIds = new Set(nowList.map(m => m.id));
      const changed = (id) => propMap.has(id) && !same(stats(propMap.get(id)), stats(baseMap.get(id)));
      out[key] = [
        // removed by the player → gone; changed by the player → theirs (with the clip it has now)
        ...nowList.filter(m => !(baseMap.has(m.id) && !propMap.has(m.id)))
          .map(m => (changed(m.id) ? { ...propMap.get(m.id), ...keepState(m) } : m)),
        // added by the player
        ...proposedList.filter(m => !baseMap.has(m.id) && !nowIds.has(m.id)),
      ];
    } else {
      out[key] = structuredClone(proposed[key]);
    }
  }
  return out;
}

/**
 * What a change proposal changes, for the GM: ["Mode "Burst" added", "The item's features changed", ...].
 * @param {Object} proposed — the proposal's system part
 * @param {Object|null} base — the item's editor-owned part when the player started (null: unknown)
 */
export function describeChange(proposed = {}, base = null) {
  if (!base) return [L("Change.Whole", "Replaces the item's modes and features")];
  const out = [];
  const legacyKeys = new Set(Object.values(LEGACY_FIELDS).flatMap(o => Object.keys(o)));
  for (const key of EDITOR_OWNED) {
    if (!(key in proposed) || same(proposed[key], base[key])) continue;
    if (key === "profiles" || key === "modes") {
      const b = new Map(modeList(base[key], key).map(m => [m.id, m]));
      const p = new Map(modeList(proposed[key], key).map(m => [m.id, m]));
      for (const [id, m] of p) {
        if (!b.has(id)) out.push(L("Change.ModeAdded", `Mode "${m.name}" added`, { name: m.name }));
        else if (!same(stats(m), stats(b.get(id)))) out.push(L("Change.ModeChanged", `Mode "${m.name}" changed`, { name: m.name }));
      }
      for (const [id, m] of b) if (!p.has(id)) out.push(L("Change.ModeRemoved", `Mode "${m.name}" removed`, { name: m.name }));
    } else if (key === "features" || legacyKeys.has(key)) {
      out.push(L("Change.Features", "The item's features changed"));
    } else {
      out.push(L("Change.Round", "The round's own stats changed"));
    }
  }
  return [...new Set(out)];
}
