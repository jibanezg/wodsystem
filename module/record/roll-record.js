/**
 * Roll Record (Epic 16, PROP-013) — every roll and combat interaction, stored automatically.
 *
 *  - Anything can add an event: `RollRecord.roll({...})` for a dice roll (WodDicePool does it for
 *    every roll), `RollRecord.log(category, event, data)` for everything else (it replaced the
 *    old CombatTrace).
 *  - The GM's screen keeps the record. A player's own rolls (sheet rolls, rolls made on their
 *    screen) travel to it through the player's User flag (`flags.wodsystem.recordOutbox`) —
 *    players may always update their own User (ADR-024 style, no sockets). Sheet rolls also carry
 *    their record on the chat message, so they are never lost when no GM is connected.
 *  - The GM's screen saves new events every few seconds (and at each round end) as small files
 *    that are never rewritten: `worlds/<world>/roll-record/<day>/<time>-<n>.txt`, one JSON event
 *    per line.
 *  - When an encounter ends, the GM's screen adds every file not yet in the database to
 *    `worlds/<world>/roll-record/roll-record.sqlite.glb` (SQLite; Foundry only accepts certain
 *    file types, ".glb" is one it allows to overwrite). No prompt, no download.
 *
 * Who rolled: the player who declared the action (combat), else a player who owns the
 * character, else whoever's screen rolled it.
 */
import { newSteps, explain, stepsLine } from "./roll-steps.js";
import { importFiles, ensureSchema } from "./roll-db.js";

const NS = "wodsystem";
export const OUTBOX_FLAG = "recordOutbox";
export const RECORD_DIR = "roll-record";
export const DB_FILE = "roll-record.sqlite.glb";
const MAX_RECENT = 500;
const SAVE_DELAY_MS = 8000;
const SEND_DELAY_MS = 1500;

let recent = [];
let pending = [];     // GM: events not yet saved to a file
let outbox = [];      // player: events not yet sent to the GM
let seen = new Set(); // ids already taken (dedupe: outbox + chat message + own)
let scopes = [];
let saveTimer = null;
let sendTimer = null;
let chain = Promise.resolve();
let fileSeq = 0;
const madeDirs = new Set();

const isGM = () => game.user?.isGM === true;
const two = (n) => String(n).padStart(2, "0");
export const dayOf = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
const makeId = () => `${Date.now().toString(36)}-${(game.user?.id ?? "x").slice(0, 6)}-${Math.random().toString(36).slice(2, 10)}`;

/** JSON-safe copy of anything a caller hands us (documents become {id, name}). */
export function safe(value, depth = 0, stack = new Set()) {
  if (value === null || value === undefined) return value ?? null;
  const t = typeof value;
  if (t === "string" || t === "boolean") return value;
  if (t === "number") return Number.isFinite(value) ? value : null;
  if (t === "function" || t === "symbol" || t === "bigint") return undefined;
  if (stack.has(value) || depth > 6) return "[…]";
  if (value.documentName || value.constructor?.documentName) return { id: value.id ?? null, name: value.name ?? null, type: value.documentName ?? value.constructor?.documentName };
  stack.add(value);
  try {
    if (value instanceof Map) return safe(Object.fromEntries(value), depth + 1, stack);
    if (value instanceof Set) return safe([...value], depth + 1, stack);
    if (Array.isArray(value)) return value.slice(0, 200).map((v) => safe(v, depth + 1, stack) ?? null);
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k.startsWith("_") && k !== "_id") continue;
      const s = safe(v, depth + 1, stack);
      if (s !== undefined) out[k] = s;
    }
    return out;
  } finally {
    stack.delete(value);
  }
}

/** The player a character belongs to (first non-GM owner), else null. */
function ownerOf(actor) {
  if (!actor || !game.users) return null;
  const users = game.users.contents ?? [...(game.users.values?.() ?? [])];
  return users.find((u) => !u.isGM && actor.testUserPermission?.(u, "OWNER")) ?? null;
}

function nameOfUser(id) { return game.users?.get?.(id)?.name ?? null; }

function settingOn() {
  try { return game.settings.get(NS, "recordRolls") !== false; } catch { return true; }
}

const FP = () => foundry.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
const route = (p) => (foundry.utils?.getRoute ? foundry.utils.getRoute(p) : `/${p}`);
const worldDir = () => `worlds/${game.world?.id ?? "world"}/${RECORD_DIR}`;

