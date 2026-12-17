/**
 * Effect catalog (PROP-014) — the Effects the Sphere text describes, as data.
 *
 * The player picks an Effect, who it affects (targets — allies and enemies — or an area, when the
 * Effect allows one) and how long it lasts; the system works out the successes needed:
 *
 *   the Effect's base (its feat on the Magickal Feats chart, or a Sphere chart: teleport, Gauntlet;
 *   otherwise the rule: 1 on yourself, at least 2 on someone or something else — M20 p. 504/539)
 *   + 1 per target past the first (an area affects everyone in it at no extra cost)
 *   + 1 per Duration level (Dividing Successes, declared before the roll)
 *   (+ 1 per point of difficulty past 10 — added when the cast resolves)
 *
 * The data lives in datasource/M20/effects.json (copyrighted → private tier, ADR-018); a public
 * install has an empty catalog and free-form casting only. Each entry says where its base number
 * comes from: "stated" by the book, or "proposed" (compared with the feats chart) until the
 * Project Lead approves it.
 * ADR-019: entries are data; nothing here looks at actor types.
 */
import { DURATION_LEVELS } from "./cast-effect.js";
import { castText } from "./cast-text.js";
import { Trie } from "../../services/trie.js";
import { mergeSpheres } from "./target-reach.js";

export const EFFECTS_PATH = "systems/wodsystem/datasource/M20/effects.json";

/** Mechanics the system applies today; the others resolve (difficulty, successes, Paradox) and the GM narrates. */
export const MECHANICS_BUILT = new Set(["modifier", "condition", "narrative"]);

export const DURATION_LABELS = ["until next turn", "the scene", "a day", "a story", "six months", "Storyteller's option", "permanent"];
/** Delayed Activation (BoS p.272): how long a Time 4 trigger hangs the Effect — the Duration steps. */
export const DELAY_LABELS = ["", "for a scene", "for a day", "for a story", "for six months", "for as long as the Storyteller allows"];

let catalog = null;
let loading = null;

/** For tests and GM-made catalogs. */
export function setEffectCatalog(data) {
  catalog = normalize(data);
  return catalog;
}

/** The catalog, if loaded ({ effects: [], charts: {} }). */
export function effectCatalog() {
  return catalog ?? { effects: [], charts: {}, procedures: [] };
}

/**
 * Load once. No file (404: a public install) → an empty catalog, kept. Any other failure (network,
 * a bad response, unreadable JSON) → an empty catalog for now, tried again on the next call.
 */
export async function loadEffectCatalog(fetcher = globalThis.fetch) {
  if (catalog) return catalog;
  if (loading) return loading;
  loading = (async () => {
    try {
      const res = await fetcher(EFFECTS_PATH);
      if (res?.status === 404) return setEffectCatalog(null);
      if (!res?.ok) return normalize(null);
      return setEffectCatalog(await res.json());
    } catch {
      return normalize(null);
    } finally {
      loading = null;
    }
  })();
  return loading;
}

function normalize(data) {
  const effects = Array.isArray(data?.effects) ? data.effects.filter((e) => e?.id && e?.spheres) : [];
  const procedures = Array.isArray(data?.procedures) ? data.procedures.filter((p) => p?.id && p?.key && validOptions(p).length) : [];
  return { effects, charts: data?.charts ?? {}, procedures };
}

export function findEffect(id) {
  return effectCatalog().effects.find((e) => e.id === id) ?? null;
}

// ── Book rulings (PROP-016) ─────────────────────────────────────────────────
//
// Where the books disagree, an Effect carries `rulings`: a named choice with each book's version.
//   { id, label, options: [{ id?, source, label?, patch? | field+value, cite, quote }], default? }
// A pick replaces top-level fields of the entry (`patch`, or `{ [field]: value }`).
// Shared rules of procedure (how a Mind resist works…) live once in the catalog's `procedures`
//   { id, key, label, options: [{ id?, source, value, cite, quote }], default? }
// and an Effect names the ones it uses (`procedures: ["mind-resist"]`); the pick lands in
// `effect.procedures[key]`.
// Default: the book order below (HDYDT first — Project Lead, 2026-12-16). If HDYDT gives two
// different answers, there is no default: the GM must pick (`pending`).

