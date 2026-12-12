/**
 * Item feature registry (STORY-13.7, PROP-010 Part 2) — pure, no Foundry globals.
 *
 * A feature is a rule hook, defined ONCE here, that an item or one of its modes can carry as
 * data: `features: [{ id, params }]`. Every feature is optional. Domain code asks "does this
 * weapon / mode have feature X, with which params?" — never the item's name (ADR-019 spirit).
 *
 * The ADAPTER (`featuresOf`) also reads today's dedicated fields as features, so old items and
 * the M20 data work unchanged:
 *   auto_capable → auto · rate ≥ 3 → burst · bow / XBOW / revolver → reload ·
 *   two_handed / one_hand_difficulty / two_hand_damage → grips · shield fields → shield ·
 *   blast_area / blast_power / burn → area · grantsEffects → grantsEffects.
 * Explicit `features` entries win over the ones read from those fields.
 *
 * 13-8 added launcher and expends; 13-9 causesStatus (several allowed), strengthMinimum, sight, flatDamage.
 */

/** Reload kinds (M20): how the weapon / mode is loaded. */
export const RELOAD_KINDS = ["clip", "revolver", "bulletByBullet", "nock", "crossbow"];
/** Other spellings of a reload kind (PROP-010 wrote "speed-loader" / "bullet by bullet"). */
const RELOAD_ALIASES = {
  speedLoader: "revolver", "speed-loader": "revolver", speedloader: "revolver",
  "bullet-by-bullet": "bulletByBullet", bullet: "bulletByBullet", "bullet by bullet": "bulletByBullet",
};

/**
 * The registry. `params`: name → { type: "number"|"boolean"|"select"|"text", default, options? }.
 * `hook`: where the engine applies it (documentation + the 13-10 editor's grouping).
 */
export const FEATURES = {
  auto: {
    label: "Full auto", hook: "fireModes",
    description: "Full-auto (+10 dice, +2 difficulty, empties the clip) and strafing.",
    params: {},
  },
  burst: {
    label: "Three-round burst", hook: "fireModes",
    description: "Three-round burst (+3 dice, +1 difficulty, 3 rounds).",
    params: {},
  },
  reload: {
    label: "Reload", hook: "reload",
    description: "Clip: one action (the shot after it −2 dice). Revolver: a speed-loader is one action, loose rounds the whole turn. Bullet by bullet: the whole turn. Nock: one action, no dice lost (Archery 3+ nocks with the shot). Crossbow: the whole turn.",
    params: { kind: { type: "select", options: RELOAD_KINDS, default: "clip" } },
  },
  grips: {
    label: "Grip", hook: "attack",
    description: "Two-handed weapon; difficulty when used one-handed; extra damage two-handed.",
    params: {
      twoHanded: { type: "boolean", default: true },
      oneHandDifficulty: { type: "number", default: 0 },
      twoHandDamage: { type: "number", default: 0 },
    },
  },
  area: {
    label: "Area attack", hook: "area",
    // Always a burst around where it lands (M20 explosives). Size is the Blast Area in 10-foot
    // steps; falloff the successes lost per yard beyond it (0 = nobody outside the area is hit).
    // Burning afterwards is a status (causesStatus: On Fire), not an area setting (review 2026-12-12).
    description: "Hits everyone in the area (M20 explosions): blast power dice, full damage inside the area, −1 success per yard outward.",
    params: {
      size: { type: "number", default: 1 },
      power: { type: "number", default: 6 },
      falloff: { type: "number", default: 1 },
      fire: { type: "boolean", default: false },
    },
  },
  shield: {
    label: "Shield", hook: "defense",
    description: "Shield rating and the difficulty it adds to hit the bearer.",
    params: { rating: { type: "number", default: 1 }, difficulty: { type: "number", default: 1 } },
  },
  // STORY-13.8: a launcher fires the round it's loaded with (a grenade / rocket item); with
  // nothing special loaded it fires its standard round, described by these params.
  launcher: {
    label: "Launcher", hook: "area",
    description: "Fires explosive rounds: the loaded grenade / rocket item's blast, else the standard round below.",
    params: {
      loads: { type: "select", options: ["grenade", "rocket"], default: "grenade" },
      roundName: { type: "text", default: "" },
      size: { type: "number", default: 3 },
      power: { type: "number", default: 12 },
      fire: { type: "boolean", default: false },
      damageType: { type: "select", options: ["B", "L", "A"], default: "L" },
    },
  },
  // STORY-13.8: thrown grenades, Molotovs, dynamite — each attack uses one from the quantity
  expends: {
    label: "Used up", hook: "ammo",
    description: "Each attack uses one from the item's quantity; none left, no attack.",
    params: {},
  },
  // STORY-13.9 ─────────────────────────────────────────────────────────────
  // Puts a status from the status-effect registry (status-effects.json) on whoever is hit. An item
  // / mode may carry several. Any status in the registry can be named — no code per status.
  causesStatus: {
    label: "Causes a status", hook: "afterAttack", multiple: true,
    description: "On a hit (or when it deals damage, or with enough successes) the target gets a status — for a number of turns, unless resisted.",
    params: {
      status: { type: "status", default: "" },
      when: { type: "select", options: ["hit", "damage", "successes"], default: "hit" },
      minSuccesses: { type: "number", default: 1 },
      duration: { type: "number", default: 0 },        // turns; 0 = until it ends the status's own way
      perSuccess: { type: "boolean", default: false }, // duration = 1 turn per success (M20 tear gas)
      resistAttribute: { type: "select", options: ["", "strength", "dexterity", "stamina", "wits", "perception", "willpower"], default: "" },
      resistDifficulty: { type: "number", default: 6 },
    },
  },
  strengthMinimum: {
    label: "Strength minimum", hook: "attack",
    description: "Too heavy below this Strength: +1 difficulty per missing dot (M20 heavy weapons).",
    params: { value: { type: "number", default: 3 }, perDot: { type: "number", default: 1 } },
  },
  sight: {
    label: "Sight", hook: "attack",
    description: "After aiming the turns it needs: −difficulty; a scope adds dice to that aimed shot; night vision only in the dark.",
    params: {
      difficulty: { type: "number", default: -1 },
      aimTurns: { type: "number", default: 1 },
      firstShotDice: { type: "number", default: 0 },
      darkOnly: { type: "boolean", default: false },
    },
  },
  flatDamage: {
    label: "No extra damage from successes", hook: "damage",
    description: "Damage is the weapon's alone — successes on the attack add nothing (M20 tasers, sprays).",
    params: {},
  },
  grantsEffects: {
    label: "Grants effects", hook: "passive",
    description: "Turns status effects on while equipped (magic items, Wonders, bonuses).",
    params: {},
  },
};

