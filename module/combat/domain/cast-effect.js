/**
 * Cast Effect rules (PROP-009 Phase 1) — pure, no Foundry.
 *
 * M20 sources (docs/bmad/rules/magic-rules.md, magic-charts-reference.md):
 *  R02  base difficulty = highest Sphere + 3 coincidental / + 4 vulgar / + 5 vulgar with Sleeper witnesses
 *  R03  modifiers (instruments, Quintessence, fast-casting...) net at most −3 / +3; 3–10 overall
 *  R04  fast-casting in combat +1 (not when the weapon is an instrument)
 *  R09  Paradox: successful vulgar +1; botch = highest Sphere (coincidental) / 1 + Sphere (vulgar)
 *       / 2 + 2 × Sphere (vulgar, witnessed)
 *  R10  successes needed: a personal Effect typically 1, an Effect on others at least 2
 *  Table 6  base duration: 1 success = 1 turn, 2 = 1 scene, 3 = 1 day, 4 = 1 story, 5 = 6 months, 6+ = ST
 *  Table 9  (optional, adopted 2026-12-16) Dividing Successes: each success beyond those needed buys
 *       +1 target or +1 duration level (+2 damage levels — Phase 2). M20: when successes are divided
 *       there is no default duration — the Effect "doesn't last beyond the next turn" unless successes
 *       buy Duration: 1 = one scene, 2 = one day, 3 = one story, 4 = six months, 5 = ST's option,
 *       6+ = permanent (ST's option).
 *
 * Decided by the Project Lead (2026-12-16): help / hinder strength = the successes left after the
 * Dividing Successes spend, 1 die or 1 difficulty each, no cap (no rule gives one). The GM can
 * change it in the Round Review.
 */
import { newSteps, stepBase, stepAdd, stepSet, stepClamp, stepNote, replay } from "../../record/roll-steps.js";
import { castText as tx } from "./cast-text.js";

export const CLASSIFICATION_BONUS = { coincidental: 3, vulgar: 4, "vulgar-witnessed": 5 };
export const CLASSIFICATIONS = Object.keys(CLASSIFICATION_BONUS);
export const RESULT_KINDS = ["hinder", "help", "condition", "other"];

/** Table 6 duration levels, by successes (index 0 = 1 success). */
/** Duration levels: "turn" = until the next turn; then the Dividing Successes chart (1 success = scene ...). */
export const DURATION_LEVELS = ["turn", "scene", "day", "story", "sixMonths", "storyteller", "permanent"];

/** Modifier cap (R03) and Quintessence cap (R11). */
export const MODIFIER_CAP = 3;
/** @deprecated M20 caps the net reduction (MODIFIER_CAP), not the points spent — kept for imports. */
export const QUINTESSENCE_CAP = 3;

/** Highest chosen Sphere level: { forces: 2, prime: 1 } → { key: "forces", level: 2 } */
export function highestSphere(spheres = {}) {
  let best = { key: null, level: 0 };
  for (const [key, level] of Object.entries(spheres ?? {})) {
    const n = Number(level) || 0;
    if (n > best.level) best = { key, level: n };
  }
  return best;
}

/**
 * Instrument difficulty bonus (R03): personalized −1, unique −1, specialized (its Sphere is used) −1;
 * they stack (unique + specialized −2; Project Lead 2026-12-16: personalized stacks too). Never more
 * than −3 in all.
 */
export function instrumentBonus(instruments = [], sphereKeys = []) {
  let bonus = 0;
  const parts = [];
  for (const inst of instruments) {
    const affinity = String(inst.sphereAffinity ?? "").toLowerCase();
    const specialized = !!affinity && sphereKeys.map((k) => k.toLowerCase()).includes(affinity);
    const b = (inst.isPersonalized ? -1 : 0) + (inst.isUnique ? -1 : 0) + (specialized ? -1 : 0);
    if (b) parts.push({ label: inst.name, value: b });
    bonus += b;
  }
  return { bonus: Math.max(-MODIFIER_CAP, bonus), parts };
}

