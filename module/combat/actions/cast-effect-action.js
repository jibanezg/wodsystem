/**
 * Cast Effect (PROP-009 Phase 1).
 * The player picks Spheres, the result and extras (WodCastDialog / a quick cast); the system
 * computes pool and difficulty (ADR-017). The GM classifies it in the Round Review; until then
 * it counts as coincidental.
 * ADR-019: reads capabilities (aretePool, isWeaponAnInstrument), never the actor type.
 */
import { castDifficulty, castModifiers, highestSphere, difficultyRange } from "../domain/cast-effect.js";
import { newSteps, stepBase } from "../../record/roll-steps.js";

/** Instruments the character carries (items flagged as instruments). */
export function castInstruments(snapshot) {
  const items = snapshot?.items ?? [];
  const fromItems = items
    .filter((i) => i.system?.instrument?.isInstrument)
    .map((i) => ({
      id: i._id ?? i.id, name: i.name,
      isPersonalized: !!i.system.instrument.isPersonalized,
      isUnique: !!i.system.instrument.isUnique,
      sphereAffinity: i.system.instrument.sphereAffinity ?? null,
      isWeapon: !!i.system?.weapon_category,
    }));
  // The instruments written on the sheet's Focus list. One that names an instrument item is that item
  // (no duplicate); one that names an owned weapon counts as a weapon instrument (fast-casting, C 2214–2216).
  // They carry no personalized / unique bonus — that is set on an instrument item.
  const key = (n) => String(n ?? "").trim().toLowerCase();
  const seen = new Set(fromItems.map((i) => key(i.name)));
  const fromSheet = [];
  for (const name of snapshot?.system?.focusInstruments ?? []) {
    const k = key(name);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    const weapon = items.find((i) => key(i.name) === k && i.system?.weapon_category);
    fromSheet.push({ id: `focus:${k}`, name: String(name).trim(), isPersonalized: false, isUnique: false, sphereAffinity: null, isWeapon: !!weapon, fromSheet: true });
  }
  return [...fromItems, ...fromSheet];
}

/**
 * Core C 2214–2216 (and HDYDT p.58): "This rule [fast-casting] does not apply to mages who use the
 * martial arts practice (including Do) or employ weapons as an instrument of focus."
 * Detected from capabilities and the instruments picked for this cast; the GM can override.
 */
export function fastCastExempt(snapshot, cast = {}) {
  return fastCastExemptReason(snapshot, cast) != null;
}

/** Why the caster is exempt from fast-casting (detected), or null. */
export function fastCastExemptReason(snapshot, cast = {}) {
  if (snapshot?.capabilities?.martialPractice) return "martial-arts practice";
  if (snapshot?.capabilities?.isWeaponAnInstrument) return "weapon instrument (equipped)";
  const chosen = new Set(cast.instrumentIds ?? []);
  const weapon = castInstruments(snapshot).find((i) => i.isWeapon && chosen.has(i.id));
  return weapon ? `weapon instrument (${weapon.name})` : null;
}

/** The cast's difficulty pieces, before the GM's classification. */
export function castDifficultyArgs(snapshot, cast = {}) {
  const spheres = Object.fromEntries(Object.entries(cast.spheres ?? {}).filter(([, v]) => Number(v) > 0));
  const chosen = new Set(cast.instrumentIds ?? []);
  const instruments = castInstruments(snapshot).filter((i) => chosen.has(i.id));
  const modifiers = castModifiers({
    instruments,
    sphereKeys: Object.keys(spheres),
    quintessence: cast.quintessence ?? 0,
    fastCast: cast.fastCast !== false,
    // exempt from fast-casting: the GM's call (cast.weaponInstrument), else detected
    weaponInstrument: cast.weaponInstrument ?? fastCastExempt(snapshot, cast),
    fastCastReason: cast.weaponInstrument != null
      ? (fastCastExemptReason(snapshot, cast) ? `${fastCastExemptReason(snapshot, cast)}, GM confirmed` : "GM's call")
      : fastCastExemptReason(snapshot, cast),
    running: snapshot?.runningEffects ?? 0,
    extra: cast.extraModifiers ?? [],
  });
  return { spheres, modifiers, retries: cast.attempt?.failures ?? 0, baseOverride: cast.difficultyBase ?? null, sphereLabel: (k) => k.charAt(0).toUpperCase() + k.slice(1) };
}

export const CastEffectAction = {
  label: "WODSYSTEM.Combat.Action.CastEffect",
  isAbortReaction: false,
  group: "magic",
  groupOrder: 30,
  groupLabel: "Magic",

  buildContext(snapshot, context = {}) {
    const aretePool = snapshot.capabilities?.aretePool ?? snapshot.system?.arete ?? 0;
    const cast = context.cast ?? null;
    const steps = newSteps();
    stepBase(steps, "pool", "Arete / Enlightenment", aretePool);
    if (!cast) {
      return {
        ...context, actionId: "cast-effect", attackType: "magick", pool: aretePool,
        difficulty: context.castingDifficulty ?? 6, steps,
        requiresGmInput: true, requiresClassification: true,
        interceptReason: "Spell cast requires GM review (ADR-017)",
      };
    }
    const args = castDifficultyArgs(snapshot, cast);
    const built = castDifficulty({ ...args, vulgarity: cast.vulgarity ?? null });
    return {
      ...context,
      actionId: "cast-effect",
      attackType: "magick",
      pool: aretePool,
      difficulty: built.difficulty,
      steps: [...steps, ...built.steps],
      castDifficulty: built.difficulty,
      highest: highestSphere(args.spheres).level,
      difficultyRange: difficultyRange(args),
      requiresGmInput: true,
      requiresClassification: true,
      interceptReason: "Spell cast requires GM classification (ADR-017)",
    };
  },

  async execute(combatant, context = {}) {
    const ctx = CastEffectAction.buildContext(combatant.snapshot ?? combatant, context);
    return game.wod.combat.resolveAction(combatant, ctx);
  },
};
