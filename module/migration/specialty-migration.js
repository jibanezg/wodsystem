/**
 * SpecialtyMigration — single-pass migration to canonical trait shape.
 *
 * Canonical shape (post-migration):
 *   Attribute:        { value: number, specialties: string[] }
 *   Ability:          { value: number, specialties: string[] }
 *   Secondary:        { name: string, value: number, specialties: string[], ...(isSpecialtyRequired?) }
 *
 * Accepted input shapes (migrated in one pass):
 *   Flat number                                         → { value, specialties: [] }
 *   Flat + parallel map entry (attributeSpecialties)    → { value, specialties: [parallel] }
 *   Nested old     { value, specialty: "" }             → { value, specialties: [] }
 *   Nested old     { value, specialty: "X" }            → { value, specialties: ["X"] }
 *   Nested new     { value, specialties: [...] }        → no-op (idempotent)
 *   Secondary old  { name, value }                      → { name, value, specialties: [] }
 *   Secondary old  { name, value, specialty: "X" }      → { name, value, specialties: ["X"] }
 *   Secondary new  { name, value, specialties: [...] }  → no-op
 *
 * The `attributeSpecialties` and `abilitySpecialties` parallel maps are
 * removed from the actor after migration — they are legacy scaffolding
 * from the previous 4-phase Strangler Fig design (sprint-change-proposal-2026-04-24).
 */

const ATTRIBUTE_CATEGORIES = ["physical", "social", "mental"];
const ABILITY_CATEGORIES = ["talents", "skills", "knowledges"];

// ── Accessors ──────────────────────────────────────────────────────────────

/**
 * Get the list of specialty strings for a trait. Reads every accepted input
 * shape, so it is safe to call before migration runs. Always returns an array
 * (may be empty).
 *
 * @param {Actor} actor
 * @param {string} traitName — e.g. "Strength", "Brawl", "Fencing"
 * @returns {string[]}
 */
/**
 * Specialties of one secondary-ability entry (canonical array or legacy single string).
 * Read entries directly rather than by name: names can collide with primary traits.
 * @param {Object} entry
 * @returns {string[]}
 */
export function getSecondaryEntrySpecialties(entry) {
  if (Array.isArray(entry?.specialties)) return [...entry.specialties];
  if (typeof entry?.specialty === "string" && entry.specialty !== "") return [entry.specialty];
  return [];
}

export function getTraitSpecialties(actor, traitName) {
  if (!actor || !traitName) return [];

  // Primary traits: attributes + abilities
  for (const cat of ATTRIBUTE_CATEGORIES) {
    const val = actor.system?.attributes?.[cat]?.[traitName];
    const arr = _extractSpecialtiesFromValue(val);
    if (arr !== null) return _merge(arr, actor.system?.attributeSpecialties?.[traitName]);
  }
  for (const cat of ABILITY_CATEGORIES) {
    const val = actor.system?.abilities?.[cat]?.[traitName];
    const arr = _extractSpecialtiesFromValue(val);
    if (arr !== null) return _merge(arr, actor.system?.abilitySpecialties?.[traitName]);
  }

  // Secondary abilities
  const secondary = actor.system?.secondaryAbilities ?? {};
  for (const cat of ABILITY_CATEGORIES) {
    const entries = secondary[cat];
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (entry?.name !== traitName) continue;
      return getSecondaryEntrySpecialties(entry);
    }
  }

  // Trait not found on actor — fall back to parallel map only (edge case)
  const fromAttrMap = actor.system?.attributeSpecialties?.[traitName];
  const fromAbilMap = actor.system?.abilitySpecialties?.[traitName];
  return _fromParallelEntry(fromAttrMap ?? fromAbilMap);
}

/**
 * Get the numeric value for a trait, handling flat-number and nested formats.
 *
 * @param {Actor} actor
 * @param {string} category — attribute or ability category
 * @param {string} traitName
 * @returns {number}
 */
export function getTraitValue(actor, category, traitName) {
  if (ATTRIBUTE_CATEGORIES.includes(category)) {
    const val = actor.system?.attributes?.[category]?.[traitName];
    return _extractValue(val);
  }
  if (ABILITY_CATEGORIES.includes(category)) {
    const val = actor.system?.abilities?.[category]?.[traitName];
    return _extractValue(val);
  }
  return 0;
}

// ── Migration ──────────────────────────────────────────────────────────────

/**
 * Migrate a single actor to canonical shape. Idempotent.
 *
 * @param {Actor} actor
 * @returns {Promise<{ migrated: boolean, changes: number }>}
 */
