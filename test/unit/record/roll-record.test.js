/**
 * Epic 16 (PROP-013) — Roll Record: steps, database, recorder.
 */
import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import initSqlJs from 'sql.js';
import * as S from '../../../module/record/roll-steps.js';
import { ensureSchema, importFiles, insertEvents, runQuery, QUERIES, parseRecordFile, selectRows } from '../../../module/record/roll-db.js';
import { RollRecord, syncDatabase, safe, dayOf, OUTBOX_FLAG } from '../../../module/record/roll-record.js';
import { WodDicePool } from '../../../module/dice/wod-dice-pool.js';

let SQL;
beforeAll(async () => { SQL = await initSqlJs(); });

describe("roll steps", () => {
  it("base, add, set and clamp replay to the number used; zero changes are left out", () => {
    const st = S.newSteps();
    S.stepBase(st, "difficulty", "Shotgun difficulty", 6);
    S.stepAdd(st, "difficulty", "point-blank", -2);
    S.stepAdd(st, "difficulty", "nothing", 0);
    S.stepAdd(st, "difficulty", "flanked", -1);
    expect(S.replay(st, "difficulty")).toBe(3);
    S.stepClamp(st, "difficulty", 3, 3);
    expect(st).toHaveLength(3);
    S.stepAdd(st, "difficulty", "rear", -2);
    S.stepClamp(st, "difficulty", 1, 3, "minimum 3 (M20)");
    expect(S.replay(st, "difficulty")).toBe(3);
    expect(S.stepsLine(st, "difficulty")).toBe("Shotgun difficulty 6 · point-blank −2 · flanked −1 · rear −2 · minimum 3 (M20) → 3 = 3");
  });

  it("explain() flags a number the steps don't account for (and starts a list that has none)", () => {
    const st = S.stepBase(S.newSteps(), "pool", "Dexterity", 4);
    S.explain(st, "pool", 4, "x");
    expect(st).toHaveLength(1);
    S.explain(st, "pool", 9, "somewhere");
    expect(st.at(-1)).toMatchObject({ op: "set", value: 9, unexplained: true });
    const empty = S.explain(S.newSteps(), "difficulty", 7, "Kick (maneuver)");
    expect(empty).toEqual([{ on: "difficulty", op: "base", label: "Kick (maneuver)", value: 7 }]);
  });

  it("newSteps copies — a later change never leaks back into a declaration", () => {
    const decl = [{ on: "pool", op: "base", label: "Dex", value: 3 }];
    const copy = S.newSteps(decl);
    S.stepAdd(copy, "pool", "aim", 1);
    expect(decl).toHaveLength(1);
  });
});

