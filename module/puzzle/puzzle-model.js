/**
 * Puzzle Table — the pure engine (STORY-15.1, PROP-012). No Foundry globals in here.
 *
 * A puzzle DEFINITION (the GM's library entry) is a board with pieces. Starting it makes a RUN
 * (the live copy every screen reads). Everything that changes a run is a function here that
 * takes a run and returns a new run; the GM's screen is the only one that calls them and saves.
 *
 * SECRETS (the solution, code answers, a kind's hidden choice) never sit in a definition or a
 * run: they are passed in from the GM's own computer (`ctx.secrets`) and only used there.
 */

export const PIECE_TYPES = ["picture", "text", "button", "code", "narration"];
export const MODES = { PARTIAL: "partial", FINAL: "final" };
export const REACTIONS = ["none", "cycle", "set", "check"];

let _idCounter = 0;
export function makeId(prefix = "p") {
  _idCounter = (_idCounter + 1) % 1e6;
  return `${prefix}${Date.now().toString(36)}${_idCounter.toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
}

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const asArray = (v) => (Array.isArray(v) ? v : []);
const clamp = (n, lo, hi, d) => { const x = Number(n); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };

// ---------------------------------------------------------------------------------------------
// Definitions
// ---------------------------------------------------------------------------------------------

export function newLook(over = {}) {
  return { id: over.id ?? makeId("l"), name: "", img: "", color: "", glow: false, label: "", inert: false, ...over };
}

/** A fresh piece of a type, with sensible defaults for that type. */
export function newPiece(type = "button", over = {}) {
  const base = {
    id: over.id ?? makeId("p"),
    type: PIECE_TYPES.includes(type) ? type : "button",
    name: "",
    x: 40, y: 40, w: 20, h: 12,
    text: "",
    img: "",
    looks: [],
    look: null,
    hidden: false,
    visibleTo: "all",     // all | gm | users
    users: [],
    clickable: type === "button" || type === "code" ? "all" : "none", // none | all | users
    clickUsers: [],
    playerLooks: {},      // userId → lookId, set at build time ("each sees something different")
    action: { mode: MODES.PARTIAL, reaction: type === "code" ? "check" : "none", setLook: null, correctLook: null, wrongLook: null, auto: true },
  };
  if (type === "button" && !over.looks) {
    const off = newLook({ name: "Off" });
    const on = newLook({ name: "On", color: "#3c9a4c", glow: true });
    base.looks = [off, on];
    base.look = off.id;
  }
  if (type === "button") base.action.reaction = "cycle";
  if (type === "narration") Object.assign(base, { x: 5, y: 70, w: 90, h: 25 });
  if (type === "text") base.text = "Text";
  const piece = { ...base, ...clone(over) };
  piece.action = { ...base.action, ...(over.action ?? {}) };
  return normalizePiece(piece);
}

export function normalizePiece(p) {
  const piece = { ...p };
  piece.x = clamp(piece.x, 0, 100, 0);
  piece.y = clamp(piece.y, 0, 100, 0);
  piece.w = clamp(piece.w, 1, 100, 10);
  piece.h = clamp(piece.h, 1, 100, 10);
  piece.looks = asArray(piece.looks).map((l) => newLook(l));
  if (piece.look && !piece.looks.some((l) => l.id === piece.look)) piece.look = null;
  if (!piece.look && piece.looks.length) piece.look = piece.looks[0].id;
  piece.users = asArray(piece.users);
  piece.clickUsers = asArray(piece.clickUsers);
  piece.playerLooks = { ...(piece.playerLooks ?? {}) };
  piece.action = { mode: MODES.PARTIAL, reaction: "none", setLook: null, correctLook: null, wrongLook: null, auto: true, ...(piece.action ?? {}) };
  if (!Object.values(MODES).includes(piece.action.mode)) piece.action.mode = MODES.PARTIAL;
  if (!REACTIONS.includes(piece.action.reaction)) piece.action.reaction = "none";
  return piece;
}

/** A blank definition (or one cleaned up from saved / imported data). */
export function normalizeDefinition(def = {}) {
  const d = clone(def) ?? {};
  return {
    id: d.id ?? makeId("d"),
    name: d.name || "New puzzle",
    kind: d.kind || "manual",
    kindConfig: { ...(d.kindConfig ?? {}) },
    board: {
      img: d.board?.img ?? "",
      color: d.board?.color ?? "#1b1b1f",
      width: clamp(d.board?.width, 200, 3000, 800),
      height: clamp(d.board?.height, 150, 3000, 500),
    },
    pieces: asArray(d.pieces).map(normalizePiece),
    // Prepared narration lines; `onStart` ones are sent when the puzzle opens.
    lines: asArray(d.lines).map((l) => ({ id: l.id ?? makeId("n"), label: l.label ?? "", text: l.text ?? "", onStart: !!l.onStart })),
    notes: d.notes ?? "", // GM-facing description (not secret, just not shown to players)
  };
}

// ---------------------------------------------------------------------------------------------
// Kinds (puzzles with built-in rules). The registry is passed in as ctx.kinds.
// ---------------------------------------------------------------------------------------------

/** The do-nothing kind: everything is manual / per-piece reactions. */
export const MANUAL_KIND = Object.freeze({ id: "manual", label: "WODSYSTEM.Puzzle.KindManual" });

export function makeKindRegistry(list = []) {
  const map = new Map([[MANUAL_KIND.id, MANUAL_KIND]]);
  for (const k of list) map.set(k.id, k);
  return map;
}

const kindOf = (run, ctx) => ctx?.kinds?.get?.(run.kind) ?? MANUAL_KIND;

// ---------------------------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------------------------

/**
 * Start a run from a definition.
 * @param {object} def        a definition
 * @param {string[]} audience user ids who get the window
 * @param {object} ctx        { kinds, secrets: { def, run }, rng, now, runId }
 *   ctx.secrets.def = this definition's secrets (GM computer); the kind may write ctx.secrets.run.
 */
export function startRun(def, audience, ctx = {}) {
  const d = normalizeDefinition(def);
  const now = ctx.now ?? Date.now();
  const run = {
    id: ctx.runId ?? makeId("r"),
    defId: d.id,
    name: d.name,
    kind: d.kind,
    kindConfig: clone(d.kindConfig),
    board: clone(d.board),
    audience: [...new Set(asArray(audience))],
    status: "open",
    locked: false,
    pieces: d.pieces.map((p) => ({ ...clone(p), hiddenFor: [], shownFor: [], locked: false, value: "" })),
    lines: clone(d.lines),
    narration: [],
    log: [],
    requests: [],
    kindState: {},
    outcome: null,
    revealed: false,
    seq: 0,
    startedAt: now,
  };
  for (const l of run.lines) if (l.onStart) pushNarration(run, l.text, null, now);
  kindOf(run, ctx).onStart?.(run, ctx);
  return run;
}

/** Restart a run in place (same id and audience), from its definition. */
export function resetRun(run, def, ctx = {}) {
  return startRun(def, run.audience, { ...ctx, runId: run.id });
}

const findPiece = (run, id) => run.pieces.find((p) => p.id === id) ?? null;

export function lookOf(piece, id) {
  return piece?.looks?.find((l) => l.id === id) ?? null;
}

/** The look id a user sees for a piece (per-player override first). */
export function effectiveLookId(piece, userId) {
  return (userId && piece.playerLooks?.[userId]) || piece.look || null;
}

/** Can this user see this piece at all? (GM sees everything.) */
export function isVisibleTo(piece, user) {
  if (!piece) return false;
  if (user?.isGM) return true;
  const uid = user?.id;
  if (piece.visibleTo === "gm") return false;
  if (piece.visibleTo === "users" && !piece.users.includes(uid)) return false;
  if (asArray(piece.hiddenFor).includes(uid)) return false;
  if (piece.hidden && !asArray(piece.shownFor).includes(uid)) return false;
  return true;
}

function pendingFor(run, pieceId) {
  return run.requests.find((r) => r.pieceId === pieceId && r.status === "pending") ?? null;
}

/** Can this user click this piece right now? Players only — the GM drives through the controls. */
export function isClickableBy(run, piece, user, ctx = {}) {
  if (!run || run.status !== "open" || run.locked || !piece || piece.locked) return false;
  if (!user || user.isGM) return false;
  if (!run.audience.includes(user.id)) return false;
  if (!isVisibleTo(piece, user)) return false;
  if (piece.clickable === "none") return false;
  if (piece.clickable === "users" && !piece.clickUsers.includes(user.id)) return false;
  if (lookOf(piece, effectiveLookId(piece, user.id))?.inert) return false;
  if (pendingFor(run, piece.id)) return false;
  const k = kindOf(run, ctx);
  if (k.isClickable && k.isClickable(run, piece, user, ctx) === false) return false;
  return true;
}

export function pushNarration(run, text, to = null, now = Date.now()) {
  const t = String(text ?? "").trim();
  if (!t) return run;
  run.narration.push({ id: makeId("m"), text: t, to: to && to.length ? [...to] : null, at: now });
  if (run.narration.length > 200) run.narration.splice(0, run.narration.length - 200);
  return run;
}

function log(run, entry, now) {
  run.seq += 1;
  run.log.push({ seq: run.seq, at: now ?? Date.now(), ...entry });
  if (run.log.length > 300) run.log.splice(0, run.log.length - 300);
}

function cycleLook(piece) {
  if (!piece.looks.length) return;
  const i = piece.looks.findIndex((l) => l.id === piece.look);
  piece.look = piece.looks[(i + 1) % piece.looks.length].id;
}

const norm = (s) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/** Apply a piece's own reaction (or the kind's rules) to an input that is cleared to execute. */
function execute(run, piece, input, ctx) {
  const now = ctx.now ?? Date.now();
  if (input.kind === "submit") piece.value = String(input.value ?? "");
  const k = kindOf(run, ctx);
  if (k.onInput && k.onInput(run, piece, input, ctx) === true) return;
  const a = piece.action;
  switch (a.reaction) {
    case "cycle": cycleLook(piece); break;
    case "set": if (lookOf(piece, a.setLook)) piece.look = a.setLook; break;
    case "check": {
      const answer = ctx.secrets?.def?.answers?.[piece.id];
      if (answer === undefined || answer === null || answer === "") { log(run, { type: "check", pieceId: piece.id, userId: input.userId, result: "no-answer" }, now); break; }
      const ok = norm(piece.value) === norm(answer);
      const target = ok ? a.correctLook : a.wrongLook;
      if (lookOf(piece, target)) piece.look = target;
      log(run, { type: "check", pieceId: piece.id, userId: input.userId, result: ok ? "correct" : "wrong", value: piece.value }, now);
      break;
    }
    default: break;
  }
}

/**
 * A player's input (click / code submit). Partial actions run at once (subject to `auto`),
 * final actions become a request to the GM.
 * @returns {{ run, error?: string, request?: object }}
 */
export function applyInput(srcRun, input, ctx = {}) {
  const run = clone(srcRun);
  const now = ctx.now ?? Date.now();
  const user = ctx.user ?? { id: input.userId, isGM: false };
  const piece = findPiece(run, input.pieceId);
  if (!piece) return { run: srcRun, error: "NoPiece" };
  if (!isClickableBy(run, piece, user, ctx)) return { run: srcRun, error: "NotAllowed" };
  if (input.kind === "submit" && piece.type !== "code") return { run: srcRun, error: "NotAllowed" };
  log(run, { type: input.kind ?? "click", pieceId: piece.id, userId: user.id, value: input.value ?? null }, now);

  const kind = kindOf(run, ctx);
  const mode = kind.modeOf?.(run, piece, input, ctx) ?? piece.action.mode;
  const needsGm = mode === MODES.FINAL || piece.action.auto === false;
  if (needsGm) {
    if (input.kind === "submit") piece.value = String(input.value ?? "");
    const request = { id: makeId("q"), pieceId: piece.id, userId: user.id, input: { ...input, userId: user.id }, final: mode === MODES.FINAL, status: "pending", at: now };
    run.requests.push(request);
    return { run, request };
  }
  execute(run, piece, { ...input, userId: user.id }, ctx);
  return { run };
}

/** GM approves a pending request: it executes now. */
export function approveRequest(srcRun, requestId, ctx = {}) {
  const run = clone(srcRun);
  const req = run.requests.find((r) => r.id === requestId && r.status === "pending");
  if (!req) return { run: srcRun, error: "NoRequest" };
  req.status = "approved";
  const piece = findPiece(run, req.pieceId);
  log(run, { type: "approved", pieceId: req.pieceId, userId: req.userId }, ctx.now);
  if (piece) execute(run, piece, req.input, { ...ctx, approved: true });
  return { run };
}

export function rejectRequest(srcRun, requestId, ctx = {}) {
  const run = clone(srcRun);
  const req = run.requests.find((r) => r.id === requestId && r.status === "pending");
  if (!req) return { run: srcRun, error: "NoRequest" };
  req.status = "rejected";
  log(run, { type: "rejected", pieceId: req.pieceId, userId: req.userId }, ctx.now);
  return { run };
}

// ---------------------------------------------------------------------------------------------
// GM changes during play
// ---------------------------------------------------------------------------------------------

function editPiece(srcRun, pieceId, fn) {
  const run = clone(srcRun);
  const piece = findPiece(run, pieceId);
  if (!piece) return { run: srcRun, error: "NoPiece" };
  fn(piece, run);
  return { run };
}

/** Change a piece's look for everyone, or for one player only (`userId`). `lookId` null clears a player's override. */
export function setLook(run, pieceId, lookId, { userId = null } = {}) {
  return editPiece(run, pieceId, (p) => {
    if (userId) {
      if (lookId && lookOf(p, lookId)) p.playerLooks[userId] = lookId;
      else delete p.playerLooks[userId];
    } else if (lookOf(p, lookId)) p.look = lookId;
  });
}

/** Show or hide a piece for everyone, or for one player only. */
export function setHidden(run, pieceId, hidden, { userId = null } = {}) {
  return editPiece(run, pieceId, (p) => {
    const without = (arr, id) => asArray(arr).filter((x) => x !== id);
    if (!userId) {
      p.hidden = !!hidden;
      p.hiddenFor = [];
      p.shownFor = [];
      if (!hidden && p.visibleTo === "gm") p.visibleTo = "all";
      return;
    }
    p.hiddenFor = without(p.hiddenFor, userId);
    p.shownFor = without(p.shownFor, userId);
    if (hidden) p.hiddenFor.push(userId);
    else {
      p.shownFor.push(userId);
      if (p.visibleTo === "gm") { p.visibleTo = "users"; p.users = [userId]; }
      else if (p.visibleTo === "users" && !p.users.includes(userId)) p.users.push(userId);
    }
  });
}

export function setPieceLocked(run, pieceId, locked) {
  return editPiece(run, pieceId, (p) => { p.locked = !!locked; });
}

export function setPieceText(run, pieceId, text) {
  return editPiece(run, pieceId, (p) => { p.text = String(text ?? ""); });
}

export function setRunLocked(srcRun, locked) {
  const run = clone(srcRun);
  run.locked = !!locked;
  return { run };
}

export function narrate(srcRun, text, to = null, ctx = {}) {
  const run = clone(srcRun);
  pushNarration(run, text, to, ctx.now);
  return { run };
}

export function setAudience(srcRun, audience) {
  const run = clone(srcRun);
  run.audience = [...new Set(asArray(audience))];
  return { run };
}

/** Show the solution: solution looks from the GM's secrets, code answers filled in, the kind's own reveal. */
export function reveal(srcRun, ctx = {}) {
  const run = clone(srcRun);
  const s = ctx.secrets?.def ?? {};
  for (const [pid, lid] of Object.entries(s.solutionLooks ?? {})) {
    const p = findPiece(run, pid);
    if (p && lookOf(p, lid)) { p.look = lid; p.playerLooks = {}; }
  }
  for (const [pid, ans] of Object.entries(s.answers ?? {})) {
    const p = findPiece(run, pid);
    if (p && p.type === "code") p.value = String(ans);
  }
  if (s.notes) pushNarration(run, s.notes, null, ctx.now);
  kindOf(run, ctx).onReveal?.(run, ctx);
  run.revealed = true;
  log(run, { type: "revealed" }, ctx.now);
  return { run };
}

export function closeRun(srcRun) {
  const run = clone(srcRun);
  run.status = "closed";
  for (const r of run.requests) if (r.status === "pending") r.status = "rejected";
  return { run };
}

/** A kind's own GM button (e.g. Monty Hall "Purge now"). */
export function kindAction(srcRun, name, args = {}, ctx = {}) {
  const k = kindOf(srcRun, ctx);
  const fn = k.gmActions?.[name]?.run;
  if (!fn) return { run: srcRun, error: "NoAction" };
  const run = clone(srcRun);
  const err = fn(run, args, ctx);
  if (typeof err === "string") return { run: srcRun, error: err };
  log(run, { type: "gm-action", action: name }, ctx.now);
  return { run };
}

// ---------------------------------------------------------------------------------------------
// The view rule: what one user's window shows
// ---------------------------------------------------------------------------------------------

/**
 * @param {object} run
 * @param {object} user  { id, isGM }
 * @param {object} opts  { seeAs: userId (GM previewing a player), secrets, kinds }
 */
export function viewFor(run, user, opts = {}) {
  const isGM = !!user?.isGM;
  const asPlayer = isGM && opts.seeAs ? { id: opts.seeAs, isGM: false } : null;
  const viewer = asPlayer ?? user;
  const secrets = isGM ? opts.secrets ?? {} : {};
  const solutionLooks = secrets.def?.solutionLooks ?? {};
  const k = kindOf(run, opts);
  const gmMarks = isGM && !asPlayer ? (k.gmMarks?.(run, opts) ?? {}) : {};

  const pieces = [];
  for (const p of run.pieces) {
    const visible = isVisibleTo(p, viewer);
    if (!visible && !(isGM && !asPlayer)) continue;
    const lookId = effectiveLookId(p, viewer?.isGM ? null : viewer?.id);
    const look = lookOf(p, lookId);
    const pending = pendingFor(run, p.id);
    pieces.push({
      id: p.id,
      type: p.type,
      name: p.name,
      x: p.x, y: p.y, w: p.w, h: p.h,
      text: look?.label || p.text,
      img: look?.img || p.img || "",
      color: look?.color || "",
      glow: !!look?.glow,
      lookId,
      lookName: look?.name ?? "",
      value: p.value ?? "",
      clickable: isClickableBy(run, p, viewer, opts),
      pending: !!pending,
      // GM-only details
      gm: isGM && !asPlayer ? {
        hidden: p.hidden || p.visibleTo === "gm",
        visibleTo: p.visibleTo,
        users: p.users,
        hiddenFor: p.hiddenFor,
        shownFor: p.shownFor,
        locked: p.locked,
        looks: p.looks.map((l) => ({ id: l.id, name: l.name || l.id })),
        playerLooks: p.playerLooks,
        solution: solutionLooks[p.id] ? (lookOf(p, solutionLooks[p.id])?.name ?? "") : "",
        answer: secrets.def?.answers?.[p.id] ?? "",
        mark: gmMarks[p.id] ?? "",
      } : null,
    });
  }

  const narration = run.narration
    .filter((m) => (isGM && !asPlayer) || !m.to || m.to.includes(viewer?.id))
    .map((m) => ({ id: m.id, text: m.text, private: !!m.to }));

  const out = {
    id: run.id,
    name: run.name,
    kind: run.kind,
    board: run.board,
    status: run.status,
    locked: run.locked,
    revealed: run.revealed,
    outcome: run.outcome,
    pieces,
    narration,
    waiting: run.requests.filter((r) => r.status === "pending" && r.final).length > 0,
    isGM: isGM && !asPlayer,
    seeAs: asPlayer?.id ?? null,
  };
  if (isGM && !asPlayer) {
    out.requests = run.requests.filter((r) => r.status === "pending");
    out.log = run.log.slice(-50);
    out.audience = run.audience;
    out.lines = run.lines;
    out.kindActions = Object.entries(k.gmActions ?? {})
      .filter(([, a]) => !a.available || a.available(run, opts))
      .map(([name, a]) => ({ name, label: a.label ?? name, danger: !!a.danger }));
    out.kindStatus = k.status?.(run, opts) ?? "";
  }
  return out;
}

/** Runs a user should have a window for. */
export function runsForUser(runs, user) {
  return Object.values(runs ?? {}).filter((r) => r.status === "open" && (user?.isGM || r.audience.includes(user?.id)));
}