/**
 * The casting difficulty and how it was built (Roll Record steps).
 * @param {Object} p
 * @param {Object} p.spheres — chosen levels { forces: 2, prime: 1 }
 * @param {string|null} p.vulgarity — coincidental | vulgar | vulgar-witnessed (null → coincidental)
 * @param {Array<{label, value}>} [p.modifiers] — instruments, Quintessence, fast-casting, GM ...
 * @param {Function} [p.sphereLabel] — key → display name
 */
export function castDifficulty({ spheres = {}, vulgarity = null, modifiers = [], sphereLabel = (k) => k, retries = 0, baseOverride = null } = {}) {
  const top = highestSphere(spheres);
  const cls = CLASSIFICATIONS.includes(vulgarity) ? vulgarity : "coincidental";
  const steps = newSteps();
  if (baseOverride && baseOverride.value != null && Number(baseOverride.value) > 0) {
    // An Effect's own base instead of Sphere + classification (PROP-014): an offensive Mind Effect
    // on one unwilling target uses their Willpower (S 507–514); Spirit uses the Gauntlet (M 2382–2389)
    stepBase(steps, "difficulty", baseOverride.label ?? "Effect's base", Number(baseOverride.value));
  } else {
    stepBase(steps, "difficulty", `highest Sphere (${top.key ? sphereLabel(top.key) : "none"} ${top.level})`, top.level);
    stepAdd(steps, "difficulty", { coincidental: "coincidental", vulgar: "vulgar", "vulgar-witnessed": "vulgar, Sleeper witnesses" }[cls], CLASSIFICATION_BONUS[cls]);
  }
  const base = replay(steps, "difficulty");
  let net = 0;
  for (const m of modifiers) {
    const v = Number(m.value) || 0;
    if (m.note) { stepNote(steps, "difficulty", m.label); continue; }
    if (!v) continue;
    stepAdd(steps, "difficulty", m.label, v);
    net += v;
  }
  const cappedNet = Math.max(-MODIFIER_CAP, Math.min(MODIFIER_CAP, net));
  if (cappedNet !== net) stepSet(steps, "difficulty", `modifiers at most ±${MODIFIER_CAP} (M20)`, base + cappedNet);
  const retry = Math.max(0, Math.min(RETRY_LIMIT, Math.trunc(Number(retries) || 0)));
  if (retry) stepAdd(steps, "difficulty", `trying again (${retry} failed attempt${retry === 1 ? "" : "s"})`, retry);
  const before = base + cappedNet + retry;
  const difficulty = Math.max(3, Math.min(10, before));
  // M20 p. 503: "Modifiers that would take the difficulty above 10 add additional successes at a
  // one-to-one ratio" — the difficulty stays 10 and the Effect needs that many more successes.
  const extraSuccesses = Math.max(0, before - 10);
  stepClamp(steps, "difficulty", before, difficulty, difficulty === 3 ? "minimum 3 (M20)" : `maximum 10 — +${extraSuccesses} success${extraSuccesses === 1 ? "" : "es"} needed instead (M20)`);
  return { difficulty, steps, base, net: cappedNet, classification: cls, highest: top, extraSuccesses };
}

/**
 * Of the Quintessence declared, how many points actually change the difficulty (points past the
 * −3 net limit or the minimum of 3 do nothing — only those are spent).
 */
export function quintessenceThatCounts(args = {}, vulgarity = null) {
  const mods = args.modifiers ?? [];
  const qMod = mods.find((m) => m.quintessence);
  if (!qMod) return 0;
  const others = mods.filter((m) => m !== qMod);
  const at = (k) => castDifficulty({ ...args, vulgarity, modifiers: k ? [...others, { label: "q", value: -k }] : others });
  const target = at(qMod.quintessence);
  for (let k = 0; k <= qMod.quintessence; k++) {
    const r = at(k);
    if (r.difficulty === target.difficulty && r.extraSuccesses === target.extraSuccesses) return k;
  }
  return qMod.quintessence;
}

/** The difficulty for each classification (shown before the GM decides: "6–8"). */
export function difficultyRange(args = {}) {
  return CLASSIFICATIONS.map((v) => castDifficulty({ ...args, vulgarity: v }).difficulty);
}

/** The usual modifiers of a combat cast (R03, R04, R11) as labelled entries. */
/**
 * M20 "How Many Effects Can I Use at Once?": +1 difficulty for every two Effects the caster keeps
 * running by concentration (+1 for two, +2 for four, +3 for six). Effects simply lasting out their
 * duration don't count.
 */