/** Register a feature (later stories). */
export function registerFeature(id, def) {
  FEATURES[id] = def;
}

const isBlankParam = (v) => v === null || v === undefined || v === "";

/** Params with the registry defaults filled in; a blank (null / "") param takes its default. */
export function withDefaults(id, params = {}) {
  const defs = FEATURES[id]?.params ?? {};
  const out = {};
  for (const [k, v] of Object.entries(params ?? {})) if (!isBlankParam(v)) out[k] = v;
  for (const [k, d] of Object.entries(defs)) if (!(k in out)) out[k] = d.default;
  return out;
}

const listOf = (raw) => (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : []))
  .filter(f => f && typeof f.id === "string");

/** Features read from today's dedicated fields (the adapter). */
export function legacyFeatures(system = {}) {
  const out = [];
  if (system.auto_capable === true) out.push({ id: "auto", params: {} });
  if ((Number(system.rate) || 0) >= 3) out.push({ id: "burst", params: {} });

  const category = system.weapon_category;
  if (category === "ranged-bow") out.push({ id: "reload", params: { kind: system.crossbow === true ? "crossbow" : "nock" } });
  else if (system.revolver === true) out.push({ id: "reload", params: { kind: "revolver" } });

  if (system.two_handed === true || Number(system.one_hand_difficulty) || Number(system.two_hand_damage)) {
    out.push({ id: "grips", params: {
      twoHanded: system.two_handed === true,
      oneHandDifficulty: Number(system.one_hand_difficulty) || 0,
      twoHandDamage: Number(system.two_hand_damage) || 0,
    } });
  }
  if (system.armor_type === "shield" || Number(system.shield_rating) > 0) {
    out.push({ id: "shield", params: { rating: Number(system.shield_rating) || 0, difficulty: Number(system.shield_difficulty ?? system.shield_block_bonus) || 1 } });
  }
  if ((Number(system.blast_area) || 0) > 0) {
    out.push({ id: "area", params: {
      size: Number(system.blast_area) || 0, power: Number(system.blast_power) || 0,
      // Fire (blast difficulty 4, M20 "fire / napalm"): it burns AND it's aggravated (Molotov,
      // gasoline, napalm). Dynamite burns but is a concussion blast (user decision 2026-12-12)
      falloff: 1, fire: system.burn === true && system.damage_type === "A",
    } });
  }
  // A special round's own area (Tear Gas Rounds' cloud, Explosive Shells — STORY-13.8 data)
  if (system.subtype === "ammo" && system.area && typeof system.area === "object"
      && ((Number(system.area.size) || 0) > 0 || (Number(system.area.power) || 0) > 0)) {
    out.push({ id: "area", params: { falloff: 1, fire: false, ...system.area,
      size: Number(system.area.size) || 0, power: Number(system.area.power) || 0 } });
  }
  if (Array.isArray(system.grantsEffects) && system.grantsEffects.length) out.push({ id: "grantsEffects", params: {} });
  // STORY-13.9: the dedicated fields of heavy weapons and gun sights
  if ((Number(system.strength_minimum) || 0) > 0) out.push({ id: "strengthMinimum", params: { value: Number(system.strength_minimum), perDot: 1 } });
  if (system.subtype === "sight") {
    out.push({ id: "sight", params: { difficulty: Number(system.difficulty_mod) || 0, aimTurns: Number(system.aim_turns) || 0,
      firstShotDice: Number(system.first_shot_dice) || 0, darkOnly: system.dark_only === true } });
  }
  return out;
}