describe("the database", () => {
  const ev = (id, extra = {}) => ({ id, ts: 1000, at: "2026-12-16T20:00:00Z", day: "2026-12-16", kind: "roll", cat: "roll", type: "attack",
    userName: "Ana", actorName: "Raiden", label: "Fire — attack", pool: 8, difficulty: 3, finalPool: 8, finalDifficulty: 3,
    dice: [7, 1, 10], successes: 2, ones: 1, botch: false, steps: [
      { on: "difficulty", op: "base", label: "Shotgun difficulty", value: 6 },
      { on: "difficulty", op: "add", label: "point-blank (1.4 yd)", value: -2 },
      { on: "difficulty", op: "set", label: "unexplained: rolled", value: 3, unexplained: true },
    ], stepsLine: { difficulty: "…" }, ...extra });

  it("stores events once (same id twice = one row) with their steps", () => {
    const db = new SQL.Database();
    ensureSchema(db);
    expect(insertEvents(db, [ev("a"), ev("a"), ev("b", { kind: "event", type: "range-band", steps: [] })])).toBe(2);
    expect(selectRows(db, "SELECT COUNT(*) AS n FROM roll_steps")[0].n).toBe(3);
    expect(selectRows(db, "SELECT dice, unexplained FROM events WHERE id='a'")[0]).toEqual({ dice: "[7,1,10]", unexplained: 1 });
  });

  it("imports files, skipping lines already imported; a torn last line is ignored", () => {
    const db = new SQL.Database();
    const text = [ev("1"), ev("2")].map((e) => JSON.stringify(e)).join("\n") + "\n{\"id\":\"torn";
    expect(parseRecordFile(text)).toHaveLength(2);
    expect(importFiles(db, [{ name: "2026-12-16/a.txt", text }])).toEqual({ added: 2, files: 1 });
    expect(importFiles(db, [{ name: "2026-12-16/a.txt", text }])).toEqual({ added: 0, files: 0 });
    expect(importFiles(db, [{ name: "2026-12-16/b.txt", text: JSON.stringify(ev("3")) + "\n" + JSON.stringify(ev("1")) }]).added).toBe(1);
  });

  it("every ready-made search runs; 'unexplained' and 'pointBlank' find the shot", () => {
    const db = new SQL.Database();
    ensureSchema(db);
    insertEvents(db, [ev("x", { action: "attack-ranged", weapon: "Bolan (Shotgun)", combatId: "c1", round: 1 })]);
    for (const name of Object.keys(QUERIES)) expect(() => runQuery(db, name, [])).not.toThrow();
    expect(runQuery(db, "unexplained")).toHaveLength(1);
    expect(runQuery(db, "pointBlank")[0]).toMatchObject({ actor_name: "Raiden", diff: 3 });
    expect(runQuery(db, "actor", ["raid"])).toHaveLength(1);
    expect(runQuery(db, "outOfRange")).toHaveLength(0);
    expect(runQuery(db, "combat", [""])).toHaveLength(1);
    expect(() => runQuery(db, "nope")).toThrow(/Unknown search/);
  });

  it("syncDatabase creates the database, adds only new files, saves it", async () => {
    const files = { "w/roll-record/2026-12-16/a.txt": JSON.stringify(ev("1")) + "\n" };
    let saved = null;
    const io = {
      listChunks: async () => Object.keys(files),
      readText: vi.fn(async (p) => files[p]),
      readDb: async () => saved,
      writeDb: vi.fn(async (bytes) => { saved = bytes; return true; }),
    };
    expect(await syncDatabase(SQL, io)).toEqual({ added: 1, files: 1 });
    files["w/roll-record/2026-12-16/b.txt"] = JSON.stringify(ev("2")) + "\n";
    io.readText.mockClear();
    expect(await syncDatabase(SQL, io)).toEqual({ added: 1, files: 1 });
    expect(io.readText).toHaveBeenCalledTimes(1); // a.txt was not read again
    const db = new SQL.Database(saved);
    expect(selectRows(db, "SELECT COUNT(*) AS n FROM rolls")[0].n).toBe(2);
    expect(await syncDatabase(SQL, io)).toEqual({ added: 0, files: 0 });
    expect(io.writeDb).toHaveBeenCalledTimes(2); // nothing new → not rewritten
  });
});

