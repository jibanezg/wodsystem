/**
 * ItemSchema — Canonical field definitions for WoD item types.
 * Schema is additive — new fields don't break existing items.
 *
 * STORY-022: Wonder extension, instrument flags, weapon/armor/gear subtypes.
 * ADR-005: Any item can have wonder extension and/or instrument flag.
 */

/**
 * Base fields present on ALL item types.
 */
export const BASE_FIELDS = {
  equipped: false,
  resource_tier: 0,
  wonder: {
    enabled: false,
    rating: 0,
    effect_description: "",
  },
  instrument: {
    isInstrument: false,
    sphereAffinity: "",
    isUnique: false,
    isPersonalized: false,
  },
};

/**
 * Weapon fields (type: "weapon").
 */
export const WEAPON_FIELDS = {
  damage_rating: 0,
  damage_type: "L",
  concealment: "N",
  difficulty: 6,
  range: 0,
  rate: 1,              // STORY-11.8: bursts/turn. >=3 enables 3-round burst fire mode in the action palette.
  clip: 0,
  auto_capable: false,  // STORY-11.8: when true, the "Autofire" option is offered in the palette fire-mode dropdown.
  weapon_category: "",   // no type until one is chosen (a weapon can't attack until it has one)
  profiles: [],          // extra firing profiles of a special weapon (own stats, own clip) — weapon-profiles.js
  special_notes: [],
  appliedToxin: null,
  loadedAmmo: null,
};

/**
 * Ammo fields (ammo items — B6).
 */
export const AMMO_FIELDS = {
  onHitEffects: [],
  ammo_type: "standard",
  quantity: 0,
};

/**
 * Armor fields (type: "armor").
 */
export const ARMOR_FIELDS = {
  soak_rating: 0,
  mobility_penalty: 0,
  armor_type: "clothing",
  shield_block_bonus: 0,
};

/**
 * Gear fields (type: "gear").
 */
export const GEAR_FIELDS = {
  subtype: "gear",
  // Explosive subtype
  blast_area: 0,
  blast_power: 0,
  burn: false,
  // Toxin subtype
  toxin_rating: 0,
  toxin_difficulty: 6,
  damage_type: "B",
  damage_per_turn: 0,
  duration: 0,
  interval: "perTurn",
  drugConditionId: null,
  // Vehicle subtype
  safe_speed: 0,
  max_speed: 0,
  maneuver: 0,
  crew: 1,
  durability: 0,
  structure: 0,
  weapons_notes: "",
};

/**
 * Valid weapon categories.
 * STORY-11.10: single source of truth for weapon classification (ADR-027).
 * The `"melee-"` / `"ranged-"` prefix is load-bearing — combat readers derive
 * melee vs ranged from the prefix rather than a separate `subtype` field.
 * Gear `subtype` (explosive/toxin/vehicle) is a different concept.
 */
export const WEAPON_CATEGORIES = [
  "melee-axe", "melee-blade", "melee-club", "melee-fist",
  "melee-improvised", "melee-whip",
  "ranged-gun", "ranged-bow", "ranged-thrown", "ranged-military",
];

/** Valid armor types. */
export const ARMOR_TYPES = [
  "natural", "cybernetic", "clothing", "light", "medium",
  "heavy", "technocratic", "shield",
];

/** Valid gear subtypes. */
export const GEAR_SUBTYPES = ["gear", "ammo", "sight", "explosive", "toxin", "vehicle"]; // ammo / sight: STORY-13.2

/** Valid concealment levels. */
export const CONCEALMENT_LEVELS = ["P", "J", "T", "N"];

/**
 * Apply base fields defaults to an item's system data.
 * Non-destructive — only sets fields that don't already exist.
 * @param {Object} system — item.system
 * @returns {Object} — system with defaults applied
 */
export function applyDefaults(system) {
  const result = { ...system };

  // Base fields
  if (result.equipped === undefined) result.equipped = BASE_FIELDS.equipped;
  if (result.resource_tier === undefined) result.resource_tier = BASE_FIELDS.resource_tier;
  if (!result.wonder) result.wonder = { ...BASE_FIELDS.wonder };
  if (!result.instrument) result.instrument = { ...BASE_FIELDS.instrument };

  return result;
}
