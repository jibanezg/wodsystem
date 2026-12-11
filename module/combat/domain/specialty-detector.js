/**
 * SpecialtyDetector — Detects whether a combat roll qualifies for specialty bonus.
 * STORY 10-2: M20 rule — trait at 4+ dots with a defined specialty → 10s count as 2 successes.
 *
 * Uses CombatSnapshot data (ADR-010: immutable, no live actor reads).
 * Domain classes read snapshot.system.specialties (string[] per trait) and
 * snapshot.system.attributes/abilities (flat numbers per trait).
 *
 * 2026-04-24 amendment (sprint-change-proposal-2026-04-24): specialties input
 * is a string[] per trait, not a single string. The detector iterates the
 * array and returns the first entry as specialtyText for narrator/chat display.
 * The GM sees all entries on the actor sheet and adjudicates relevance via
 * pre-roll intercept (ADR-017). Public return contract {specialty, source,
 * specialtyText} is unchanged.
 */

/**
 * Detect if any trait in the pool qualifies for specialty bonus.
 *
 * @param {Readonly<Object>} snapshot — CombatSnapshot of the acting combatant
 * @param {string[]} poolAbilities — trait names used in the pool (lowercase, e.g., ["dexterity", "melee"])
 * @returns {{ specialty: boolean, source?: string, specialtyText?: string }}
 */
export function detectSpecialtyFromPool(snapshot, poolAbilities) {
  if (!poolAbilities || poolAbilities.length === 0 || !snapshot) return { specialty: false };

  const specialties = snapshot.system?.specialties ?? {};
  const attrs = snapshot.system?.attributes ?? {};
  const abilities = snapshot.system?.abilities ?? {};

  for (const traitName of poolAbilities) {
    const specList = _asSpecialtyList(specialties[traitName]);
    if (specList.length === 0) continue;

    // Check if trait value is 4+ (specialty threshold per M20)
    const value = attrs[traitName] ?? abilities[traitName] ?? 0;
    const numValue = typeof value === "number"
      ? value
      : (typeof value === "object" && "value" in value ? Number(value.value) : Number(value)) || 0;

    if (numValue >= 4) {
      return { specialty: true, source: traitName, specialtyText: specList[0] };
    }
  }

  return { specialty: false };
}

/**
 * Coerce a specialty map entry into a string[]. Accepts either an array
 * (canonical) or a legacy single string for backwards compatibility during
 * the migration window.
 */
function _asSpecialtyList(entry) {
  if (Array.isArray(entry)) return entry.filter(s => typeof s === "string" && s !== "");
  if (typeof entry === "string" && entry !== "") return [entry];
  return [];
}