export const RollRecord = {
  OUTBOX_FLAG,

  get enabled() { return settingOn(); },

  /** Context (combat, declaration, who declared it…) for everything recorded inside `fn`. */
  async scope(meta, fn) {
    const entry = Object.fromEntries(Object.entries(meta ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== ""));
    scopes.push(entry);
    try { return await fn(); } finally {
      const i = scopes.lastIndexOf(entry);
      if (i >= 0) scopes.splice(i, 1);
    }
  },

  currentScope() { return Object.assign({}, ...scopes); },

  /** A combat / system event (what CombatTrace.log used to be). */
  log(cat, type, data = {}) {
    return RollRecord.add({
      kind: "event", cat, type,
      actorName: data?.actorName ?? data?.actor ?? undefined,
      actorId: data?.actorId ?? undefined,
      targetName: data?.targetName ?? undefined,
      data: safe(data),
    });
  },

  /**
   * A dice roll. Pass what was asked for (pool / difficulty), what was rolled (final…), the steps
   * that built them and the dice. Returns the stored event.
   */
  roll(info = {}) {
    const steps = newSteps(info.steps);
    explain(steps, "pool", info.finalPool ?? info.pool, "rolled");
    explain(steps, "difficulty", info.finalDifficulty ?? info.difficulty, "rolled");
    const actor = info.actor ?? null;
    return RollRecord.add({
      kind: "roll", cat: "roll", type: info.rollType ?? "roll",
      label: info.label ?? info.rollType ?? "Roll",
      actorId: actor?.id ?? info.actorId, actorName: actor?.name ?? info.actorName, tokenId: info.tokenId,
      _actor: actor,
      targetId: info.target?.id ?? info.targetId, targetName: info.target?.name ?? info.targetName,
      weapon: info.weapon, action: info.action, maneuver: info.maneuver,
      pool: info.pool, difficulty: info.difficulty,
      finalPool: info.finalPool ?? info.pool, finalDifficulty: info.finalDifficulty ?? info.difficulty,
      specialty: !!info.specialty,
      dice: (info.dice ?? []).map((d) => (typeof d === "object" ? d.value : d)),
      successes: info.successes, ones: info.ones, botch: !!info.botch, willpower: info.willpower ?? 0,
      steps,
      stepsLine: { pool: stepsLine(steps, "pool"), difficulty: stepsLine(steps, "difficulty") },
      data: info.data ? safe(info.data) : undefined,
    });
  },

  /** Store one event (fills in time, who, combat, scope). */
  add(evt) {
    if (!settingOn()) return null;
    const ts = Date.now();
    const sc = RollRecord.currentScope();
    const actor = evt._actor ?? null;
    delete evt._actor;
    // The declaring player owns the rolls of their own character; a roll by someone else inside
    // the same action (the target's defense or soak) belongs to that character's player.
    const evActorId = evt.actorId ?? actor?.id ?? null;
    const sameActor = !evActorId || !sc.actorId || evActorId === sc.actorId;
    const useScopeUser = !!sc.userId && sameActor;
    const owner = useScopeUser ? null : ownerOf(actor ?? game.actors?.get?.(evActorId ?? sc.actorId));
    const userId = useScopeUser ? sc.userId : (owner?.id ?? game.user?.id ?? null);
    const combat = game.combat ?? null;
    const e = {
      id: makeId(),
      ts, at: new Date(ts).toISOString(), day: dayOf(ts), world: game.world?.id ?? null,
      recordedBy: game.user?.id ?? null,
      combatId: sc.combatId ?? combat?.id ?? null,
      round: sc.round ?? combat?.round ?? null,
      turn: sc.turn ?? combat?.turn ?? null,
      declarationId: sc.declarationId ?? null,
      action: sc.action ?? null, maneuver: sc.maneuver ?? null, weapon: sc.weapon ?? null,
      actorId: sc.actorId ?? null, actorName: sc.actorName ?? null,
      targetId: sc.targetId ?? null, targetName: sc.targetName ?? null,
      ...Object.fromEntries(Object.entries(evt).filter(([, v]) => v !== undefined)),
      userId,
      userName: (useScopeUser ? sc.userName : owner?.name) ?? nameOfUser(userId) ?? game.user?.name ?? null,
    };
    RollRecord.take(e);
    return e;
  },

  /** Take an event into this screen's record (own, or arrived from a player). */
  take(e) {
    if (!e?.id || seen.has(e.id)) return false;
    seen.add(e.id);
    recent.push(e);
    if (recent.length > MAX_RECENT) recent.splice(0, recent.length - MAX_RECENT);
    if (isGM()) { pending.push(e); RollRecord.scheduleSave(); }
    else { outbox.push(e); RollRecord.scheduleSend(); }
    return true;
  },

  /** The last events on this screen (newest last) — for a quick look in the console. */
  get entries() { return [...recent]; },
  recent(n = 20) {
    const rows = recent.slice(-n).map((e) => ({
      at: e.at.slice(11, 19), who: e.userName, actor: e.actorName, what: e.kind === "roll" ? e.label : `${e.cat}/${e.type}`,
      pool: e.finalPool, diff: e.finalDifficulty, succ: e.successes, difficultySteps: e.stepsLine?.difficulty,
    }));
    console.table?.(rows);
    return rows;
  },
  clear() { recent = []; },

  // --- players → GM ---------------------------------------------------------------------------

  scheduleSend() {
    if (sendTimer) return;
    sendTimer = setTimeout(() => { sendTimer = null; RollRecord.send(); }, SEND_DELAY_MS);
  },

  async send() {
    if (isGM() || !outbox.length || !game.user?.update) return;
    const events = outbox.splice(0, 50);
    try {
      await game.user.update({ [`flags.${NS}.${OUTBOX_FLAG}`]: { nonce: makeId(), events } });
    } catch (err) {
      outbox.unshift(...events);
      console.warn("[WoD] roll record: could not send to the GM", err);
    }
    if (outbox.length) RollRecord.scheduleSend();
  },

  /** GM: events that arrived from a player's screen or chat message. */
  receive(events) {
    if (!isGM()) return 0;
    let n = 0;
    for (const e of Array.isArray(events) ? events : []) if (e?.id && RollRecord.take(e)) n += 1;
    return n;
  },

  // --- GM: files ------------------------------------------------------------------------------

  scheduleSave() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => { saveTimer = null; RollRecord.save(); }, SAVE_DELAY_MS);
  },

  /** Save pending events as new files (one per day touched). Never rewrites a file. */
  save() {
    chain = chain.then(async () => {
      if (!isGM() || !pending.length) return;
      const batch = pending.splice(0, pending.length);
      const byDay = new Map();
      for (const e of batch) {
        if (!byDay.has(e.day)) byDay.set(e.day, []);
        byDay.get(e.day).push(e);
      }
      for (const [day, events] of byDay) {
        const ok = await RollRecord.io.writeChunk(day, events.map((e) => JSON.stringify(e)).join("\n") + "\n");
        if (!ok) pending.unshift(...events); // try again next time
      }
    }).catch((err) => console.error("[WoD] roll record: save failed", err));
    return chain;
  },

  /** GM: save, then add every new file to the database. Silent. */
  async storeInDatabase() {
    if (!isGM()) return null;
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    await RollRecord.save();
    let result = null;
    chain = chain.then(async () => { result = await RollRecord.io.syncDatabase(); })
      .catch((err) => console.error("[WoD] roll record: database update failed", err));
    await chain;
    return result;
  },

  // --- Foundry I/O (replaceable in tests) -----------------------------------------------------

  io: {
    async ensureDir(path) {
      if (madeDirs.has(path)) return;
      const parts = path.split("/");
      for (let i = 1; i <= parts.length; i++) {
        const p = parts.slice(0, i).join("/");
        if (madeDirs.has(p) || i <= 2) { madeDirs.add(p); continue; } // "worlds", "worlds/<id>" exist
        try { await FP().createDirectory("data", p, {}); } catch { /* already there */ }
        madeDirs.add(p);
      }
    },

    async writeChunk(day, text) {
      const dir = `${worldDir()}/${day}`;
      await RollRecord.io.ensureDir(dir);
      const d = new Date();
      fileSeq += 1;
      const name = `${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}-${String(fileSeq).padStart(4, "0")}-${Math.random().toString(36).slice(2, 6)}.txt`;
      const res = await FP().upload("data", dir, new File([text], name, { type: "text/plain" }), {}, { notify: false });
      return !!res;
    },

    async listChunks() {
      const root = worldDir();
      const out = [];
      let top;
      try { top = await FP().browse("data", root); } catch { return out; }
      for (const dir of top?.dirs ?? []) {
        let listing;
        try { listing = await FP().browse("data", dir, { extensions: [".txt"] }); } catch { continue; }
        for (const f of listing?.files ?? []) if (f.endsWith(".txt")) out.push(decodeURIComponent(f));
      }
      return out.sort();
    },

    async readText(path) {
      const r = await fetch(`${route(path)}?t=${Date.now()}`, { cache: "no-store" });
      return r.ok ? r.text() : "";
    },

    async loadSql() {
      if (!globalThis.initSqlJs) {
        await new Promise((resolve, reject) => {
          const s = document.createElement("script");
          s.src = route("systems/wodsystem/lib/sql.js/sql-wasm.js");
          s.onload = resolve;
          s.onerror = () => reject(new Error("could not load sql.js"));
          document.head.appendChild(s);
        });
      }
      return globalThis.initSqlJs({ locateFile: (f) => route(`systems/wodsystem/lib/sql.js/${f}`) });
    },

    async readDb() {
      const r = await fetch(`${route(`${worldDir()}/${DB_FILE}`)}?t=${Date.now()}`, { cache: "no-store" });
      return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
    },

    async writeDb(bytes) {
      await RollRecord.io.ensureDir(worldDir());
      const res = await FP().upload("data", worldDir(), new File([bytes], DB_FILE, { type: "model/gltf-binary" }), {}, { notify: false });
      return !!res;
    },

    /** Open the database, add the new files, save it back. */
    async syncDatabase() {
      return syncDatabase(await RollRecord.io.loadSql(), RollRecord.io);
    },
  },

  // --- hooks ----------------------------------------------------------------------------------

  registerHooks() {
    // A player's batch arrives on the GM's screen
    Hooks.on("updateUser", (user, changed) => {
      if (!isGM() || user?.isGM) return;
      if (!changed?.flags?.[NS]?.[OUTBOX_FLAG]) return;
      RollRecord.receive(user.flags?.[NS]?.[OUTBOX_FLAG]?.events ?? changed.flags[NS][OUTBOX_FLAG].events);
    });
    // A player's sheet roll carries its record on the chat message (also when no GM was online)
    Hooks.on("createChatMessage", (message) => {
      const rec = message?.flags?.[NS]?.record;
      if (rec && isGM()) RollRecord.receive([rec]);
    });
    // Each round end: save what's pending
    Hooks.on("updateCombat", (combat, changed) => {
      if (isGM() && changed && "round" in changed) RollRecord.save();
    });
    // The encounter ends: everything goes into the database
    Hooks.on("deleteCombat", () => { if (isGM()) RollRecord.storeInDatabase(); });
    // GM logs in: pick up sheet rolls players made while no GM was connected
    Hooks.once("ready", () => {
      if (!isGM()) return;
      RollRecord.catchUpFromChat();
    });
    // Leaving: send / save what we can
    globalThis.addEventListener?.("beforeunload", () => { RollRecord.send(); RollRecord.save(); });
  },

  /** GM: records on chat messages newer than the last time this was done. */
  catchUpFromChat() {
    let since = 0;
    try { since = Number(game.settings.get(NS, "recordChatScan")) || 0; } catch { /* not registered */ }
    let newest = since;
    for (const m of game.messages?.contents ?? []) {
      const rec = m.flags?.[NS]?.record;
      if (!rec?.ts || rec.ts <= since) continue;
      RollRecord.receive([rec]);
      newest = Math.max(newest, rec.ts);
    }
    if (newest > since) { try { game.settings.set(NS, "recordChatScan", newest); } catch { /* not registered */ } }
  },

  registerSettings() {
    game.settings.register(NS, "recordChatScan", { scope: "client", config: false, type: Number, default: 0 });
  },

  /** Tests only: forget everything. */
  _reset() {
    recent = []; pending = []; outbox = []; seen = new Set(); scopes = [];
    if (saveTimer) clearTimeout(saveTimer);
    if (sendTimer) clearTimeout(sendTimer);
    saveTimer = null; sendTimer = null; chain = Promise.resolve(); fileSeq = 0; madeDirs.clear();
  },
  _pending() { return [...pending]; },
  _outbox() { return [...outbox]; },
};

/**
 * Open (or create) the database, import every record file not yet in it, save it.
 * @param {object} SQL  the sql.js module
 * @param {{listChunks, readText, readDb, writeDb}} io
 * @returns {Promise<{added: number, files: number}>}
 */
export async function syncDatabase(SQL, io) {
  const bytes = await io.readDb();
  const db = bytes?.length ? new SQL.Database(bytes) : new SQL.Database();
  try {
    ensureSchema(db);
    const done = new Set((db.exec("SELECT name FROM imported_files")[0]?.values ?? []).map((v) => v[0]));
    const files = [];
    for (const path of await io.listChunks()) {
      const name = path.split("/").slice(-2).join("/"); // "<day>/<file>"
      if (done.has(name)) continue; // chunk files never change once written
      files.push({ name, text: await io.readText(path) });
    }
    const res = importFiles(db, files);
    if (res.files > 0 || !bytes?.length) await io.writeDb(db.export());
    return res;
  } finally {
    db.close();
  }
}