export function runningPenalty(running = 0) {
  return Math.floor(Math.max(0, Number(running) || 0) / 2);
}

export function castModifiers({ instruments = [], sphereKeys = [], quintessence = 0, fastCast = true, weaponInstrument = false, fastCastReason = null, running = 0, extra = [] } = {}) {
  const out = [];
  const held = runningPenalty(running);
  if (held) out.push({ label: `${running} Effects kept running`, value: held });
  const inst = instrumentBonus(instruments, sphereKeys);
  if (inst.bonus) out.push({ label: `instruments (${inst.parts.map((p) => p.label).join(", ")})`, value: inst.bonus });
  // M20 p. 528: −1 per point; the net reduction stops at −3, but extra points may cancel
  // penalties first (Avatar per turn — checked when declared). The cap is on the net (castDifficulty).
  const q = Math.max(0, Math.trunc(Number(quintessence) || 0));
  if (q) out.push({ label: `Quintessence ${q}`, value: -q, quintessence: q });
  // not for martial-arts / Do practitioners or weapon-instrument users (C 2214–2216)
  if (fastCast && !weaponInstrument) out.push({ label: "fast-casting (combat)", value: 1 });
  // …and when it's left out, the record says why (a note: changes nothing)
  else if (fastCast && weaponInstrument) out.push({ label: `no fast-casting +1: ${fastCastReason ?? "exempt"}`, value: 0, note: true });
  for (const e of extra) if (Number(e?.value)) out.push({ label: e.label ?? "modifier", value: Number(e.value) });
  return out;
}

/**
 * M20 p. 505 Degrees of Success: "Partial success" = roughly half the successes needed — the
 * caster may keep going on a later turn at +1. Half is rounded down (minimum one success).
 * Ruling R-2 is pending — this is the default until the Project Lead decides.
 */
export function partialSuccess(successes, needed) {
  const s = Number(successes) || 0;
  const n = Math.max(1, Number(needed) || 1);
  return s > 0 && s < n && s >= Math.max(1, Math.floor(n / 2));
}

/**
 * R10 (M20 p. 504, Magickal Feats notes): personal Effects need one success; Effects that change
 * reality for another person or object need at least two — a single success does no damage,
 * damage begins at two. Catalog Effects carry their own number (a feat the chart names); the GM
 * can still change it in the Round Review ("Needs").
 * @param {{ onSelf?: boolean }} [c]
 */
export function defaultNeeded({ onSelf = true } = {}) {
  return onSelf ? 1 : 2;
}

/**
 * Retrying a failed cast (Project Lead, 2026-12-16): +1 difficulty per failed attempt; at +4 it
 * can't be retried. The penalty is added after the ±3 limit on the magick modifiers.
 */
export const RETRY_LIMIT = 3;

/**
 * Table 9 Dividing Successes, declared before the roll (M20 p. 504: "figure out how many additional
 * successes you would need, declare them to the Storyteller, and then roll the total amount";
 * Project Lead, 2026-12-16). Each target past the first and each Duration level adds a success to
 * what the Effect needs. Without Duration it lasts until the next turn; levels: 1 = scene, 2 = day,
 * 3 = story, 4 = six months, 5 = ST's option, 6+ = permanent. Strength = every success left after
 * paying for the extra targets and Duration — the ones the Effect needs to work count too
 * (2 needed, 3 rolled → +3; Project Lead 2026-12-16).
 * @returns {{ ok, total, targetsReached, durationLevel, duration, strength, spentOnTargets, spentOnDuration }}
 */
export function divideSuccesses({ successes = 0, needed = 1, targets = 1, extraDuration = 0 } = {}) {
  const s = Math.max(0, Number(successes) || 0);
  const need = Math.max(1, Number(needed) || 1);
  const spentOnTargets = Math.max(0, (Number(targets) || 1) - 1);
  const spentOnDuration = Math.min(Math.max(0, Math.trunc(Number(extraDuration) || 0)), DURATION_LEVELS.length - 1);
  const total = need + spentOnTargets + spentOnDuration;
  if (s < total) return { ok: false, total, targetsReached: 0, durationLevel: null, duration: null, strength: 0, spentOnTargets, spentOnDuration };
  return {
    ok: true,
    total,
    targetsReached: 1 + spentOnTargets,
    durationLevel: spentOnDuration,
    duration: DURATION_LEVELS[spentOnDuration],
    strength: s - spentOnTargets - spentOnDuration,
    spentOnTargets,
    spentOnDuration,
  };
}