// The GM's picks remembered for this world (19-3): rulingId → { pick, label, optionLabel }.
// Kept in sync with the world setting by WodSettings (the domain never reads settings itself).
let remembered = {};
export function setRememberedRulings(map) { remembered = (map && typeof map === "object") ? { ...map } : {}; }
export function rememberedRulings() { return { ...remembered }; }
/** The world's remembered picks with one cast's picks added (for saving). */
export function rememberPicks(effect, current = remembered) {
  const out = { ...(current ?? {}) };
  for (const r of effect?.rulings ?? []) {
    if (r.picked == null) continue;
    const o = r.options.find((x) => x.id === r.picked);
    out[r.id] = { pick: r.picked, label: r.label, optionLabel: o?.label ?? r.picked };
  }
  return out;
}

/**
 * A procedure's value for an Effect: the one picked for it, else the book order's default for that
 * procedure (HDYDT first — PROP-016 decision 1), else `fallback`.
 */
export function procedureValue(effect, key, fallback = null) {
  const picked = effect?.procedures?.[key];
  if (picked != null) return picked;
  for (const p of effectCatalog().procedures ?? []) {
    if (p.key !== key) continue;
    const def = defaultRulingPick(p);
    const opt = validOptions(p).find((o, i) => optionId(o, i) === def);
    if (opt) return opt.value;
  }
  return fallback;
}

/** Book precedence when the GM hasn't picked: lower = preferred. */
export const BOOK_ORDER = ["HDYDT", "BoS", "core", "house"];

const optionId = (o, i) => String(o?.id ?? o?.source ?? i);
const validOptions = (r) => (Array.isArray(r?.options) ? r.options.filter((o) => o && o.source) : []);

/** The default option id of a ruling, or null when the preferred book contradicts itself. */
export function defaultRulingPick(ruling) {
  const opts = validOptions(ruling);
  if (!opts.length) return null;
  if (ruling.default != null) return opts.some((o, i) => optionId(o, i) === String(ruling.default)) ? String(ruling.default) : null;
  const rank = (o) => { const r = BOOK_ORDER.indexOf(o.source); return r < 0 ? BOOK_ORDER.length : r; };
  const best = Math.min(...opts.map(rank));
  const top = opts.map((o, i) => ({ o, i })).filter(({ o }) => rank(o) === best);
  return top.length === 1 ? optionId(top[0].o, top[0].i) : null;
}

/** The rulings that apply to an Effect: its own, then the shared procedures it names. */
export function rulingsFor(entry) {
  const own = (Array.isArray(entry?.rulings) ? entry.rulings : []).filter((r) => r?.id && validOptions(r).length)
    .map((r) => ({ ...r, kind: "effect" }));
  const names = Array.isArray(entry?.procedures) ? entry.procedures : [];
  const shared = names.map((id) => effectCatalog().procedures?.find((p) => p.id === id)).filter(Boolean)
    .map((p) => ({ ...p, kind: "procedure" }));
  return [...own, ...shared];
}

/**
 * The entry with the picked book versions applied, plus the state of every ruling.
 * Idempotent: an already-ruled entry comes back unchanged.
 * @param {Object} entry
 * @param {Object} [picks] — rulingId → option id (the GM's picks; absent = default)
 * @returns {Object} patched entry with `_rulings` [{ id, kind, key?, label, options, picked, default, pending }]
 *   and `_procedures` { key: value }
 */
export function withRulings(entry, picks = null) {
  if (!entry || entry._rulings) return entry;
  const rulings = rulingsFor(entry);
  if (!rulings.length) return entry;
  let out = { ...entry };
  const procedures = {};
  const state = rulings.map((r) => {
    const opts = validOptions(r);
    const def = defaultRulingPick(r);
    const known = (id) => id != null && opts.some((o, i) => optionId(o, i) === String(id));
    const asked = picks?.[r.id] != null ? String(picks[r.id]) : null;
    const kept = remembered[r.id]?.pick != null ? String(remembered[r.id].pick) : null;
    // the GM's pick for this cast → the world's remembered pick → the book order
    const chosen = known(asked) ? asked : known(kept) ? kept : def;
    // nothing picked and no default: preview with the first option, but the GM still has to choose
    const idx = chosen != null ? opts.findIndex((o, i) => optionId(o, i) === chosen) : 0;
    const opt = opts[Math.max(0, idx)];
    if (r.kind === "procedure") procedures[r.key] = opt.value;
    else out = { ...out, ...(opt.patch ?? (opt.field ? { [opt.field]: opt.value } : {})) };
    return {
      id: r.id, kind: r.kind, ...(r.key ? { key: r.key } : {}), label: r.label ?? r.id,
      options: opts.map((o, i) => ({ id: optionId(o, i), source: o.source, label: o.label ?? o.source, cite: o.cite ?? "", quote: o.quote ?? "" })),
      picked: chosen, default: def, pending: chosen == null,
      remembered: !known(asked) && known(kept),
    };
  });
  out._rulings = state;
  out._procedures = procedures;
  return out;
}

