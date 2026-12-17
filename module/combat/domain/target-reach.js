/**
 * What reaching a target costs in Spheres (Project Lead 2026-12-16: the book's range).
 *
 * M20 p.543 (Magic.md L2289–2311): "a typical Effect affects one target within the caster's clear sensory
 * range" — no extra Sphere. "If your target is out of sight, behind barriers, or otherwise beyond the normal
 * reach of your senses, then you must use the Correspondence Sphere in order to reach him." (A target on the
 * fringes is +1 difficulty — fringeModifier below; the GM says when.)
 * M20 Spheres, Correspondence (spheres.md L29–36): combined with other Spheres "the Effect is limited … to the
 * mage's Rank in the Correspondence Sphere" — so Correspondence at least the highest other Sphere.
 * HDYDT p.54 (L4054–4091) Sharing Perceptions — a perception shared by touch needs nothing; with someone a yard
 * or two away, Mind 2; farther, Correspondence 2 as well.
 */

/** Several Sphere lists as one: the highest rank of each Sphere. */
export function mergeSpheres(...lists) {
  const out = {};
  for (const l of lists) for (const [k, v] of Object.entries(l ?? {})) {
    const n = Math.trunc(Number(v) || 0);
    if (n > 0) out[k] = Math.max(out[k] ?? 0, n);
  }
  return out;
}

export const meetsSpheres = (need, ratings) => Object.entries(need ?? {}).every(([k, v]) => (Number(ratings?.[k]) || 0) >= v);

/** The highest Sphere of an Effect apart from Correspondence (what Correspondence must match). */
export function highestOther(spheres) {
  return Math.max(0, ...Object.entries(spheres ?? {}).filter(([k]) => k !== "correspondence").map(([, v]) => Number(v) || 0));
}

/**
 * The Spheres one target adds.
 * @param {{ self?: boolean, sensory?: boolean, adjacent?: boolean, yards?: number, inSight?: boolean, highest?: number }} t
 * @returns {object} e.g. { mind: 2, correspondence: 3 }
 */
export function reachNeeds({ self = false, sensory = false, adjacent = true, yards = 0, inSight = true, highest = 0 } = {}) {
  if (self) return {};
  const need = {};
  if (sensory && !adjacent) {
    need.mind = 2;
    if ((Number(yards) || 0) > 2) need.correspondence = 2;
  }
  if (!inSight) need.correspondence = Math.max(need.correspondence ?? 0, Math.max(1, Number(highest) || 0, need.mind ?? 0));
  return need;
}

/**
 * Who the caster can reach with this Effect: each target's Spheres, and whether she has them.
 * @param {Array<{ id, self?, adjacent?, yards?, inSight? }>} targets
 * @param {{ spheres: object, sensory?: boolean, ratings: object }} cast
 * @returns {Array<{ id, need: object, ok: boolean }>}
 */
export function reachable(targets, { spheres, sensory = false, ratings }) {
  const highest = highestOther(spheres);
  return (targets ?? []).map((t) => {
    const need = reachNeeds({ ...t, sensory, highest });
    return { id: t.id, need, ok: meetsSpheres(mergeSpheres(spheres, need), ratings) };
  });
}

/**
 * M20 p.543: "A target on the fringes of the mage's sensory range (under cover, far away, obscured by fog or
 * forest) increases the difficulty of the caster's Arete roll by +1. A mage with Correspondence 3 or better …
 * [may] ignore that penalty." The book gives no distance or amount of cover, so the GM says when a target is
 * on the fringes (Round Review); this only applies the number.
 */
export const FRINGE_IGNORED_AT = 3;
export const fringeIgnored = (ratings) => (Number(ratings?.correspondence) || 0) >= FRINGE_IGNORED_AT;

/** The +1 for a target on the fringes, or null (not on the fringes, or Correspondence 3+). */
export function fringeModifier(fringe, ratings) {
  if (!fringe || fringeIgnored(ratings)) return null;
  return { label: "target on the fringes of the senses (M20 p.543)", value: 1 };
}

/** The cast with the fringe +1 among its difficulty modifiers (as castDifficultyArgs reads them). */
export function withFringe(cast, fringe, ratings) {
  const mod = fringeModifier(fringe, ratings);
  return mod ? { ...cast, extraModifiers: [...(cast?.extraModifiers ?? []), mod] } : cast;
}