/**
 * The successes rolled past what the cast needed (Project Lead 2026-12-16): the GM spends them after the roll
 * — on strength (or damage), on Duration steps, or on more targets, one success each. Without the GM's say
 * they stay on strength (divideSuccesses). Strength never passes the Effect's own limit (Spot Weakness −3).
 * @param {object} division — from divideSuccesses (ok)
 * @param {{ strength?: number, duration?: number, targets?: number }|null} alloc
 * @param {{ extra: number, max?: number|null, durationOk?: boolean, targetsAvailable?: number }} limits
 * @returns {{ division: object, spent: { strength: number, duration: number, targets: number }, unused: number }}
 */
export function spendExtraSuccesses(division, alloc, { extra = 0, max = null, durationOk = true, targetsAvailable = 0 } = {}) {
  const e = Math.max(0, Math.trunc(Number(extra) || 0));
  const base = Math.max(0, (Number(division?.strength) || 0) - e); // strength from what was needed
  const n = (v) => Math.max(0, Math.trunc(Number(v) || 0));
  const cap = Number(max) > 0 ? Number(max) : Infinity;
  if (!alloc) {
    const strength = Math.min(e, Math.max(0, cap - base));
    return { division: { ...division, strength: base + strength }, spent: { strength, duration: 0, targets: 0 }, unused: e - strength };
  }
  let left = e;
  const level0 = Math.max(0, Number(division?.durationLevel) || 0);
  const duration = durationOk ? Math.min(n(alloc.duration), left, DURATION_LEVELS.length - 1 - level0) : 0;
  left -= duration;
  const targets = Math.min(n(alloc.targets), left, n(targetsAvailable));
  left -= targets;
  const strength = Math.min(n(alloc.strength), left, Math.max(0, cap - base));
  left -= strength;
  return {
    division: { ...division, strength: base + strength, durationLevel: level0 + duration, duration: DURATION_LEVELS[level0 + duration],
      targetsReached: (Number(division?.targetsReached) || 1) + targets },
    spent: { strength, duration, targets },
    unused: left,
  };
}

/**
 * How a duration plays in combat: "turn" → rounds; "scene" → until the combat ends;
 * longer → outlasts the combat (the GM removes it later).
 */
export function durationInCombat(duration) {
  if (duration === "turn") return { rounds: 1, endsWithCombat: true };
  if (duration === "scene") return { rounds: null, endsWithCombat: true };
  return { rounds: null, endsWithCombat: false };
}

/** R09 Paradox for one cast. */
export function paradoxFor({ vulgarity = "coincidental", success = false, botch = false, highest = 0, rule = null, min = null } = {}) {
  const hs = Math.max(0, Number(highest) || 0);
  const vulgar = vulgarity === "vulgar" || vulgarity === "vulgar-witnessed";
  let amount = 0;
  if (botch) {
    if (vulgarity === "vulgar-witnessed") amount = 2 + 2 * hs;
    else if (vulgarity === "vulgar") amount = 1 + hs;
    else amount = hs;
  } else if (vulgar) {
    // R09 / M 222–224: a vulgar Effect costs a point whether it succeeds or fails ("Did you fail? If so,
    // Effect fizzles. (Take Paradox.)" — the rule over the worked example; Project Lead 2026-12-16).
    // PROP-016: a successful ward (HDYDT p.98 L7884–7891) — one point per dot of the highest Sphere, +1 if witnessed
    amount = success && rule === "ward" ? hs + (vulgarity === "vulgar-witnessed" ? 1 : 0) : 1;
  }
  // PROP-016: master feats that earn "at least" so much Paradox (HDYDT p.80, 82–83) — vulgar only
  if (min && vulgar) {
    if (botch && Number(min.botch) > 0) amount = Math.max(amount, Number(min.botch));
    else if (!botch && success && Number(min.success) > 0) amount = Math.max(amount, Number(min.success));
  }
  return amount;
}