/** The ruling options as patched entries (for "could this caster cast it under any book?"). */
function rulingVariants(entry) {
  const variants = [withRulings(entry)];
  for (const r of rulingsFor(entry)) {
    if (r.kind !== "effect") continue;
    validOptions(r).forEach((o, i) => variants.push(withRulings(entry, { [r.id]: optionId(o, i) })));
  }
  return variants;
}

/**
 * What the Effect works on (or draws from), when the Spheres depend on it (Teleport: a person
 * needs Life 3, a machine Matter 3…; recharging a Periapt: Tass Prime 3, a living being Prime 5):
 * [{ id, label, spheres }], or [] when it doesn't. Asked on others only, unless `subjectAlways`.
 */
export function subjectsFor(entry) {
  return Array.isArray(entry?.subjects) ? entry.subjects.filter((s) => s?.id && s?.spheres) : [];
}

/** The Sphere sets that can cast it: main (on self / others / the chosen subject) and its alternatives. */
export function sphereOptions(entry, { onSelf = true, subject = null, picks = null } = {}) {
  entry = withRulings(entry, picks);
  const subjects = subjectsFor(entry);
  if ((!onSelf || entry.subjectAlways) && subjects.length) {
    const s = subjects.find((x) => x.id === subject) ?? subjects[0];
    return [s.spheres];
  }
  const main = (!onSelf && entry.spheresOthers) ? entry.spheresOthers : entry.spheres;
  return [main, ...(entry.alternatives ?? [])].filter(Boolean);
}

const meets = (need, ratings) => Object.entries(need).every(([k, v]) => (Number(ratings?.[k]) || 0) >= v);

/** The first Sphere set the caster has, or null. */
export function spheresFor(entry, ratings, { onSelf = true, subject = null, picks = null } = {}) {
  return sphereOptions(entry, { onSelf, subject, picks }).find((o) => meets(o, ratings)) ?? null;
}

/** Effects the caster can cast at all (on herself or on others). */
// Under any book's version: the GM may pick the one this caster meets (PROP-016).
export function availableEffects(ratings) {
  return effectCatalog().effects.filter((e) => rulingVariants(e).some((v) =>
    spheresFor(v, ratings, { onSelf: true }) || spheresFor(v, ratings, { onSelf: false })
    || subjectsFor(v).some((s) => meets(s.spheres, ratings))));
}

/**
 * Find Effects by typing, like merits (a prefix Trie): every word typed must start a word of the Effect's
 * name, its group, a Sphere it uses (also the caster's name for it — Data, Primal Utility…) or its keywords.
 * Only the list given is searched — pass availableEffects(ratings), so nothing her Spheres can't reach shows.
 * @param {object[]} effects
 * @param {string} query
 * @param {{ limit?: number, sphereLabel?: (key: string) => string }} [opts]
 * @returns {object[]} best first: the name starts with what was typed, then a word of the name, then the rest
 */
