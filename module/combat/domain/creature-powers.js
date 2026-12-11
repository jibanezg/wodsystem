/**
 * Automated creature powers — pure rules, no Foundry calls.
 *
 *  - Deadly Demise (M20 Special Advantage): when the creature dies, everyone in the blast
 *    radius takes the damage (one roll; each target soaks). Optional cascade: members of its
 *    own kind caught in the blast die and detonate in turn.
 *  - Musk (M20 Special Advantage): +2 difficulty on all rolls (Arete included) for anyone
 *    sharing the space — within range, nothing solid in between. Never stacks.
 *  - Mutagenic burst (an entry flagged `mutagen`): on death, bare skin within the radius is
 *    exposed; Stamina vs 6 (+1 per earlier exposure this scene); failure = Impediment flaw.
 *
 * ADR-019: driven by the creature's own Special Advantage entries, never by actor type.
 * Configuration lives on the entry: points / aggravated / radiusMeters / chain / rangeMeters / mutagen.
 */
import { kindKey, remainingHealthLevels } from "./assimilate.js";

export { remainingHealthLevels };

const normalise = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const asArray = (v) => (Array.isArray(v) ? v : v && typeof v === "object" ? Object.values(v) : []);
const entries = (system) => asArray(system?.advantages?.sAdvantages);
const findEntry = (system, key) => entries(system).find(e => normalise(e?.refId) === key || normalise(e?.name) === key) ?? null;

/** M20 Deadly Demise value table: 2 pts → 4 dice L, 4 → 6 L, 6 → 8 L (or 6 aggravated). */
export const DEADLY_DEMISE_TABLE = { 2: { dice: 4, damageType: "L" }, 4: { dice: 6, damageType: "L" }, 6: { dice: 8, damageType: "L" } };
export const DEADLY_DEMISE_DEFAULT_RADIUS = 9; // M20: "roughly 30 feet (nine meters)"
export const MUSK_DEFAULT_RANGE = 6;
export const MUSK_DIFFICULTY = 2;
export const MUTAGEN_DEFAULT_RADIUS = 3;
export const MUTAGEN_BASE_DIFFICULTY = 6;
export const IMPEDIMENT = { name: "Impediment", value: 4 };

const positive = (v, fallback) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : fallback);

/** @returns {{ dice: number, damageType: "L"|"A", radiusMeters: number, chain: boolean } | null} */
export function deadlyDemiseConfig(system) {
  const e = findEntry(system, "deadlydemise");
  if (!e) return null;
  const points = [2, 4, 6].includes(Number(e.points)) ? Number(e.points) : 2;
  let { dice, damageType } = DEADLY_DEMISE_TABLE[points];
  if (points === 6 && e.aggravated) { dice = 6; damageType = "A"; }
  return { dice, damageType, radiusMeters: positive(e.radiusMeters, DEADLY_DEMISE_DEFAULT_RADIUS), chain: !!e.chain };
}

/** @returns {{ rangeMeters: number, difficulty: number } | null} */
export function muskConfig(system) {
  const e = findEntry(system, "musk");
  if (!e) return null;
  return { rangeMeters: positive(e.rangeMeters, MUSK_DEFAULT_RANGE), difficulty: MUSK_DIFFICULTY };
}

/** @returns {{ radiusMeters: number, name: string } | null} */
export function mutagenConfig(system) {
  const e = entries(system).find(x => x?.mutagen);
  if (!e) return null;
  return { radiusMeters: positive(e.mutagen?.radiusMeters ?? e.radiusMeters, MUTAGEN_DEFAULT_RADIUS), name: e.name };
}

/**
 * Compare cached "levels left" with the board now.
 * @param {Map<string, number>} previous - tokenId → remaining levels last seen
 * @param {Array<{id: string, system: Object}>} creatures
 * @returns {{ died: Object[], next: Map<string, number> }} creatures that went from alive to 0
 */
export function detectDeaths(previous, creatures) {
  const next = new Map();
  const died = [];
  for (const c of creatures) {
    const now = remainingHealthLevels(c.system);
    next.set(c.id, now);
    const before = previous.get(c.id);
    if (before !== undefined && before > 0 && now === 0) died.push(c);
  }
  return { died, next };
}

/** Creatures within `radius` of `source` with an open span, nearest first (source excluded). */
export function inRadius(source, creatures, radius, { distanceMeters, isBlocked }) {
  const out = [];
  for (const c of creatures) {
    if (!c || c.id === source.id) continue;
    const distance = distanceMeters(source, c);
    if (!Number.isFinite(distance) || distance > radius + 1e-6) continue;
    if (isBlocked(source, c)) continue;
    out.push({ creature: c, distance });
  }
  return out.sort((a, b) => a.distance - b.distance);
}

/**
 * Who a Deadly Demise blast hits, and how.
 * @returns {{ detonate: Object[], damage: Object[] }} detonate = own kind with Deadly Demise (cascade),
 *          damage = everyone else alive in the blast
 */
export function deadlyDemiseTargets(source, creatures, geometry) {
  const cfg = deadlyDemiseConfig(source.system);
  if (!cfg) return { detonate: [], damage: [] };
  const kind = kindKey(source);
  const detonate = [];
  const damage = [];
  for (const { creature } of inRadius(source, creatures, cfg.radiusMeters, geometry)) {
    if (remainingHealthLevels(creature.system) === 0) continue; // the dead take nothing
    if (cfg.chain && kindKey(creature) === kind && deadlyDemiseConfig(creature.system)) detonate.push(creature);
    else damage.push(creature);
  }
  return { detonate, damage };
}

/**
 * Which creatures are inside a living Musk-bearer's reek. Bearers themselves are not affected.
 * @returns {Set<string>} affected creature ids
 */
export function muskAffected(creatures, geometry) {
  const bearers = creatures.filter(c => muskConfig(c.system) && remainingHealthLevels(c.system) > 0);
  const affected = new Set();
  for (const bearer of bearers) {
    const cfg = muskConfig(bearer.system);
    for (const { creature } of inRadius(bearer, creatures, cfg.rangeMeters, geometry)) {
      if (muskConfig(creature.system)) continue;
      affected.add(creature.id);
    }
  }
  return affected;
}

/** Difficulty for the next Mutagen exposure: 6, +1 per earlier exposure in the same scene. */
export function mutagenDifficulty(previousExposures) {
  return Math.min(10, MUTAGEN_BASE_DIFFICULTY + Math.max(0, Number(previousExposures) || 0));
}

/** Impediments do not stack — a character already carrying one takes nothing further. */
export function hasImpediment(system) {
  return asArray(system?.miscellaneous?.flaws).some(f => normalise(f?.name) === normalise(IMPEDIMENT.name));
}

/** Soak outcome for a blast hit: raw damage minus soak, never negative. */
export function netAfterSoak(damage, soakSuccesses) {
  return Math.max(0, (Number(damage) || 0) - (Number(soakSuccesses) || 0));
}
