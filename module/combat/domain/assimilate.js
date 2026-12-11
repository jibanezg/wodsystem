/**
 * Assimilate — pack regeneration (Anastasia bestiary, Assimilator;
 * a Regrowth / Rapid Healing variant). Pure rules, no Foundry calls.
 *
 * As written in the book:
 *  - Fires on its own (reflexive, no roll, cannot be held back) when the creature is down to
 *    `threshold` (3) Health Levels or fewer AND another living member of its kind is within
 *    `rangeMeters` (2 m) with nothing solid in between.
 *  - The reset is total: the feeder returns to its full Health track ("whole, not bigger").
 *  - The peer is consumed, whatever its own condition — an untouched one is spent as readily as a dying one.
 *  - The dead are no use: a killed peer can't feed it, and a killed feeder stays dead.
 *
 * ADR-019: gated on the actor's own `system.advantages.assimilate.enabled` data, never on actor type.
 */

export const ASSIMILATE_DEFAULTS = Object.freeze({ enabled: false, threshold: 3, rangeMeters: 2, group: "" });

/** Normalised config, or null when the creature doesn't Assimilate. */
export function assimilateConfig(system) {
  const raw = system?.advantages?.assimilate;
  if (!raw?.enabled) return null;
  const threshold = Number.isFinite(Number(raw.threshold)) ? Math.max(1, Math.trunc(Number(raw.threshold))) : ASSIMILATE_DEFAULTS.threshold;
  const rangeMeters = Number.isFinite(Number(raw.rangeMeters)) && Number(raw.rangeMeters) > 0
    ? Number(raw.rangeMeters)
    : ASSIMILATE_DEFAULTS.rangeMeters;
  return { enabled: true, threshold, rangeMeters, group: String(raw.group ?? "").trim() };
}

function levelsOf(system) {
  const levels = system?.miscellaneous?.health?.levels;
  return Array.isArray(levels) ? levels : (levels && typeof levels === "object" ? Object.values(levels) : []);
}

/** Health Levels still unmarked. 0 = killed (the book's "nine damage kills one outright"). */
export function remainingHealthLevels(system) {
  return levelsOf(system).filter(l => !l?.marked).length;
}

export function isAlive(system) {
  return remainingHealthLevels(system) > 0;
}

/** Is this creature wounded enough to Assimilate right now (and still alive)? */
export function needsAssimilate(system) {
  const cfg = assimilateConfig(system);
  if (!cfg) return false;
  const remaining = remainingHealthLevels(system);
  return remaining >= 1 && remaining <= cfg.threshold;
}

/**
 * "Its own kind": the GM-set group name when given, else the same base actor
 * (every unlinked token of the Assimilator actor).
 * @param {{ system: Object, baseActorId: string }} creature
 */
export function kindKey(creature) {
  const group = String(creature?.system?.advantages?.assimilate?.group ?? "").trim();
  return group ? `group:${group.toLowerCase()}` : `actor:${creature?.baseActorId ?? ""}`;
}

/**
 * Pick the peer a wounded creature takes: the nearest living one of its kind in range,
 * with an open span between them. Peer health is irrelevant (it does not ration).
 *
 * @param {{ id: string, system: Object, baseActorId: string }} feeder
 * @param {Array<{ id: string, system: Object, baseActorId: string }>} candidates
 * @param {{ distanceMeters: (a, b) => number, isBlocked: (a, b) => boolean }} geometry
 * @returns {{ peer: Object, distance: number } | null}
 */
export function pickPeer(feeder, candidates, { distanceMeters, isBlocked }) {
  const cfg = assimilateConfig(feeder?.system);
  if (!cfg || !needsAssimilate(feeder.system)) return null;
  const kind = kindKey(feeder);

  const inRange = [];
  for (const c of candidates ?? []) {
    if (!c || c.id === feeder.id) continue;
    if (kindKey(c) !== kind) continue;
    if (!isAlive(c.system)) continue;
    const distance = distanceMeters(feeder, c);
    if (!Number.isFinite(distance) || distance > cfg.rangeMeters + 1e-6) continue;
    if (isBlocked(feeder, c)) continue; // a closed door / bulkhead cancels it at any distance
    inRange.push({ peer: c, distance });
  }
  inRange.sort((a, b) => a.distance - b.distance);
  return inRange[0] ?? null;
}

const TYPE_MAP = { B: "bashing", L: "lethal", A: "aggravated" };

function deriveHealth(levels) {
  const count = (t) => levels.filter(l => l.marked && l.damageType === t).length;
  const bashingDamage = count("bashing");
  const lethalDamage = count("lethal");
  const aggravatedDamage = count("aggravated");
  const highestMarked = levels.filter(l => l.marked).sort((a, b) => b.index - a.index)[0];
  return {
    currentPenalty: highestMarked?.penalty ?? 0,
    totalDamage: bashingDamage + lethalDamage + aggravatedDamage,
    bashingDamage,
    lethalDamage,
    aggravatedDamage,
    isIncapacitated: !!levels[levels.length - 1]?.marked,
  };
}

/** The feeder's reset: every level cleared. */
export function restoredHealth(system) {
  const levels = levelsOf(system).map(l => ({ ...l, marked: false, damageType: null }));
  return { levels, derived: deriveHealth(levels) };
}

/** The consumed peer: every level filled (it does not survive). */
export function consumedHealth(system) {
  const levels = levelsOf(system).map(l => ({
    ...l,
    marked: true,
    damageType: l.marked && l.damageType ? (TYPE_MAP[l.damageType] ?? l.damageType) : "lethal",
  }));
  return { levels, derived: deriveHealth(levels) };
}

/** Convert a distance in scene grid units to metres. Unknown units are treated as metres. */
export function toMeters(distance, units) {
  const u = String(units ?? "").trim().toLowerCase().replace(/\.$/, "");
  const factor = {
    m: 1, meter: 1, meters: 1, metre: 1, metres: 1, mt: 1, mts: 1,
    ft: 0.3048, foot: 0.3048, feet: 0.3048,
    yd: 0.9144, yard: 0.9144, yards: 0.9144,
    km: 1000, mi: 1609.344, mile: 1609.344, miles: 1609.344,
  }[u];
  return Number(distance) * (factor ?? 1);
}
