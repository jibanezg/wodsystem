/**
 * Weapon fields migration — STORY-11.9 + STORY-11.10.
 *
 * Back-fills schema additions on existing weapon items:
 *   STORY-11.9: `system.auto_capable: false` when missing; `system.rate` normalized to number.
 *   STORY-11.10 (ADR-027): infer `weapon_category` from legacy `subtype` when missing; remove `subtype` field.
 *
 * Idempotent — safe to re-run. No schemaVersion bump because the changes are
 * structural defaults on existing fields, not a full schema migration.
 *
 * Matches the pattern of `specialty-migration.js`:
 *   - Player login → `runPlayerWeaponMigration(ownedActors)` (migrate owned only)
 *   - GM login    → `runGmWeaponValidationPass(actors)` (all actors, emit notification)
 */

const WEAPON_TYPE = "weapon";

// STORY-11.10 canonical category list — must stay in sync with WEAPON_CATEGORIES in item-schema.js
const VALID_CATEGORIES = new Set([
  "melee-axe", "melee-blade", "melee-club", "melee-fist",
  "melee-improvised", "melee-whip",
  "ranged-gun", "ranged-bow", "ranged-thrown", "ranged-military",
]);

/**
 * Infer a weapon_category from a legacy subtype value.
 * - "melee" or anything melee-ish → "melee-blade" (default melee)
 * - "ranged" → "ranged-gun" (default ranged)
 * - unknown / missing → "melee-blade" (safe default; user can pick specific via dropdown)
 * @param {string|undefined} subtype
 * @returns {string}
 */
function inferCategoryFromSubtype(subtype) {
  if (subtype === "ranged") return "ranged-gun";
  return "melee-blade";
}

/**
 * Normalize a single weapon item's system fields. Returns the update payload
 * (dot-notation paths suitable for Document.update) or null if already canonical.
 *
 * @param {Object} system — weapon's current system data
 * @returns {Object|null} — update payload or null if no change needed
 */
function computeWeaponUpdates(system) {
  if (!system || typeof system !== "object") return null;
  const updates = {};

  // auto_capable — default false when missing
  if (!Object.prototype.hasOwnProperty.call(system, "auto_capable")) {
    updates["system.auto_capable"] = false;
  }

  // rate — canonical = finite number >= 1. Anything else (string, null, negative,
  // zero, NaN) gets replaced with 1. Only write when the existing value differs.
  const rateNum = Number(system.rate);
  const canonicalRate = (Number.isFinite(rateNum) && rateNum >= 1) ? rateNum : 1;
  if (system.rate !== canonicalRate) {
    updates["system.rate"] = canonicalRate;
  }

  // STORY-11.10: weapon_category is the single source of truth. When missing OR
  // not in the canonical set, infer from legacy `subtype`. If `subtype` exists,
  // remove it (Foundry `-=` deletion) so the two fields can't diverge again.
  const currentCat = system.weapon_category;
  if (!VALID_CATEGORIES.has(currentCat)) {
    updates["system.weapon_category"] = inferCategoryFromSubtype(system.subtype);
  }
  if (Object.prototype.hasOwnProperty.call(system, "subtype")) {
    updates["system.-=subtype"] = null;
  }

  return Object.keys(updates).length > 0 ? updates : null;
}

/**
 * Migrate all weapon items owned by a single actor. Leaves non-weapon items
 * (armor, gear, ammo, etc.) untouched.
 *
 * @param {Actor} actor
 * @returns {Promise<{ migrated: number, skipped: number }>}
 */
export async function migrateActorWeaponFields(actor) {
  const items = actor?.items;
  if (!items || typeof items[Symbol.iterator] !== "function") {
    return { migrated: 0, skipped: 0 };
  }

  let migrated = 0;
  let skipped = 0;

  for (const item of items) {
    if (item?.type !== WEAPON_TYPE) { skipped++; continue; }
    const updates = computeWeaponUpdates(item.system);
    if (!updates) { skipped++; continue; }
    try {
      await item.update(updates);
      migrated++;
    } catch (err) {
      console.error(`[WoD WeaponFields] Update failed for "${item.name}":`, err);
      skipped++;
    }
  }

  return { migrated, skipped };
}

/**
 * Per-player login migration — processes owned actors only.
 *
 * @param {Actor[]} ownedActors
 * @returns {Promise<{ migrated: number, actors: number }>}
 */
export async function runPlayerWeaponMigration(ownedActors) {
  let totalMigrated = 0;
  let actorsTouched = 0;
  for (const actor of ownedActors ?? []) {
    const result = await migrateActorWeaponFields(actor);
    if (result.migrated > 0) {
      totalMigrated += result.migrated;
      actorsTouched++;
    }
  }
  return { migrated: totalMigrated, actors: actorsTouched };
}

/**
 * GM login validation — processes every world actor. Emits a single notification.
 *
 * @param {Actor[]} actors
 */
export async function runGmWeaponValidationPass(actors) {
  const total = actors?.length ?? 0;
  if (total === 0) return;

  let migratedWeapons = 0;
  let actorsTouched = 0;
  for (const actor of actors) {
    const result = await migrateActorWeaponFields(actor);
    if (result.migrated > 0) {
      migratedWeapons += result.migrated;
      actorsTouched++;
    }
  }

  if (migratedWeapons > 0 && typeof ui !== "undefined") {
    ui.notifications?.info?.(
      `Weapon fields migrated: ${migratedWeapons} weapon${migratedWeapons === 1 ? "" : "s"} across ${actorsTouched} actor${actorsTouched === 1 ? "" : "s"}.`
    );
  }
}

// Exported for testing.
export const _internal = { computeWeaponUpdates };