/** Countermagick (R08): each success takes one off the caster's; ≤ 0 → the Effect fails. */
export function afterCountermagick(successes, countered) {
  return Math.max(0, (Number(successes) || 0) - Math.max(0, Number(countered) || 0));
}

/** The help / hinder modifier on the target's rolls. */
export function resultModifier(kind, on, strength) {
  const n = Math.max(0, Number(strength) || 0);
  if (!n || !["help", "hinder"].includes(kind)) return null;
  if (on === "dice") return { key: "system.modifiers.pool", value: kind === "help" ? n : -n };
  return { key: "system.modifiers.difficulty", value: kind === "help" ? -n : n };
}

/** A short text for the result: "Hinder +3 difficulty, 2 targets, the scene". */
export function describeResult(result = {}, division = null) {
  const kind = result.kind ?? "other";
  const parts = [];
  if (kind === "hinder" || kind === "help") {
    const mod = resultModifier(kind, result.on, division?.strength ?? result.strength ?? 0);
    const name = kind === "help" ? tx("Help", "Help") : tx("Hinder", "Hinder");
    if (mod) {
      const v = mod.value;
      const amount = `${v > 0 ? "+" : "−"}${Math.abs(v)}`;
      parts.push(mod.key.endsWith("pool") ? tx("ModDice", "{name} {amount} dice", { name, amount }) : tx("ModDifficulty", "{name} {amount} difficulty", { name, amount }));
    } else parts.push(name);
  } else if (kind === "condition") parts.push(result.conditionLabel ?? result.condition ?? tx("Condition", "Condition"));
  else parts.push(result.effectName
    ? (result.successes != null ? tx("NarrativeNamedN", "{name} — {n} successes, the GM applies it", { name: result.effectName, n: result.successes })
      : tx("NarrativeNamed", "{name} — the GM applies it", { name: result.effectName }))
    : tx("Narrative", "Narrative (GM applies)"));
  if (division?.ok) {
    if (result.area) parts.push(tx("Area", "everyone in the area"));
    else if (division.targetsReached > 1) parts.push(tx("Targets", "{n} targets", { n: division.targetsReached }));
    const DUR = { turn: "until next turn", scene: "the scene", day: "1 day", story: "1 story", sixMonths: "6 months", storyteller: "Storyteller's option", permanent: "permanent", running: "while concentrating" };
    if (DUR[division.duration]) parts.push(tx(`Duration.${division.duration}`, DUR[division.duration]));
  }
  if (result.uses === "attack" && (kind === "help" || kind === "hinder")) parts.push(tx("OnAttacks", "on attacks"));
  return parts.join(", ");
}

/**
 * PROP-016 (19-4): the base difficulty of an offensive Mind Effect, under the picked book.
 *
 * One target (both books): her Willpower, minimum 4 (S 507–510; HDYDT p.116 L9400–9402); +3 against
 * a mage or Night-Folk (S 512–514; HDYDT p.116 L9409–9412). HDYDT only: "certain" Night-Folk —
 * elder creatures, vampires with Dominate — are Willpower +5 (HDYDT p.116 L9413–9416; the GM says).
 *
 * Several targets: the usual coincidental / vulgar scale (S 520–522; HDYDT p.116 L9403–9405) → null.
 * HDYDT only, when they are mages or Night-Folk: 8 if the caster is subtle, 10 if blatant
 * (Willpower 5 +3 / +5); a member with Willpower above 5 sets it instead (HDYDT p.116 L9417–9430).
 * Past 10 the Optional Rule of Thresholds applies (more successes — the cast code's K-1).
 *
 * @param {Object} o
 * @param {Array<{name, wp, mage}>} o.foes — the unwilling targets (allies already left out)
 * @param {boolean} o.several — more than one target, or an area
 * @param {"core"|"hdydt"|"plain"} o.rule — the mindDifficulty procedure's pick; "plain" for an Effect that
 *   isn't under the Mind rule but whose book sets the target's Willpower as the difficulty (Binding a
 *   Spirit, HDYDT p.100: "the spirit's Willpower") — just that, no minimum, no additions
 * @param {null|"ordinary"|"mage"|"elder"} o.tier — the GM's call on who they are (null: a mage counts, others ordinary)
 * @param {boolean} o.blatant — HDYDT groups: blatant (+5) rather than subtle (+3)
 * @param {boolean} o.compel — forcing an unwilling target into a drastic act:
 *   ordinary people: Willpower +3 (both books — "Drastic acts of mind control … go against the Willpower +3", S 511–512);
 *   mages / Night-Folk: HDYDT adds a further +3 on top, past the usual limits (p.116 L9431–9439);
 *   core gives them +3 already and doesn't say the two stack → no more.
 * @returns {{value, label}|null} null → the usual scale
 */
