/**
 * Where a mage's magick traits live in the actor data (PROP-009, 2026-12-16).
 *
 * The sheets store Arete as advantages.enlightenment.current, Spheres as { rating } objects,
 * Paradox as advantages.paradox.current and Quintessence as advantages.primalEnergy.current —
 * often as strings. The combat code used to read system.arete / numeric spheres /
 * system.paradox, which real characters don't have, so every mage counted as Arete 0.
 * The older flat fields are still read as a fallback (tests, imported data).
 */
const num = (v) => Number(v) || 0;

/** Arete / Enlightenment. */
export function areteOf(system = {}) {
  const enl = system?.advantages?.enlightenment?.current;
  if (enl !== undefined && enl !== null && enl !== "") return num(enl);
  return num(system?.arete) || num(system?.primalUtility);
}

/** Sphere ratings as numbers: { forces: 2, prime: 1, ... } */
export function sphereRatings(system = {}) {
  const out = {};
  for (const [key, v] of Object.entries(system?.spheres ?? {})) {
    out[key] = v !== null && typeof v === "object" ? num(v.rating) : num(v);
  }
  return out;
}

/** A Sphere's display name ("Forces"; the Technocrat name for a Technocrat when asked). */
export function sphereName(system = {}, key, { technocrat = false } = {}) {
  const s = system?.spheres?.[key];
  if (s && typeof s === "object") return (technocrat && s.technocratName) || s.name || key;
  return key.charAt(0).toUpperCase() + key.slice(1);
}

const hasPath = (system, a, b) => system?.advantages?.[a] && typeof system.advantages[a] === "object" && b in system.advantages[a];

/** Paradox pool and the update path to write it. */
export function paradoxOf(system = {}) {
  return hasPath(system, "paradox", "current") ? num(system.advantages.paradox.current) : num(system?.paradox);
}
export function paradoxPath(system = {}) {
  return hasPath(system, "paradox", "current") ? "system.advantages.paradox.current" : "system.paradox";
}

/** Quintessence (Primal Energy) and the update path to write it. */
export function quintessenceOf(system = {}) {
  return hasPath(system, "primalEnergy", "current") ? num(system.advantages.primalEnergy.current) : num(system?.quintessence);
}
export function quintessencePath(system = {}) {
  return hasPath(system, "primalEnergy", "current") ? "system.advantages.primalEnergy.current" : "system.quintessence";
}

/** Temporary Willpower and its update path. */
export function willpowerOf(system = {}) {
  return num(system?.miscellaneous?.willpower?.temporary);
}
export const WILLPOWER_PATH = "system.miscellaneous.willpower.temporary";

/** Avatar / Genius background rating — M20: Quintessence spendable per turn. */
export function avatarRating(system = {}) {
  const list = system?.miscellaneous?.backgrounds ?? system?.backgrounds ?? [];
  if (!Array.isArray(list)) return 0;
  const bg = list.find((b) => ["Avatar", "Avatar/ Genius", "Avatar/Genius", "Genius"].includes(String(b?.name ?? "").trim()));
  return bg ? num(bg.value ?? bg.rating) : 0;
}
