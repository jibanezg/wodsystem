/**
 * HazardToxinRegistry — Static data registries for hazard types and toxin types.
 * Used by STORY-056 (trigger paths) and STORY-058 (AoE items).
 *
 * Data-driven: add new entries without code changes.
 */

export const HAZARD_TYPES = Object.freeze([
  { id: "fire-contact", label: "Fire (Contact)", category: "fire", params: [] },
  { id: "fire-immersed", label: "Fire (Immersed)", category: "fire", params: [] },
  { id: "explosion", label: "Explosion", category: "explosion", params: ["blastPower", "blastArea", "damageType", "isFireBased"] },
  { id: "fall", label: "Fall / Impact", category: "fall", params: ["feet", "hardSurface"] },
  { id: "electrocution-minor", label: "Electrocution (Minor — 2L)", category: "electrocution", params: [] },
  { id: "electrocution-major", label: "Electrocution (Major — 4L)", category: "electrocution", params: [] },
  { id: "electrocution-severe", label: "Electrocution (Severe — 6L)", category: "electrocution", params: [] },
  { id: "electrocution-fatal", label: "Electrocution (Fatal — 8L)", category: "electrocution", params: [] },
  { id: "drowning", label: "Drowning / Suffocation", category: "environmental", params: [] },
  { id: "cold-heat", label: "Extreme Cold / Heat", category: "environmental", params: [] },
  { id: "starvation", label: "Starvation", category: "environmental", params: [] },
  { id: "dehydration", label: "Dehydration", category: "environmental", params: [] },
]);

export const TOXIN_TYPES = Object.freeze([
  { id: "alcohol", name: "Alcohol (heavy)", rating: 2, difficulty: 7, damageType: "B", interval: "perScene", drugConditionId: "intoxicated" },
  { id: "cannabis", name: "Cannabis", rating: 1, difficulty: 6, damageType: "B", interval: "perScene", drugConditionId: null },
  { id: "cocaine", name: "Cocaine / Stimulants", rating: 3, difficulty: 7, damageType: "B", interval: "perScene", drugConditionId: "stimulated" },
  { id: "methamphetamine", name: "Methamphetamine", rating: 2, difficulty: 7, damageType: "B", interval: "perScene", drugConditionId: "stimulated" },
  { id: "heroin", name: "Heroin / Opiates", rating: 4, difficulty: 8, damageType: "L", interval: "perHour", drugConditionId: "intoxicated" },
  { id: "cyanide", name: "Cyanide", rating: 6, difficulty: 9, damageType: "L", interval: "perTurn", drugConditionId: null },
  { id: "nerve-agent", name: "Nerve Agent (Sarin)", rating: 7, difficulty: 9, damageType: "A", interval: "perTurn", drugConditionId: null },
  { id: "tear-gas", name: "Tear Gas", rating: 1, difficulty: 6, damageType: "B", interval: "perTurn", drugConditionId: null },
  { id: "chlorine-gas", name: "Chlorine Gas", rating: 5, difficulty: 8, damageType: "L", interval: "perTurn", drugConditionId: null },
  { id: "belladonna", name: "Belladonna", rating: 3, difficulty: 7, damageType: "L", interval: "perHour", drugConditionId: null },
  { id: "bleach", name: "Bleach / Industrial Waste", rating: 5, difficulty: 8, damageType: "L", interval: "perScene", drugConditionId: null },
]);

/**
 * Lookup a hazard type by ID.
 * @param {string} id
 * @returns {Object|undefined}
 */
export function getHazardType(id) {
  return HAZARD_TYPES.find(h => h.id === id);
}

/**
 * Lookup a toxin type by ID.
 * @param {string} id
 * @returns {Object|undefined}
 */
export function getToxinType(id) {
  return TOXIN_TYPES.find(t => t.id === id);
}

/**
 * Check if a token is inside a zone-effect region.
 * @param {Object} token — { x, y, width, height }
 * @param {Object} region — { x, y, width, height, flags.wodsystem.zoneEffect }
 * @returns {boolean}
 */
export function isTokenInRegion(token, region) {
  if (!token || !region) return false;
  const tx = token.x ?? 0;
  const ty = token.y ?? 0;
  const rx = region.x ?? 0;
  const ry = region.y ?? 0;
  const rw = region.width ?? 0;
  const rh = region.height ?? 0;

  return tx >= rx && tx <= rx + rw && ty >= ry && ty <= ry + rh;
}