export async function migrateActorSpecialties(actor) {
  const attrParallel = actor.system?.attributeSpecialties ?? {};
  const abilParallel = actor.system?.abilitySpecialties ?? {};
  const updateData = {};
  let changes = 0;

  // Attributes
  for (const cat of ATTRIBUTE_CATEGORIES) {
    const attrs = actor.system?.attributes?.[cat];
    if (!attrs || typeof attrs !== "object") continue;
    for (const [name, val] of Object.entries(attrs)) {
      const normalized = _normalizeTrait(val, attrParallel[name]);
      if (!_isCanonicalEqual(val, normalized)) {
        updateData[`system.attributes.${cat}.${name}`] = normalized;
        changes++;
      }
    }
  }

  // Abilities
  for (const cat of ABILITY_CATEGORIES) {
    const abils = actor.system?.abilities?.[cat];
    if (!abils || typeof abils !== "object") continue;
    for (const [name, val] of Object.entries(abils)) {
      const normalized = _normalizeTrait(val, abilParallel[name]);
      if (!_isCanonicalEqual(val, normalized)) {
        updateData[`system.abilities.${cat}.${name}`] = normalized;
        changes++;
      }
    }
  }

  // Secondary abilities — rewrite whole array if any entry changes
  const secondary = actor.system?.secondaryAbilities ?? {};
  for (const cat of ABILITY_CATEGORIES) {
    const entries = secondary[cat];
    if (!Array.isArray(entries)) continue;
    let catChanged = false;
    const updated = entries.map(entry => {
      const normalized = _normalizeSecondary(entry);
      if (!_isSecondaryEqual(entry, normalized)) catChanged = true;
      return normalized;
    });
    if (catChanged) {
      updateData[`system.secondaryAbilities.${cat}`] = updated;
      changes++;
    }
  }

  // Remove parallel maps if populated (they're scaffolding, not canonical)
  if (Object.keys(attrParallel).length > 0) {
    updateData["system.-=attributeSpecialties"] = null;
    changes++;
  }
  if (Object.keys(abilParallel).length > 0) {
    updateData["system.-=abilitySpecialties"] = null;
    changes++;
  }

  if (changes === 0) return { migrated: false, changes: 0 };

  await actor.update(updateData);
  return { migrated: true, changes };
}

/**
 * Run per-player migration on login. Skips actors already flagged as migrated
 * AND passing validation.
 *
 * @param {Actor[]} ownedActors
 */
export async function runPlayerMigration(ownedActors) {
  for (const actor of ownedActors ?? []) {
    if (actor.getFlag?.("wodsystem", "_specialtyMigrated")) {
      const v = deepValidateSpecialtyMigration(actor);
      if (v.passed) continue;
    }
    const result = await migrateActorSpecialties(actor);
    if (result.migrated || result.changes === 0) {
      const v = deepValidateSpecialtyMigration(actor);
      if (v.passed) await actor.setFlag?.("wodsystem", "_specialtyMigrated", true);
    }
  }
}

/**
 * Run GM-side validation across all world actors. Migrates any unmigrated
 * actors, revalidates, and emits a notification summary.
 *
 * @param {Actor[]} actors
 */
export async function runGmValidationPass(actors) {
  const total = actors?.length ?? 0;
  if (total === 0) return;

  const failing = [];
  let passCount = 0;

  for (const actor of actors) {
    let v = deepValidateSpecialtyMigration(actor);
    if (!v.passed) {
      await migrateActorSpecialties(actor);
      v = deepValidateSpecialtyMigration(actor);
    }
    if (v.passed) {
      if (!actor.getFlag?.("wodsystem", "_specialtyMigrated")) {
        await actor.setFlag?.("wodsystem", "_specialtyMigrated", true);
      }
      passCount++;
    } else {
      failing.push(actor.name);
      console.warn(`[WoD Specialty] Validation failed for "${actor.name}":`, v.errors);
    }
  }

  if (passCount === total) {
    ui?.notifications?.info?.(`Specialty migration complete — all ${total} actors verified.`);
  } else {
    ui?.notifications?.warn?.(
      `Specialty migration: ${passCount}/${total} actors complete. Remaining: ${failing.join(", ")}`
    );
  }
}

// ── Validation ─────────────────────────────────────────────────────────────

/**
 * Check that an actor is in the canonical post-migration shape.
 *
 * @param {Actor} actor
 * @returns {{ passed: boolean, errors: string[] }}
 */
export function deepValidateSpecialtyMigration(actor) {
  const errors = [];

  for (const cat of ATTRIBUTE_CATEGORIES) {
    const attrs = actor.system?.attributes?.[cat];
    if (!attrs || typeof attrs !== "object") continue;
    for (const [name, val] of Object.entries(attrs)) {
      if (val == null) continue;
      if (!_isCanonicalTraitObject(val)) {
        errors.push(`Attribute ${cat}.${name} is not in canonical { value, specialties: [] } shape`);
      }
    }
  }

  for (const cat of ABILITY_CATEGORIES) {
    const abils = actor.system?.abilities?.[cat];
    if (!abils || typeof abils !== "object") continue;
    for (const [name, val] of Object.entries(abils)) {
      if (val == null) continue;
      if (!_isCanonicalTraitObject(val)) {
        errors.push(`Ability ${cat}.${name} is not in canonical { value, specialties: [] } shape`);
      }
    }
  }

  const secondary = actor.system?.secondaryAbilities ?? {};
  for (const cat of ABILITY_CATEGORIES) {
    const entries = secondary[cat];
    if (!Array.isArray(entries)) continue;
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (!entry) continue;
      if (!Array.isArray(entry.specialties)) {
        errors.push(`Secondary ${cat}[${i}] "${entry.name}" missing specialties[] array`);
      }
    }
  }

  // Parallel maps must be gone after migration
  if (actor.system?.attributeSpecialties && Object.keys(actor.system.attributeSpecialties).length > 0) {
    errors.push("Legacy attributeSpecialties parallel map still present");
  }
  if (actor.system?.abilitySpecialties && Object.keys(actor.system.abilitySpecialties).length > 0) {
    errors.push("Legacy abilitySpecialties parallel map still present");
  }

  return { passed: errors.length === 0, errors };
}