export function searchEffects(effects, query, { limit = Infinity, sphereLabel = null } = {}) {
  const list = Array.isArray(effects) ? effects : [];
  const words = String(query ?? "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (!words.length) return list.slice(0, limit);
  let trie = effectIndexes.get(list);
  if (!trie || trie.labels !== sphereLabel) {
    trie = new Trie();
    trie.labels = sphereLabel;
    for (const e of list) for (const term of effectTerms(e, sphereLabel)) trie.insert(term, e);
    effectIndexes.set(list, trie);
  }
  let hits = list;
  for (const w of words) {
    const found = new Set(trie.search(w));
    hits = hits.filter((e) => found.has(e));
  }
  const typed = words.join(" ");
  const rank = (e) => {
    const name = String(e.name ?? "").toLowerCase();
    if (name.startsWith(typed)) return 0;
    if (name.split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(words[0]))) return 1;
    return 2;
  };
  return hits.map((e) => [rank(e), e]).sort((a, b) => a[0] - b[0] || String(a[1].name).localeCompare(String(b[1].name)))
    .map(([, e]) => e).slice(0, limit);
}
const effectIndexes = new WeakMap();
function effectTerms(e, sphereLabel) {
  const split = (s) => String(s ?? "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const spheres = new Set([...Object.keys(e.spheres ?? {}), ...Object.keys(e.spheresOthers ?? {}),
    ...(e.alternatives ?? []).flatMap((a) => Object.keys(a ?? {}))]);
  const terms = [...split(e.name), ...split(e.group), ...spheres];
  for (const k of spheres) if (sphereLabel) terms.push(...split(sphereLabel(k)));
  for (const k of [...(e.keywords ?? []), ...(e.searchTerms ?? [])]) terms.push(...split(k));
  return [...new Set(terms)];
}

/** Is the base number still the system's proposal (not yet approved by the Project Lead)? */
export function isProposed(entry) {
  return !entry?.approved && /proposed/.test(String(entry?.base?.source ?? ""));
}

/**
 * The durations the caster can buy: [{ level, label }]. Dividing Successes (M20, on in this game) lets any
 * Effect last longer, one success per level (Project Lead 2026-12-16: every Effect offers the whole list).
 * It starts at the Effect's shortest under the picked book — HDYDT's senses last at least the scene (p.52).
 */
export function durationsFor(entry) {
  const listed = (Array.isArray(entry?.durations) && entry.durations.length ? entry.durations : [0])
    .map(Number).filter((l) => Number.isInteger(l) && l >= 0 && l < DURATION_LEVELS.length);
  const from = listed.length ? Math.min(...listed) : 0;
  return DURATION_LEVELS.map((_, level) => level).filter((l) => l >= from).map((level) => ({ level, label: DURATION_LABELS[level] }));
}

/** A chart's rows ({ label, value, difficulty? }) */
export function chartRows(name) {
  return effectCatalog().charts?.[name] ?? [];
}

/**
 * The Effect's base successes.
 * @returns {{ value, label, source, proposed, chart?: string, by?: "player"|"gm" }}
 */
/** A chart's default row (the one marked default — e.g. "Most Urban" on the Gauntlet chart — or the first). */
export function defaultChartPick(name) {
  return Math.max(0, chartRows(name).findIndex((r) => r.default));
}

export function baseFor(entry, { onSelf = true, chartPick = null } = {}) {
  const b = entry?.base ?? {};
  if (b.chart) {
    const rows = chartRows(b.chart);
    const pick = chartPick ?? (b.by === "gm" ? defaultChartPick(b.chart) : 0);
    const row = rows[Math.max(0, Math.min(rows.length - 1, Number(pick) || 0))] ?? { label: "?", value: 1 };
    return { value: row.value, label: `${b.chart} chart: ${row.label}`, source: b.lines ?? "", proposed: isProposed(entry), chart: b.chart, by: b.by ?? "gm", row };
  }
  // the rule when the entry gives no number: 1 on yourself, at least 2 on someone or something else
  const value = onSelf ? (b.self ?? b.others ?? 1) : (b.others ?? Math.max(2, b.self ?? 2));
  return { value, label: `${entry.name} (${onSelf ? "on yourself" : "on others"})`, source: b.lines ?? "", proposed: isProposed(entry) };
}

/**
 * Successes needed, before the roll.
 * @param {Object} entry
 * @param {Object} c — { onSelf, targetCount, area, durationLevel, chartPick }
 * @returns {{ base, total, steps: Array<{label, value}> }}
 */
/** An Effect only for the caster is on herself, whoever is targeted. */
const selfOnly = (entry) => { const who = entry?.who ?? ["self", "targets"]; return !who.includes("targets") && !who.includes("area"); };

