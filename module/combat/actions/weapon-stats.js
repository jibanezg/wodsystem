import { isShield } from "../../items/shield.js";
/**
 * Weapon / armor stat readers.
 *
 * Items created from the sheet (and template.json) store weapon damage as free text in
 * `system.damage` (e.g. "2", "+2", "Str+2", "Str+2/L", "4L") and armor as `system.rating`.
 * The newer item schema (item-schema.js) uses `damage_rating` / `damage_type` / `soak_rating`.
 * These helpers read either shape so combat works for both.
 */

const DAMAGE_TYPES = new Set(["B", "L", "A"]);

/**
 * Parse a weapon's damage into a numeric weapon bonus and damage type.
 * @param {Object} system - item.system
 * @returns {{ bonus: number, type: string|null, addsStrength: boolean }}
 */
export function parseWeaponDamage(system = {}) {
  const raw = system.damage;
  let bonus = Number.isFinite(system.damage_rating) ? system.damage_rating : null;
  let type = DAMAGE_TYPES.has(system.damage_type) ? system.damage_type : null;
  let addsStrength = false;

  if (raw !== undefined && raw !== null && String(raw).trim() !== "") {
    const text = String(raw).trim().toUpperCase();
    addsStrength = /STR/.test(text);
    if (bonus === null) {
      const num = text.match(/[+-]?\s*\d+/);
      bonus = num ? parseInt(num[0].replace(/\s+/g, ""), 10) : 0;
    }
    if (!type) {
      const t = text.match(/(?:\/|\s|\d)([BLA])\b/) ?? text.match(/^([BLA])$/);
      if (t) type = t[1];
    }
  }

  // M20: hand-to-hand and thrown weapons deal Strength + the weapon's bonus. That's damage
  // only — the attack roll is Dexterity + ability. ("2/L" on a knife means Str+2.)
  const category = system.weapon_category;
  if (isMeleeCategory(category) || category === "ranged-thrown") addsStrength = true;

  return { bonus: bonus ?? 0, type, addsStrength };
}

/** Default damage type by category when the item doesn't specify one (M20: clubs bash, the rest are lethal). */
export function defaultDamageType(category) {
  return category === "melee-club" ? "B" : "L";
}

/** Armor soak bonus: schema `soak_rating`, sheet/template `rating`. */
export function armorSoak(system = {}) {
  // A shield adds no soak dice: it reduces projectile successes instead (shield.js)
  if (isShield(system)) return 0;
  const v = system.soak_rating ?? system.armor_rating ?? system.rating ?? 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** Armor soaks lethal unless explicitly unticked (armor predating the tick soaks lethal). */
export function armorSoaksLethal(system = {}) {
  return system.soaks_lethal !== false && (system.covers_lethal ?? true) !== false;
}

/** Armor soaks aggravated only when ticked (enchanted / warded). */
export function armorSoaksAggravated(system = {}) {
  return system.soaks_aggravated === true || system.covers_aggravated === true;
}

/**
 * Dexterity penalty while worn, as a positive number of dice. The sheet stores PEN as 0..-5;
 * catalog data may use dex_penalty / dexterity_penalty. A "no Dexterity penalty" property cancels it.
 */
export function armorDexPenalty(system = {}) {
  if (system.no_dex_penalty === true) return 0;
  const raw = system.penalty ?? system.dex_penalty ?? system.dexterity_penalty ?? 0;
  const n = Math.abs(Number(raw));
  return Number.isFinite(n) ? n : 0;
}

/** True for any melee weapon category (melee-blade, melee-club, melee-axe, melee-whip, ...). */
export function isMeleeCategory(category) {
  return typeof category === "string" && category.startsWith("melee-");
}