/**
 * Sum attribute + ability numeric values (integrity check for no-data-loss).
 *
 * @param {Actor} actor
 * @returns {{ attributeSum: number, abilitySum: number }}
 */
export function computeTraitSums(actor) {
  let attributeSum = 0;
  let abilitySum = 0;

  for (const cat of ATTRIBUTE_CATEGORIES) {
    const attrs = actor.system?.attributes?.[cat];
    if (!attrs || typeof attrs !== "object") continue;
    for (const val of Object.values(attrs)) {
      attributeSum += _extractValue(val);
    }
  }
  for (const cat of ABILITY_CATEGORIES) {
    const abils = actor.system?.abilities?.[cat];
    if (!abils || typeof abils !== "object") continue;
    for (const val of Object.values(abils)) {
      abilitySum += _extractValue(val);
    }
  }

  return { attributeSum, abilitySum };
}

// ── Internal helpers ───────────────────────────────────────────────────────

function _extractValue(val) {
  if (val == null) return 0;
  if (typeof val === "object" && "value" in val) return Number(val.value) || 0;
  return Number(val) || 0;
}

/**
 * Given a raw trait value, return its specialties[] array (reading any format),
 * or null if the value is not a recognised trait shape.
 */
function _extractSpecialtiesFromValue(val) {
  if (val == null) return null;
  if (typeof val !== "object") {
    return Number.isFinite(Number(val)) ? [] : null;
  }
  if (Array.isArray(val.specialties)) return [...val.specialties];
  if (typeof val.specialty === "string") return val.specialty === "" ? [] : [val.specialty];
  if ("value" in val) return [];
  return null;
}

function _fromParallelEntry(entry) {
  if (Array.isArray(entry)) return [...entry].filter(s => typeof s === "string" && s !== "");
  if (typeof entry === "string" && entry !== "") return [entry];
  return [];
}

function _merge(primary, parallelEntry) {
  const extra = _fromParallelEntry(parallelEntry);
  if (extra.length === 0) return primary;
  const out = [...primary];
  for (const s of extra) if (!out.includes(s)) out.push(s);
  return out;
}

function _normalizeTrait(rawVal, parallelEntry) {
  const value = _extractValue(rawVal);
  let specialties;

  if (rawVal != null && typeof rawVal === "object" && Array.isArray(rawVal.specialties)) {
    specialties = [...rawVal.specialties];
  } else if (rawVal != null && typeof rawVal === "object" && typeof rawVal.specialty === "string") {
    specialties = rawVal.specialty === "" ? [] : [rawVal.specialty];
  } else {
    specialties = [];
  }

  // Merge legacy parallel-map entry
  for (const s of _fromParallelEntry(parallelEntry)) {
    if (!specialties.includes(s)) specialties.push(s);
  }

  return { value, specialties };
}

function _normalizeSecondary(entry) {
  if (!entry || typeof entry !== "object") return entry;
  const out = { ...entry };

  if (Array.isArray(out.specialties)) {
    // already canonical — just drop any stale `specialty` field
    if ("specialty" in out) delete out.specialty;
    return out;
  }

  if (typeof out.specialty === "string") {
    out.specialties = out.specialty === "" ? [] : [out.specialty];
    delete out.specialty;
    return out;
  }

  out.specialties = [];
  return out;
}

function _isCanonicalTraitObject(val) {
  return val != null
    && typeof val === "object"
    && typeof val.value === "number"
    && Array.isArray(val.specialties);
}

function _isCanonicalEqual(current, canonical) {
  if (!_isCanonicalTraitObject(current)) return false;
  if (current.value !== canonical.value) return false;
  if (!Array.isArray(current.specialties)) return false;
  if (current.specialties.length !== canonical.specialties.length) return false;
  for (let i = 0; i < canonical.specialties.length; i++) {
    if (current.specialties[i] !== canonical.specialties[i]) return false;
  }
  // Current must NOT carry a legacy `specialty` field
  if ("specialty" in current) return false;
  return true;
}

function _isSecondaryEqual(current, canonical) {
  if (!current || typeof current !== "object") return false;
  if (current.name !== canonical.name) return false;
  if (current.value !== canonical.value) return false;
  if (!Array.isArray(current.specialties)) return false;
  if ("specialty" in current) return false;
  const a = current.specialties, b = canonical.specialties;
  if (a.length !== b.length) return false;
  for (let i = 0; i < b.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