/**
 * HDYDT p.54 (L4054–4091) "Sharing Perceptions": a perception Effect (`sensory`) can be shared with willing
 * characters; "each new character requires one additional success". (Unwilling: Mind 3 — not built.)
 * The Spheres it takes come with the targets (target-reach.js: by touch nothing, a yard or two Mind 2, farther
 * Correspondence 2 as well) — the cast window works them out from where the targets stand.
 * SHARE_MODES: the older cast window's picks, still read from saved casts.
 */
export const SHARE_MODES = { touch: {}, near: { mind: 2 }, far: { mind: 2, correspondence: 2 } };
export const shareMode = (entry, share) => (entry?.sensory && (share === true || Object.hasOwn(SHARE_MODES, share ?? "")) ? true : null);
/** The Spheres reaching the targets adds (sharing, out of sight — target-reach.js). */
const reachOf = (share, reach) => mergeSpheres(typeof share === "string" ? SHARE_MODES[share] : {}, reach);

export function effectNeeds(entry, { onSelf = true, targetCount = 1, area = false, durationLevel = 0, chartPick = null, delayLevel = 0, picks = null, share = null } = {}) {
  entry = withRulings(entry, picks);
  // shared perceptions: the caster's own base, +1 success for each character she shares with
  if (shareMode(entry, share)) { onSelf = true; area = false; } else if (selfOnly(entry)) { onSelf = true; targetCount = 1; area = false; }
  const base = baseFor(entry, { onSelf: onSelf && !area, chartPick }); // an area is something else
  const steps = [{ label: base.label + (base.proposed ? " — proposed" : ""), value: base.value }];
  const extraTargets = area ? 0 : Math.max(0, (Number(targetCount) || 1) - 1);
  if (extraTargets) steps.push({ label: `${extraTargets} more target${extraTargets === 1 ? "" : "s"}`, value: extraTargets });
  if (area) steps.push({ label: "an area: everyone in it", value: 0 });
  const dur = Math.max(0, Number(durationLevel) || 0);
  if (dur) steps.push({ label: `lasting ${DURATION_LABELS[dur] ?? dur}`, value: dur });
  const delay = Math.max(0, Number(delayLevel) || 0);
  if (delay) steps.push({ label: `delayed ${DELAY_LABELS[delay] ?? delay} (Time 4)`, value: delay });
  return { base: base.value, total: base.value + extraTargets + dur + delay, steps };
}

/**
 * The cast (as WodCombatManager.queueAction takes it) for an Effect.
 * @param {Object} entry
 * @param {Object} ratings — the caster's Sphere ratings
 * @param {Object} c — { onSelf, area, durationLevel, chartPick, kind, on }
 */