export function mindDifficulty({ foes = [], several = false, rule = "core", tier = null, blatant = false, compel = false } = {}) {
  const list = foes.filter(Boolean);
  if (!list.length) return null;
  if (rule === "plain") {
    const top = list.reduce((m, f) => (Number(f.wp) || 0) > (Number(m.wp) || 0) ? f : m, list[0]);
    const wp = Math.max(0, Number(top.wp) || 0);
    return { value: wp, label: tx("Mind.Plain", "{name}'s Willpower {wp}", { name: top.name, wp }) };
  }
  const hd = rule === "hdydt";
  const who = tier ?? (list.some((f) => f.mage) ? "mage" : "ordinary");
  if (!several && list.length === 1) {
    const f = list[0];
    const wp = Math.max(0, Number(f.wp) || 0);
    const add = who === "elder" && hd ? 5 : (who === "mage" || who === "elder") ? 3 : 0;
    const why = add === 5 ? tx("Mind.Elder", " +5 (elder / Dominate — HDYDT)") : add === 3 ? (f.mage && who === "mage" ? tx("Mind.Mage", " +3 (a mage)") : tx("Mind.NightFolk", " +3 (mage / Night-Folk)")) : "";
    const forced = !compel ? 0 : add === 0 ? 3 : hd ? 3 : 0;
    const forcedWhy = forced ? (add === 0 ? tx("Mind.Drastic", " +3 (a drastic act)") : tx("Mind.CompelNightFolk", " +3 (compelling Night-Folk — HDYDT)")) : "";
    return { value: Math.max(4, wp) + add + forced, label: `${tx("Mind.Plain", "{name}'s Willpower {wp}", { name: f.name, wp })}${wp < 4 ? tx("Mind.Min4", " (minimum 4)") : ""}${why}${forcedWhy}` };
  }
  if (!hd || who === "ordinary") return null;
  const top = list.reduce((m, f) => Math.max(m, Number(f.wp) || 0), 0);
  const base = top > 5 ? top : 5;
  const add = blatant ? 5 : 3;
  const forced = compel ? 3 : 0; // HDYDT p.116: "+6, +8, or highest Willpower + 6 or + 8"
  return { value: base + add + forced, label: tx(blatant ? "Mind.GroupBlatant" : "Mind.GroupSubtle",
    blatant ? "a group of mages / Night-Folk: Willpower {wp}{strongest} +5 (blatant — HDYDT)" : "a group of mages / Night-Folk: Willpower {wp}{strongest} +3 (subtle — HDYDT)",
    { wp: base, strongest: top > 5 ? tx("Mind.Strongest", " (the strongest)") : "" }) + (forced ? tx("Mind.Compelled", " +3 (compelled)") : "") };
}

/**
 * PROP-016: may this fighter channel a martial-arts feat (HDYDT Martial Arts section)?
 * `part` — which part of the section the feat is from: "deep" (the general Deep Techniques rule),
 * "reading" (Reading an Opponent), "chi" (Feats of Focused Chi), "defense" (Defense feats).
 * `rule` — the martial-minimum ruling's pick:
 *   "deep"    HDYDT p.59 L4450–4475: every feat of the section needs Martial Arts or Do 3+, and the
 *             highest Sphere can't be above that rating ("a definitive rule").
 *   "perFeat" HDYDT's own per-feat text: Reading an Opponent — Wits 2 and Brawl, Do, Melee or Martial
 *             Arts 2 (p.62 L4770–4772); chi — Do, Martial Arts, Esoterica "or other Abilities" (p.64
 *             L4972–4975; no dots given: other Abilities are the GM's call); defense — none (p.66
 *             L5186–5192); the rest — the Deep Techniques rule.
 *   "core"    C 3063–3067 (optional): one dot of Martial Arts (or Do) per dot of the highest Sphere.
 * @returns {{ ok: boolean, block?: boolean, reason?: string }} block=false → a warning for the GM
 */
