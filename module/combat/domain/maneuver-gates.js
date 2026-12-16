/**
 * Maneuver gate-builders — composable predicates for use on registry entries.
 *
 * STORY-11.7 (2026-04-24): wires specialty-content gates defined in
 * `docs/bmad/rules/combat-rules.md` R32/R33/R34. Each builder returns a
 * `(snap, ctx) => boolean` predicate; registry entries `compose` them with
 * existing dot gates via `composeGates` (AND) or `anyOfGates` (OR).
 *
 * All specialty matches are case-insensitive + whitespace-trimmed via the
 * 2026-04-24 helpers in `module/actor/data/specialty-rules.js`.
 *
 * Architectural contract (ADR-010 / ADR-019):
 * - Reads only from the snapshot — never from a live actor.
 * - Never checks actor.type — specialty content is a trait-modifier, not a capability.
 */
import { hasSpecialty, hasExactSpecialty } from "../../actor/data/specialty-rules.js";

// ── Snapshot read helpers ───────────────────────────────────────────────────

const readDot = (snap, key) => Number(snap?.system?.abilities?.[key]) || 0;

const readMA = (snap) =>
  Number(snap?.system?.abilities?.["martial arts"] ?? snap?.system?.abilities?.martialarts) || 0;

const readSpecs = (snap, trait) =>
  snap?.system?.specialties?.[String(trait).toLowerCase()] ?? [];

// ── Combinators ─────────────────────────────────────────────────────────────

/**
 * AND across predicates. Empty compose returns true (vacuous).
 * @param {...Function} gates
 * @returns {(snap, ctx) => boolean}
 */
export function composeGates(...gates) {
  return (snap, ctx) => {
    for (const g of gates) {
      if (!g(snap, ctx)) return false;
    }
    return true;
  };
}

/**
 * OR across predicates. Empty anyOf returns false (no path qualifies).
 * @param {...Function} gates
 * @returns {(snap, ctx) => boolean}
 */
export function anyOfGates(...gates) {
  return (snap, ctx) => {
    for (const g of gates) {
      if (g(snap, ctx)) return true;
    }
    return false;
  };
}

// ── R32 Martial Arts style gates ────────────────────────────────────────────

/**
 * Specialty-content style gate. Checks ONLY that the character has the
 * named style specialty on Martial Arts. Composition with an existing dot
 * gate is the registry's responsibility — these builders do not impose a
 * dot requirement (that would silently raise the bar on per-maneuver gates
 * that were calibrated at MA 1+).
 *
 * @param {"Hard Style" | "Soft Style" | string} style
 * @returns {(snap) => boolean}
 */
export function maStyleGate(style) {
  return (snap) => hasExactSpecialty(readSpecs(snap, "martial arts"), style);
}

/**
 * Either-style gate — character has Hard Style OR Soft Style specialty.
 * Useful for maneuvers canonical to both schools (R32 Either Style rows).
 * @returns {(snap) => boolean}
 */
export function maEitherStyleGate() {
  return (snap) => {
    const specs = readSpecs(snap, "martial arts");
    return hasExactSpecialty(specs, "Hard Style") || hasExactSpecialty(specs, "Soft Style");
  };
}

/**
 * Weapon Forms gate — MA 2+ AND specialty contains "Weapon" (substring match
 * catches "Weapon Forms", "Sword Weapon Forms", specific weapon names, etc.).
 * Used by R34 alternative-path gating where the rules doc explicitly requires
 * MA 2+ for the weapon-specialty path.
 * @returns {(snap) => boolean}
 */
export function maWeaponFormsGate() {
  return (snap) =>
    readMA(snap) >= 2 && hasSpecialty(readSpecs(snap, "martial arts"), "Weapon");
}

// ── R33 Drunken Style / Broken Rhythm School (R33 extension) ────────────────

/**
 * Drunken Style / Broken Rhythm School gate per combat-rules.md R33:
 *   (MA 3+ OR Do 3+)
 *   AND (hasExactSpecialty("Drunken Style") OR hasExactSpecialty("Broken Rhythm School"))
 *        on whichever trait (MA or Do) meets the dot gate
 *   AND game.settings("wodsystem", "drunkenStyleEnabled") === true
 * @returns {(snap) => boolean}
 */
export function drunkenStyleGate() {
  return (snap) => {
    let enabled = false;
    try {
      enabled = globalThis.game?.settings?.get?.("wodsystem", "drunkenStyleEnabled") === true;
    } catch (_) { /* setting unavailable — fail closed */ }
    if (!enabled) return false;

    const maDots = readMA(snap);
    const doDots = readDot(snap, "do");
    if (maDots < 3 && doDots < 3) return false;

    const maSpecs = readSpecs(snap, "martial arts");
    const doSpecs = readSpecs(snap, "do");
    return (
      hasExactSpecialty(maSpecs, "Drunken Style") ||
      hasExactSpecialty(maSpecs, "Broken Rhythm School") ||
      hasExactSpecialty(doSpecs, "Drunken Style") ||
      hasExactSpecialty(doSpecs, "Broken Rhythm School")
    );
  };
}

// ── R34 Alternative-path sub-gates ──────────────────────────────────────────

/**
 * Melee 3+ dot gate (R34 path 1).
 * @returns {(snap) => boolean}
 */
export function melee3Gate() {
  return (snap) => readDot(snap, "melee") >= 3;
}

/**
 * Secondary-ability-based R34 path 3: Fencing 2+ OR Kenjutsu 2+.
 * Secondary abilities are merged into `snap.system.abilities` by CombatSnapshot.
 * @returns {(snap) => boolean}
 */
export function fencingOrKenjutsuGate() {
  return (snap) => readDot(snap, "fencing") >= 2 || readDot(snap, "kenjutsu") >= 2;
}

/**
 * The "(Ability)" of the advanced weapon techniques (BoS p.106 L10702–10719): Melee, Martial Arts
 * (only with a weapon specialty) or Fencing / Kenjutsu — whichever the fighter is best at.
 * (Fencing and Kenjutsu are for blades only; the book leaves other weapons to the Storyteller.)
 * @returns {number} dots
 */
export function weaponAbilityDots(snap) {
  const ma = hasSpecialty(readSpecs(snap, "martial arts"), "Weapon") ? readMA(snap) : 0;
  return Math.max(readDot(snap, "melee"), ma, readDot(snap, "fencing"), readDot(snap, "kenjutsu"));
}

// ── Generic factory ─────────────────────────────────────────────────────────

/**
 * Generic specialty-content gate factory. Usable when the style/specialty-gate
 * pattern recurs for non-MA traits (e.g., future weapon-specific gates).
 *
 * @param {Object} opts
 * @param {string} opts.trait — snapshot abilities key (lowercased)
 * @param {number} [opts.minDots=1] — minimum dot requirement
 * @param {string} opts.match — specialty string to match
 * @param {"exact"|"substring"} [opts.matcher="substring"] — match mode
 * @returns {(snap) => boolean}
 */
export function specialtyContentGate({ trait, minDots = 1, match, matcher = "substring" }) {
  const fn = matcher === "exact" ? hasExactSpecialty : hasSpecialty;
  const key = String(trait).toLowerCase();
  return (snap) => {
    if (readDot(snap, key) < minDots) return false;
    return fn(readSpecs(snap, trait), match);
  };
}