export function castFromEffect(entry, ratings, { onSelf = true, area = false, durationLevel = null, chartPick = null, kind = null, on = null, subject = null, delayLevel = 0, picks = null, share = null, reach = null } = {}) {
  const extra = reachOf(entry?.sensory ? share : null, reach);
  share = shareMode(entry, share);
  if (selfOnly(entry) || share) onSelf = true;
  if (ratings) picks = fitPicks(entry, ratings, picks, { onSelf, subject });
  entry = withRulings(entry, picks);
  const own = ratings ? spheresFor(entry, ratings, { onSelf, subject }) : null;
  // reaching the targets adds Spheres: sharing (Mind 2, Correspondence 2 far away), out of sight (Correspondence)
  const reached = (s) => mergeSpheres(s, extra);
  const met = own && Object.keys(extra).length ? (meets(reached(own), ratings) ? reached(own) : null) : own;
  const spheres = met ?? reached(sphereOptions(entry, { onSelf, subject })[0]);
  const p = entry.params ?? {};
  let result;
  if (entry.mechanic === "modifier") {
    const kinds = p.kinds ?? [p.kind ?? "help"];
    const ons = Array.isArray(p.on) ? p.on : [p.on ?? "difficulty"];
    result = { kind: kinds.includes(kind) ? kind : kinds[0], on: ons.includes(on) ? on : ons[0], ...(p.max ? { max: p.max } : {}),
      // Magick Enhances Violence: the bonus lowers "the attack itself" (C 2194–2196) — attacks only
      ...(p.uses === "attack" ? { uses: "attack" } : {}) };
  } else if (entry.mechanic === "condition") {
    result = { kind: "condition", on: "difficulty", condition: p.condition };
  } else {
    result = { kind: "other", on: "difficulty" };
  }
  // the Duration the window chose, if the picked book allows it (else the Effect's default)
  const allowed = durationsFor(entry).map((d) => d.level);
  const def = entry.defaultDuration ?? allowed[0] ?? 0;
  const level = durationLevel != null && allowed.includes(Number(durationLevel)) ? Number(durationLevel) : def;
  const isArea = !!area && (entry.who ?? []).includes("area");
  const base = baseFor(entry, { onSelf: onSelf && !isArea, chartPick });
  const subj = (!onSelf || entry.subjectAlways) ? (subjectsFor(entry).find((s) => s.id === subject) ?? subjectsFor(entry)[0] ?? null) : null;
  // BoS p.272: a Time 4 trigger "hangs" the Effect — one more success per Duration step, then it goes off
  const delay = Math.max(0, Math.min(DELAY_LABELS.length - 1, Number(delayLevel) || 0));
  const castSpheres = delay ? { ...spheres, time: Math.max(4, Number(spheres?.time) || 0) } : { ...spheres };
  return {
    name: entry.name,
    spheres: castSpheres,
    result,
    extraDuration: level,
    area: isArea,
    effect: {
      id: entry.id,
      name: entry.name,
      who: share ? ["self", "targets"] : (entry.who ?? ["self", "targets"]),
      ...(entry.sensory ? { sensory: true } : {}),
      ...(share ? { share: true } : {}),
      chartRows: (entry.difficulty === "gauntlet") ? chartRows("gauntlet") : (base.chart ? chartRows(base.chart) : null),
      mechanic: entry.mechanic,
      mechanicBuilt: MECHANICS_BUILT.has(entry.mechanic),
      base: base.value,
      baseLabel: base.label,
      baseSource: base.source,
      proposed: base.proposed,
      chart: base.chart ?? null,
      chartBy: base.by ?? null,
      chartPick: base.chart ? (chartPick ?? (base.by === "gm" ? defaultChartPick(base.chart) : 0))
        : (entry.difficulty === "gauntlet" ? defaultChartPick("gauntlet") : null),
      difficulty: entry.difficulty ?? null,
      resist: entry.resist ?? null,
      vulgarity: entry.vulgarity ?? null,
      vulgarityNote: entry.vulgarityNote ?? null,
      subject: subj ? { id: subj.id, label: subj.label } : null,
      ...(delay ? { delay, delayLabel: DELAY_LABELS[delay] } : {}),
      quintessence: entry.quintessence ?? null,
      summary: entry.summary ?? "",
      // PROP-016 (19-4): Paradox rules some books set (wards; master feats' minimums)
      ...(entry.isWard ? { isWard: true } : {}),
      ...(entry.paradoxMin ? { paradoxMin: entry.paradoxMin } : {}),
      // PROP-016: a martial-arts feat (HDYDT) — which part of the section, for the training check
      ...(entry.martialPart ? { martialPart: entry.martialPart } : {}),
      // HDYDT "I Disbelieve!": a mental or "physical" illusion
      ...(entry.illusion ? { illusion: entry.illusion } : {}),
      // PROP-016: where the books disagree — what was picked, and what's still the GM's to pick
      ...(entry._rulings ? { rulings: entry._rulings, procedures: entry._procedures ?? {}, rulingsPending: entry._rulings.some((r) => r.pending) } : {}),
      // PROP-016 (Project Lead 2026-12-16): the picked book needs Spheres the caster lacks — Resolve waits
      ...(ratings && !met ? { spheresUnmet: true } : {}),
    },
  };
}

/**
 * PROP-016 (Project Lead 2026-12-16): a caster may declare an Effect if any book's version fits her
 * Spheres. Rulings the GM hasn't picked for this cast move to the first option she can cast, when the
 * default one doesn't fit — one ruling at a time, in order (HDYDT first, as the options are listed).
 */
function fitPicks(entry, ratings, picks, { onSelf, subject }) {
  const fits = (p) => !!spheresFor(withRulings(entry, p), ratings, { onSelf, subject });
  if (fits(picks)) return picks;
  for (const r of rulingsFor(entry)) {
    if (r.kind !== "effect" || picks?.[r.id] != null) continue;
    const opts = validOptions(r).map((o, i) => optionId(o, i));
    const rank = (id) => { const o = validOptions(r)[opts.indexOf(id)]; const k = BOOK_ORDER.indexOf(o?.source); return k < 0 ? BOOK_ORDER.length : k; };
    for (const id of [...opts].sort((a, b) => rank(a) - rank(b))) {
      const next = { ...(picks ?? {}), [r.id]: id };
      if (fits(next)) return next;
    }
  }
  return picks;
}

