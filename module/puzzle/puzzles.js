/**
 * Puzzle Table service (`game.wod.puzzles`) — STORY-15.1, PROP-012.
 *
 * Storage
 * - `puzzleLibrary` (world setting): the GM's saved puzzle definitions. No secrets in it.
 * - `puzzleRuns`    (world setting): the live runs every screen reads. Only the GM writes it.
 * - `puzzleSecrets` (client setting, the GM's own computer): solutions, code answers, a kind's
 *   hidden choice. Never sent to the server, so never to a player (PROP-012 decision 2 = A).
 *
 * Player input (ADR-024 style, no sockets): a player writes their click to their OWN User flag
 * `flags.wodsystem.puzzleInput`; the active GM's screen sees the `updateUser` hook, applies it with
 * the pure engine and saves the run. Everyone's window re-renders from the setting.
 */
import * as M from "./puzzle-model.js";

const NS = "wodsystem";
const INPUT_FLAG = "puzzleInput";
const KEYS = { LIBRARY: "puzzleLibrary", RUNS: "puzzleRuns", SECRETS: "puzzleSecrets" };

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const t = (key, data) => {
  const full = `WODSYSTEM.Puzzle.${key}`;
  const out = data ? game.i18n?.format?.(full, data) : game.i18n?.localize?.(full);
  return out && out !== full ? out : key;
};

const kinds = M.makeKindRegistry();
let chain = Promise.resolve();
const listeners = new Set();

function isGM() { return !!game.user?.isGM; }
/** Exactly one screen referees: the active GM (falls back to any GM if Foundry can't tell). */
function isReferee() {
  if (!isGM()) return false;
  const active = game.users?.activeGM;
  return active ? active.id === game.user.id : true;
}

function readSetting(key, fallback) {
  try { return clone(game.settings.get(NS, key)) ?? fallback; } catch { return fallback; }
}