/**
 * HDYDT optional rule "A Bit of Spirit?" (p.12, L847–876): a mage whose Arts work through her bond
 * with the spirits needs Spirit 2 on top of the Effect's other Spheres. The cast then counts Spirit 2
 * (it can raise the highest Sphere, so the difficulty and Paradox).
 */
/**
 * HDYDT "I Disbelieve!" chart (p.129, L10596–10611): the GM rates the illusion's believability,
 * which sets the difficulty of the target's roll. The rule (p.131, L10751–10774): a mental illusion
 * can be disbelieved with Willpower, or its flaws spotted with Perception + Alertness; a "physical"
 * (Forces) illusion only with Perception + Alertness. She needs at least one success for every
 * success the caster rolled.
 */
export const BELIEVABILITY = Object.freeze([
  { id: "noWay", difficulty: 3 }, { id: "hard", difficulty: 4 }, { id: "implausible", difficulty: 5 },
  { id: "possible", difficulty: 6 }, { id: "probable", difficulty: 7 }, { id: "likely", difficulty: 8 },
  { id: "tooLikely", difficulty: 9 },
]);
/** Which rolls an illusion allows: mental → Willpower or Perception + Alertness; physical → Perception + Alertness. */
export function disbeliefMethods(illusion) {
  if (illusion === "mental") return ["willpower", "perception"];
  if (illusion === "physical") return ["perception"];
  return [];
}
/** The target's pool for a disbelief roll, from a combat snapshot's flattened traits. */
export function disbeliefPool(method, { willpower = 0, attributes = {}, abilities = {} } = {}) {
  if (method === "perception") return (Number(attributes?.perception) || 0) + (Number(abilities?.alertness) || 0);
  return Number(willpower) || 0;
}

export function withBitOfSpirit(cast) {
  if (!cast) return cast;
  const spheres = { ...(cast.spheres ?? {}) };
  spheres.spirit = Math.max(Number(spheres.spirit) || 0, 2);
  return { ...cast, spheres, bitOfSpirit: true };
}

export function martialRequirement({ part = "deep", rule = "deep", abilities = {}, attributes = {}, highest = 0 } = {}) {
  const dot = (k) => Number(abilities?.[k]) || 0;
  const ma = Math.max(dot("martial arts"), dot("martialarts"));
  const art = Math.max(ma, dot("do"));
  const hs = Math.max(0, Number(highest) || 0);
  const deep = () => {
    if (art < 3) return { ok: false, block: true, reason: tx("Martial.Deep", "needs Martial Arts or Do 3+ (has {art}) — HDYDT p.59", { art }) };
    if (hs > art) return { ok: false, block: true, reason: tx("Martial.Above", "Sphere {hs} is above Martial Arts / Do {art} — HDYDT p.59", { hs, art }) };
    return { ok: true };
  };
  if (rule === "core") {
    return hs > art ? { ok: false, block: true, reason: tx("Martial.Core", "Sphere {hs} is above Martial Arts / Do {art} — core optional rule (C 3063–3067)", { hs, art }) } : { ok: true };
  }
  if (rule !== "perFeat" || part === "deep") return deep();
  if (part === "defense") return { ok: true };
  if (part === "reading") {
    const fight = Math.max(dot("brawl"), dot("do"), dot("melee"), ma);
    const wits = Number(attributes?.wits) || 0;
    return wits >= 2 && fight >= 2 ? { ok: true }
      : { ok: false, block: true, reason: tx("Martial.Reading", "needs Wits 2 and Brawl, Do, Melee or Martial Arts 2 — HDYDT p.62") };
  }
  if (part === "chi") {
    return Math.max(art, dot("esoterica")) >= 1 ? { ok: true }
      : { ok: false, block: false, reason: tx("Martial.Chi", "no Do, Martial Arts or Esoterica — HDYDT allows \"other Abilities\": the GM decides (p.64)") };
  }
  return deep();
}