/**
 * A declared catalog cast rebuilt from the catalog, with the GM's book picks applied (PROP-016). The
 * Round Review and the resolution use this same rebuild, so what the GM sees is what rolls — and the
 * player's copy of the Effect (written to her own Actor flags, ADR-024) is never trusted (ADR-017).
 * Recomputes the Spheres, the result, the Duration, the Effect's numbers and its rulings from the
 * player's window choices; keeps the targets, Quintessence, Willpower and instruments.
 * @param {Object} cast — declaration.cast (with effect.id, onSelf, area, effectChoices)
 * @param {Object|null} picks — rulingId → option id
 * @param {Object} ratings — the caster's Sphere ratings
 * @returns {Object} the cast (unchanged if the Effect isn't in the catalog)
 */
export function reruleCast(cast, picks, ratings) {
  const entry = findEffect(cast?.effect?.id);
  if (!entry) return cast;
  const choices = cast.effectChoices ?? {};
  const built = castFromEffect(entry, ratings, { ...choices, onSelf: cast.onSelf !== false, area: !!cast.area, picks });
  // the Effect comes from the catalog alone (no field of the player's copy survives)
  const effect = { ...built.effect };
  const out = { ...cast, spheres: built.spheres, effect, result: built.result, extraDuration: built.extraDuration ?? 0, area: !!built.area };
  // successes needed follow the Effect (a retry keeps what it carried — K-1)
  if (!cast.attempt) {
    const area = !!cast.area;
    const fallback = (cast.onSelf !== false && !area) ? 1 : 2;
    out.needed = Math.max(1, Number(effect.base) || fallback) + Math.max(0, Math.trunc(Number(effect.delay) || 0));
  }
  // a difficulty the book fixes, under the picked book (other bases — a target's Willpower, the Gauntlet — stay)
  // a base the picked book doesn't use comes off (the target's Willpower and the Gauntlet are worked out again in the round)
  const fixed = Number(effect.difficulty?.fixed);
  if (Number.isFinite(fixed) && fixed > 0) out.difficultyBase = { value: fixed, label: castText("FixedDifficulty", "{name}: difficulty {n} (the book)", { name: effect.name, n: fixed }) };
  else if (effect.difficulty !== "targetWillpower" && effect.difficulty !== "gauntlet") delete out.difficultyBase;
  return out;
}

/** "vulgar — HDYDT" lines for the chat and the Roll Record (Q5). */
export function rulingSources(effect) {
  return (effect?.rulings ?? []).filter((r) => r.picked != null).map((r) => {
    const o = r.options.find((x) => x.id === r.picked);
    return { id: r.id, label: r.label, source: o?.label ?? o?.source ?? r.picked };
  });
}

/** The cast window's choices, cleaned for storage on the declaration (ADR-024: player-written flags). */
export function sanitizeEffectChoices(c = {}) {
  const int = (v, max = 99) => Math.min(max, Math.max(0, Math.trunc(Number(v) || 0)));
  const str = (v) => (v == null || v === "" ? null : String(v).slice(0, 40));
  return {
    area: !!c.area,
    durationLevel: c.durationLevel == null || c.durationLevel === "" ? null : int(c.durationLevel, DURATION_LEVELS.length - 1),
    chartPick: c.chartPick == null ? null : int(c.chartPick),
    kind: str(c.kind), on: str(c.on), subject: str(c.subject),
    share: c.share === true || Object.hasOwn(SHARE_MODES, c.share ?? "") ? true : null,
    // the Spheres reaching the targets takes (target-reach.js); an old saved pick turns into its Spheres
    reach: Object.fromEntries(Object.entries(reachOf(typeof c.share === "string" ? c.share : null, c.reach))
      .filter(([k]) => k === "mind" || k === "correspondence").map(([k, v]) => [k, int(v, 5)])),
    delayLevel: int(c.delayLevel, DELAY_LABELS.length - 1),
  };
}