describe("the recorder", () => {
  const users = {};
  let hooks;
  beforeEach(() => {
    RollRecord._reset();
    hooks = {};
    global.Hooks = { on: vi.fn((n, fn) => { (hooks[n] ??= []).push(fn); }), once: vi.fn((n, fn) => { (hooks[n] ??= []).push(fn); }), callAll: vi.fn() };
    Object.assign(users, {
      gm: { id: "gm", name: "GM", isGM: true },
      ana: { id: "ana", name: "Ana", isGM: false, flags: {}, update: vi.fn(async function (d) { this.flags = { wodsystem: { [OUTBOX_FLAG]: d[`flags.wodsystem.${OUTBOX_FLAG}`] } }; }) },
      ben: { id: "ben", name: "Ben", isGM: false },
    });
    game.users = { get: (id) => users[id], contents: Object.values(users) };
    game.user = users.gm;
    game.world = { id: "testw" };
    game.combat = { id: "c1", round: 2, turn: 1 };
    game.settings.get = vi.fn(() => undefined);
    RollRecord.io.writeChunk = vi.fn(async () => true);
    RollRecord.io.syncDatabase = vi.fn(async () => ({ added: 3, files: 1 }));
  });

  const raiden = { id: "r", name: "Raiden", testUserPermission: (u, lvl) => u.id === "ana" && lvl === "OWNER" };
  const zombie = { id: "z", name: "Zombie", testUserPermission: () => false };

  it("a roll records who, what, dice, pool, difficulty and steps; the owner's player is who rolled", () => {
    const e = RollRecord.roll({ actor: raiden, rollType: "attack", label: "Fire — attack", pool: 8, difficulty: 4, dice: [{ value: 7 }, { value: 1 }], successes: 0, ones: 1,
      steps: [{ on: "difficulty", op: "base", label: "Shotgun", value: 6 }, { on: "difficulty", op: "add", label: "point-blank", value: -2 }] });
    expect(e).toMatchObject({ kind: "roll", userId: "ana", userName: "Ana", actorName: "Raiden", combatId: "c1", round: 2, turn: 1, recordedBy: "gm",
      finalDifficulty: 4, dice: [7, 1], day: dayOf(e.ts), world: "testw" });
    expect(e.stepsLine.difficulty).toBe("Shotgun 6 · point-blank −2 = 4");
    expect(e.steps.some((s) => s.on === "pool" && s.label === "rolled")).toBe(true); // no pool steps given → base
    expect(RollRecord._pending()).toHaveLength(1);
  });

  it("inside an action, the declaring player owns the attacker's rolls; the target's rolls belong to the target's player", async () => {
    await RollRecord.scope({ actorId: "z", actorName: "Zombie", userId: "gm", targetId: "r", targetName: "Raiden" }, async () => {
      RollRecord.roll({ actor: zombie, rollType: "attack", pool: 4, difficulty: 6 });
      RollRecord.roll({ actor: raiden, rollType: "soak", pool: 3, difficulty: 6 });
    });
    const [atk, soak] = RollRecord.entries;
    expect(atk).toMatchObject({ userId: "gm", actorName: "Zombie", targetName: "Raiden" });
    expect(soak).toMatchObject({ userId: "ana", actorName: "Raiden" });
    expect(RollRecord.currentScope()).toEqual({});
  });

  it("a player's events go to the GM through the player's own User flag; the GM takes each once", async () => {
    game.user = users.ana;
    const e = RollRecord.roll({ actor: raiden, rollType: "sheet", label: "Wits + Alertness", pool: 5, difficulty: 6 });
    expect(RollRecord._outbox()).toHaveLength(1);
    await RollRecord.send();
    expect(users.ana.update).toHaveBeenCalledWith({ [`flags.wodsystem.${OUTBOX_FLAG}`]: expect.objectContaining({ events: [e] }) });
    // the GM's screen
    RollRecord._reset();
    game.user = users.gm;
    RollRecord.registerHooks();
    hooks.updateUser[0](users.ana, { flags: { wodsystem: { [OUTBOX_FLAG]: { nonce: "n" } } } });
    hooks.createChatMessage[0]({ flags: { wodsystem: { record: e } } }); // same roll on its chat message
    expect(RollRecord._pending()).toEqual([e]);
  });

  it("saves pending events as a file per day; when the encounter ends it saves and fills the database — no prompt", async () => {
    RollRecord.registerHooks();
    RollRecord.log("resolution", "range-band", { actorName: "Raiden", band: "point-blank", distanceYards: 1.4, actor: raiden });
    RollRecord.roll({ actor: raiden, rollType: "attack", pool: 8, difficulty: 4 });
    await RollRecord.save();
    expect(RollRecord.io.writeChunk).toHaveBeenCalledTimes(1);
    const [day, text] = RollRecord.io.writeChunk.mock.calls[0];
    expect(day).toBe(dayOf(Date.now()));
    expect(parseRecordFile(text).map((x) => x.kind)).toEqual(["event", "roll"]);
    expect(JSON.parse(text.split("\n")[0]).data.actor).toEqual({ id: "r", name: "Raiden" }); // documents are trimmed
    RollRecord.roll({ actor: raiden, rollType: "damage", pool: 6, difficulty: 6 });
    hooks.deleteCombat[0]({ id: "c1" });
    await vi.waitFor(() => expect(RollRecord.io.syncDatabase).toHaveBeenCalledTimes(1));
    expect(RollRecord.io.writeChunk).toHaveBeenCalledTimes(2); // the last roll was saved first
  });

  it("a failed save keeps the events for the next try", async () => {
    RollRecord.io.writeChunk = vi.fn(async () => false);
    RollRecord.roll({ actor: raiden, pool: 1, difficulty: 6 });
    await RollRecord.save();
    expect(RollRecord._pending()).toHaveLength(1);
  });

  it("the setting turns recording off", () => {
    game.settings.get = vi.fn((ns, key) => (key === "recordRolls" ? false : undefined));
    expect(RollRecord.roll({ actor: raiden, pool: 1 })).toBeNull();
    expect(RollRecord.entries).toHaveLength(0);
  });

  it("safe() keeps data JSON-able (documents, cycles, maps, functions)", () => {
    const loop = { a: 1 };
    loop.self = loop;
    const out = safe({ doc: { documentName: "Actor", id: "x", name: "X", system: {} }, loop, m: new Map([["k", 1]]), f: () => 1, n: NaN });
    expect(out).toEqual({ doc: { id: "x", name: "X", type: "Actor" }, loop: { a: 1, self: "[…]" }, m: { k: 1 }, n: null });
  });
});