export const Puzzles = {
  KEYS,
  INPUT_FLAG,
  model: M,
  kinds,

  /** Add a puzzle kind (automated rules). */
  registerKind(kind) { kinds.set(kind.id, kind); },
  kindList() { return [...kinds.values()].map((k) => ({ id: k.id, label: k.label })); },

  // -------------------------------------------------------------------------------------------
  // Storage
  // -------------------------------------------------------------------------------------------

  registerSettings() {
    const reg = (key, scope, onChange) => game.settings.register(NS, key, {
      scope, config: false, type: Object, default: key === KEYS.SECRETS ? { defs: {}, runs: {} } : {}, onChange,
    });
    reg(KEYS.LIBRARY, "world", () => Puzzles.notify("library"));
    reg(KEYS.RUNS, "world", () => Puzzles.notify("runs"));
    reg(KEYS.SECRETS, "client");
  },

  library() { return readSetting(KEYS.LIBRARY, {}); },
  runs() { return readSetting(KEYS.RUNS, {}); },
  run(runId) { return Puzzles.runs()[runId] ?? null; },
  definition(defId) { const d = Puzzles.library()[defId]; return d ? M.normalizeDefinition(d) : null; },

  /** The GM's secrets ({ defs: {defId: …}, runs: {runId: …} }) — empty on a player's screen. */
  secrets() {
    if (!isGM()) return { defs: {}, runs: {} };
    const s = readSetting(KEYS.SECRETS, {});
    return { defs: s.defs ?? {}, runs: s.runs ?? {} };
  },
  defSecrets(defId) { return clone(Puzzles.secrets().defs[defId]) ?? {}; },
  async setDefSecrets(defId, value) {
    if (!isGM()) return;
    const s = Puzzles.secrets();
    if (value && Object.keys(value).length) s.defs[defId] = clone(value); else delete s.defs[defId];
    await game.settings.set(NS, KEYS.SECRETS, s);
  },
  ctxFor(run) {
    const s = Puzzles.secrets();
    return { kinds, secrets: { def: s.defs[run?.defId] ?? {}, run: s.runs[run?.id] ?? {} }, now: Date.now() };
  },

  /** Change listeners (windows): fn(what) with what = "library" | "runs". */
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  notify(what) {
    for (const fn of listeners) { try { fn(what); } catch (e) { console.error("[WoD] puzzle listener", e); } }
    Hooks.callAll?.("wodPuzzlesChanged", what);
  },

  // -------------------------------------------------------------------------------------------
  // Library (GM)
  // -------------------------------------------------------------------------------------------

  async saveDefinition(def, secrets) {
    if (!isGM()) return { error: "GmOnly" };
    const d = M.normalizeDefinition(def);
    const lib = Puzzles.library();
    lib[d.id] = d;
    await game.settings.set(NS, KEYS.LIBRARY, lib);
    if (secrets !== undefined) await Puzzles.setDefSecrets(d.id, secrets);
    return { ok: true, def: d };
  },

  async deleteDefinition(defId) {
    if (!isGM()) return { error: "GmOnly" };
    const lib = Puzzles.library();
    delete lib[defId];
    await game.settings.set(NS, KEYS.LIBRARY, lib);
    await Puzzles.setDefSecrets(defId, null);
    return { ok: true };
  },

  async duplicateDefinition(defId) {
    const d = Puzzles.definition(defId);
    if (!d) return { error: "NoPuzzle" };
    const copy = clone(d);
    copy.id = M.makeId("d");
    copy.name = `${d.name} (2)`;
    return Puzzles.saveDefinition(copy, Puzzles.defSecrets(defId));
  },

  /** A definition + its secrets as one JSON object (for export / backup). */
  exportDefinition(defId) {
    const d = Puzzles.definition(defId);
    return d ? { wodPuzzle: 1, definition: d, secrets: Puzzles.defSecrets(defId) } : null;
  },

  async importDefinition(data) {
    const def = data?.definition ?? data;
    if (!def || typeof def !== "object" || !Array.isArray(def.pieces)) return { error: "BadImport" };
    const copy = clone(def);
    if (Puzzles.library()[copy.id]) copy.id = M.makeId("d");
    return Puzzles.saveDefinition(copy, data?.secrets ?? {});
  },

  // -------------------------------------------------------------------------------------------
  // Runs (GM)
  // -------------------------------------------------------------------------------------------

  /** Serialised read-modify-write of the runs setting (GM only). fn(runs, secrets) mutates in place. */
  async mutate(fn) {
    if (!isGM()) return { error: "GmOnly" };
    let result;
    chain = chain.then(async () => {
      const runs = Puzzles.runs();
      const secrets = Puzzles.secrets();
      result = await fn(runs, secrets);
      if (result?.error) return;
      await game.settings.set(NS, KEYS.RUNS, runs);
      if (result?.secretsChanged) await game.settings.set(NS, KEYS.SECRETS, secrets);
    }).catch((e) => { console.error("[WoD] puzzle update failed", e); result = { error: "Failed" }; });
    await chain;
    return result ?? { ok: true };
  },

  /** Open a puzzle for some players. Closed runs are dropped from the setting. */
  async start(defId, audience) {
    const def = Puzzles.definition(defId);
    if (!def) return { error: "NoPuzzle" };
    return Puzzles.mutate((runs, secrets) => {
      for (const [id, r] of Object.entries(runs)) if (r.status !== "open") { delete runs[id]; delete secrets.runs[id]; }
      const ctx = { kinds, secrets: { def: secrets.defs[defId] ?? {}, run: {} }, now: Date.now() };
      const run = M.startRun(def, audience, ctx);
      runs[run.id] = run;
      secrets.runs[run.id] = ctx.secrets.run;
      return { ok: true, run, secretsChanged: true };
    });
  },

  /** Run a pure engine change on one run and save it. */
  async change(runId, op) {
    return Puzzles.mutate((runs, secrets) => {
      const run = runs[runId];
      if (!run) return { error: "NoRun" };
      const ctx = { kinds, secrets: { def: secrets.defs[run.defId] ?? {}, run: secrets.runs[run.id] ?? (secrets.runs[run.id] = {}) }, now: Date.now() };
      const res = op(run, ctx);
      if (res?.error) return res;
      runs[runId] = res.run;
      return { ok: true, run: res.run, request: res.request, secretsChanged: true };
    });
  },

  setLook: (runId, pieceId, lookId, opts) => Puzzles.change(runId, (r) => M.setLook(r, pieceId, lookId, opts)),
  setHidden: (runId, pieceId, hidden, opts) => Puzzles.change(runId, (r) => M.setHidden(r, pieceId, hidden, opts)),
  setPieceLocked: (runId, pieceId, locked) => Puzzles.change(runId, (r) => M.setPieceLocked(r, pieceId, locked)),
  setPieceText: (runId, pieceId, text) => Puzzles.change(runId, (r) => M.setPieceText(r, pieceId, text)),
  setLocked: (runId, locked) => Puzzles.change(runId, (r) => M.setRunLocked(r, locked)),
  narrate: (runId, text, to) => Puzzles.change(runId, (r, ctx) => M.narrate(r, text, to, ctx)),
  setAudience: (runId, audience) => Puzzles.change(runId, (r) => M.setAudience(r, audience)),
  approve: (runId, requestId) => Puzzles.change(runId, (r, ctx) => M.approveRequest(r, requestId, ctx)),
  reject: (runId, requestId) => Puzzles.change(runId, (r, ctx) => M.rejectRequest(r, requestId, ctx)),
  reveal: (runId) => Puzzles.change(runId, (r, ctx) => M.reveal(r, ctx)),
  kindAction: (runId, name, args) => Puzzles.change(runId, (r, ctx) => M.kindAction(r, name, args, ctx)),
  close: (runId) => Puzzles.change(runId, (r) => M.closeRun(r)),

  async reset(runId) {
    const run = Puzzles.run(runId);
    const def = run && Puzzles.definition(run.defId);
    if (!def) return { error: "NoPuzzle" };
    return Puzzles.change(runId, (r, ctx) => {
      for (const k of Object.keys(ctx.secrets.run)) delete ctx.secrets.run[k];
      return { run: M.resetRun(r, def, ctx) };
    });
  },

  // -------------------------------------------------------------------------------------------
  // Player input
  // -------------------------------------------------------------------------------------------

  /**
   * A click / code entry from this screen. A player's goes through their own User flag to the GM;
   * the GM's own clicks don't count as player input (the GM uses the controls).
   */
  async act(runId, pieceId, kind = "click", value = null) {
    if (isGM()) return { error: "GmUsesControls" };
    const input = { runId, pieceId, kind, value, nonce: M.makeId("i") };
    await game.user.update({ [`flags.${NS}.${INPUT_FLAG}`]: input });
    return { ok: true, sent: true };
  },

  /** The referee applies one player's input. Public so the hook (and tests) go through it. */
  async receiveInput(userId, input) {
    if (!isReferee() || !input?.runId) return { error: "NotReferee" };
    const user = game.users?.get?.(userId) ?? { id: userId, isGM: false, name: userId };
    const res = await Puzzles.change(input.runId, (run, ctx) =>
      M.applyInput(run, { userId, pieceId: input.pieceId, kind: input.kind, value: input.value }, { ...ctx, user: { id: user.id, isGM: false } }));
    if (res?.request?.final) ui.notifications?.info?.(t("RequestArrived", { name: user.name ?? userId }));
    return res;
  },

  /** What this screen's window shows for a run. */
  view(runId, { seeAs = null } = {}) {
    const run = Puzzles.run(runId);
    if (!run) return null;
    const s = Puzzles.secrets();
    return M.viewFor(run, game.user, { seeAs, kinds, secrets: { def: s.defs[run.defId] ?? {}, run: s.runs[run.id] ?? {} } });
  },

  openRunsForMe() { return M.runsForUser(Puzzles.runs(), game.user); },

  // -------------------------------------------------------------------------------------------
  // Hooks
  // -------------------------------------------------------------------------------------------

  registerHooks() {
    Puzzles.registerSettings();
    Hooks.on("updateUser", (user, changed) => {
      const diff = changed?.flags?.[NS]?.[INPUT_FLAG];
      if (!diff || user?.isGM) return undefined;
      // `changed` is a diff: a repeat click on the same piece only changes the nonce, so read
      // the whole flag from the (already updated) user.
      const input = { ...(user?.flags?.[NS]?.[INPUT_FLAG] ?? {}), ...diff };
      return Puzzles.receiveInput(user.id, input);
    });
  },
};
