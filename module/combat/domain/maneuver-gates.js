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

/**
 * A secondary sword art by name, however the player wrote it ("Fencing", "fencing ", "Fencing (Rapier)"):
 * the best-rated ability whose name starts with it. @returns {{ key: string|null, dots: number }}
 */
const readArt = (snap, name) => {
  let best = { key: null, dots: 0 };
  for (const [k, v] of Object.entries(snap?.system?.abilities ?? {})) {
    if (!String(k).trim().toLowerCase().startsWith(name)) continue;
    const dots = Number(v) || 0;
    if (dots > best.dots) best = { key: k, dots };
  }
  return best;
};

// BoS p.106: Martial Arts counts "with an appropriate weapon specialty (chains, blades, staves, etc.)"
const WEAPON_WORDS = {
  "melee-blade": ["blade", "sword", "knife", "knives", "dagger", "katana", "sabre", "saber", "rapier", "machete", "tanto", "wakizashi"],
  "melee-club": ["staff", "staves", "stave", "stick", "club", "baton", "cane", "tonfa", "bo"],
  "melee-whip": ["chain", "whip", "rope", "nunchaku", "flail", "flexible"],
  "melee-axe": ["axe"],
};
const NOT_WEAPON = /weaponless|unarmed|empty[\s-]*hand|anti[\s-]*weapon|disarm/i;

/**
 * Does a Martial Arts specialty fit the weapon? "Weapon(s)" / "Weapon Forms" fits any weapon; a weapon
 * word fits its kind (any kind when the weapon isn't known). Unarmed specialties never do.
 */
export function maWeaponSpecialty(specs = [], category = null) {
  const words = category ? (WEAPON_WORDS[category] ?? []) : Object.values(WEAPON_WORDS).flat();
  return (specs ?? []).some((s) => {
    const t = String(s ?? "").toLowerCase();
    if (!t || NOT_WEAPON.test(t)) return false;
    return /\bweapons?\b/.test(t) || words.some((w) => new RegExp(`\\b${w}`).test(t));
  });
}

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
  return (snap, ctx) =>
    readMA(snap) >= 2 && maWeaponSpecialty(readSpecs(snap, "martial arts"), ctx?.weaponCategory ?? null);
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
  // BoS p.106: Fencing / Kenjutsu "pertains only to the bladed weapons"
  return (snap, ctx) => (!ctx?.weaponCategory || ctx.weaponCategory === "melee-blade")
    && (readArt(snap, "fencing").dots >= 2 || readArt(snap, "kenjutsu").dots >= 2);
}

/**
 * The "(Ability)" of the advanced weapon techniques (BoS p.106 L10702–10719, "whichever is appropriate"):
 * Melee; Martial Arts with a specialty that fits the weapon; Fencing / Kenjutsu with a blade only — the
 * best of those the fighter may use with this weapon (any weapon when it isn't known).
 * @param {Object} snap
 * @param {Object} [ctx] — `weaponCategory` (melee-blade, melee-club…) when known
 * @returns {{ key: string, dots: number }} the snapshot ability key rolled (for its specialties) and its dots
 */
export function weaponAbility(snap, ctx = {}) {
  const cat = ctx?.weaponCategory ?? null;
  const options = [{ key: "melee", dots: readDot(snap, "melee") }];
  if (maWeaponSpecialty(readSpecs(snap, "martial arts"), cat)) {
    options.push({ key: snap?.system?.abilities?.["martial arts"] != null ? "martial arts" : "martialarts", dots: readMA(snap) });
  }
  if (!cat || cat === "melee-blade") {
    for (const name of ["fencing", "kenjutsu"]) {
      const a = readArt(snap, name);
      if (a.key) options.push(a);
    }
  }
  return options.reduce((best, o) => (o.dots > best.dots ? o : best), options[0]);
}

/** Dots of the weapon technique's "(Ability)" — see weaponAbility. */
export function weaponAbilityDots(snap, ctx = {}) {
  return weaponAbility(snap, ctx).dots;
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