describe("WodDicePool records every roll with its steps", () => {
  beforeEach(() => {
    RollRecord._reset();
    game.user = { id: "gm", name: "GM", isGM: true };
    game.users = { get: () => null, contents: [] };
    game.settings.get = vi.fn(() => undefined);
    game.wod = { ...(game.wod ?? {}), record: RollRecord, effects: null };
    RollRecord.io.writeChunk = vi.fn(async () => true);
    global.Roll = class { constructor(f) { this.n = parseInt(f, 10); } async evaluate() { this.dice = [{ results: Array.from({ length: this.n }, (_, i) => ({ result: i === 0 ? 1 : 8 })) }]; return this; } get total() { return 0; } };
  });

  it("the caller's steps, the roll's own modifiers and the clamp are all written down", async () => {
    const steps = [{ on: "difficulty", op: "base", label: "Shotgun", value: 6 }, { on: "difficulty", op: "add", label: "point-blank", value: -2 },
      { on: "difficulty", op: "add", label: "flanked", value: -1 }];
    const res = await WodDicePool.roll({ actor: { id: "r", name: "Raiden" }, rollType: "attack", label: "Fire — attack", pool: 3, difficulty: 3, steps,
      extraModifiers: [{ type: "difficulty", value: -2, label: "rear" }, { type: "dice", value: 1, label: "aim" }] });
    expect(res.finalDifficulty).toBe(2);
    const rec = RollRecord.entries.at(-1);
    expect(rec).toMatchObject({ label: "Fire — attack", pool: 3, difficulty: 3, finalPool: 4, finalDifficulty: 2, successes: 2, ones: 1, dice: [1, 8, 8, 8] });
    expect(rec.stepsLine.difficulty).toBe("Shotgun 6 · point-blank −2 · flanked −1 · rear −2 · minimum 2 → 2 = 2");
    expect(rec.steps.some((s) => s.unexplained)).toBe(false);
    expect(res.recordId).toBe(rec.id);
  });

  it("a number that doesn't match its steps is marked unexplained (the database finds it)", async () => {
    await WodDicePool.roll({ rollType: "attack", pool: 5, difficulty: 3, steps: [{ on: "difficulty", op: "base", label: "Shotgun", value: 6 }, { on: "difficulty", op: "add", label: "point-blank", value: -2 }] });
    const rec = RollRecord.entries.at(-1);
    expect(rec.steps.find((s) => s.unexplained)).toMatchObject({ on: "difficulty", value: 3 });
  });
});