/**
 * Every feature of an item's (effective) system data: the explicit `features` list plus the ones
 * read from today's fields; an explicit entry replaces a read one with the same id.
 * @returns {Array<{ id, params }>}
 */
export function featuresOf(system = {}) {
  const explicit = listOf(system?.features);
  // `{ id, off: true }` (a mode turning off what it would inherit) also hides the old field's
  const ids = new Set(explicit.map(f => f.id));
  return [...explicit.filter(f => !f.off), ...legacyFeatures(system).filter(f => !ids.has(f.id))]
    .map(f => ({ id: f.id, params: withDefaults(f.id, f.params ?? {}) }));
}

/**
 * The params of a feature in the item's own `features` list only (not read from old fields), or
 * null. For rules whose old fields are read elsewhere (shield.js) — an explicit entry wins.
 */
export function explicitFeature(system, id) {
  const f = listOf(system?.features).find(x => x.id === id && !x.off);
  return f ? withDefaults(id, f.params ?? {}) : null;
}

/** The params of one feature, or null when the item / mode doesn't have it. */
export function featureParams(system, id) {
  return featuresOf(system).find(f => f.id === id)?.params ?? null;
}

export const hasFeature = (system, id) => featureParams(system, id) !== null;

/** Every entry of a feature an item / mode may carry several of (causesStatus), with defaults. */
export function featureEntries(system, id) {
  return listOf(system?.features).filter(f => f.id === id && !f.off).map(f => withDefaults(id, f.params ?? {}));
}

/**
 * How this weapon / mode reloads: "clip" | "revolver" | "bulletByBullet" | "nock" | "crossbow".
 * Anything with a clip and no reload feature uses a clip.
 */
export function reloadKind(system = {}) {
  const raw = featureParams(system, "reload")?.kind;
  const kind = RELOAD_ALIASES[raw] ?? raw;
  return RELOAD_KINDS.includes(kind) ? kind : "clip";
}

/** The area this weapon / mode hits, or null: { size, power, falloff, fire }. */
export function areaOf(system = {}) {
  const area = featureParams(system, "area");
  return area && (Number(area.size) > 0 || Number(area.power) > 0) ? area : null;
}

/**
 * Merge a mode's explicit features over the item's: item-level features apply to every mode
 * unless the mode has its own entry with the same id — or turns it off (`{ id, off: true }`,
 * the 13-10 editor: a bayonet mode that isn't "flat damage" like its taser).
 */
export function mergeFeatures(itemFeatures, modeFeatures) {
  const mode = listOf(modeFeatures);
  const ids = new Set(mode.map(f => f.id));
  return [...listOf(itemFeatures).filter(f => !ids.has(f.id)), ...mode.filter(f => !f.off)];
}
