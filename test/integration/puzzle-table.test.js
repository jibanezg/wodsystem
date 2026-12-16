/**
 * Epic 15 — Puzzle Table, through the public entry points: `registerPuzzleTable()` (settings +
 * hooks), `game.wod.puzzles` (start / act / approve / …), the real `updateUser` hook relaying a
 * player's click to the GM's screen, the toolbar button and the windows following the runs.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

foundry.applications ??= {};
foundry.applications.api ??= {};
foundry.applications.api.ApplicationV2 ??= class {
  constructor(o) { this.options = o; this.rendered = false; }
  render() { this.rendered = true; return this; }
  close() { this.rendered = false; return this; }
};
foundry.applications.api.HandlebarsApplicationMixin ??= (c) => c;
// the shared mock's ApplicationV2 is an empty class: give it render / close
const AppProto = foundry.applications.api.ApplicationV2.prototype;
AppProto.render ??= function () { this.rendered = true; return this; };
AppProto.close ??= function () { this.rendered = false; return this; };
foundry.applications.api.DialogV2 ??= { confirm: async () => true };

const { Puzzles } = await import('../../module/puzzle/puzzles.js');
const { registerPuzzleTable, onToolbarButton } = await import('../../module/puzzle/puzzle-ui.js');
const { WodPuzzleWindow } = await import('../../module/puzzle/wod-puzzle-window.js');
const { WodPuzzleLibrary } = await import('../../module/puzzle/wod-puzzle-library.js');
const { applyField, validate, setPath, applyKindDefaults } = await import('../../module/puzzle/wod-puzzle-editor.js');
const { boardPreview } = await import('../../module/puzzle/wod-puzzle-library.js');
const { blankPuzzle } = await import('../../module/puzzle/puzzle-templates.js');
const { montyHallPuzzle, MONTY_HALL_SECRETS } = await import('../../module/puzzle/puzzle-templates.js');
const M = Puzzles.model;

// --- a tiny Foundry: settings with scopes, users, hooks ------------------------------------
const store = { world: {}, client: {} };
const registered = {};
const gmUser = { id: "gm", name: "GM", isGM: true, active: true };
const users = {
  gm: gmUser,
  ana: { id: "ana", name: "Ana", isGM: false, active: true },
  ben: { id: "ben", name: "Ben", isGM: false, active: true },
};
for (const u of Object.values(users)) u.update = vi.fn(async () => {});

function as(id) { game.user = users[id]; }

let hooks;
function hook(name) { return hooks.filter(([n]) => n === name).map(([, fn]) => fn); }

beforeEach(async () => {
  store.world = {}; store.client = {};
  hooks = [];
  globalThis.Hooks.on = vi.fn((n, fn) => hooks.push([n, fn]));
  globalThis.Hooks.once = vi.fn((n, fn) => hooks.push([n, fn]));
  globalThis.Hooks.callAll = vi.fn();
  game.settings = {
    register: vi.fn((ns, key, cfg) => { registered[key] = cfg; }),
    get: vi.fn((ns, key) => {
      const cfg = registered[key];
      const bag = cfg.scope === "client" ? store.client : store.world;
      return key in bag ? JSON.parse(JSON.stringify(bag[key])) : JSON.parse(JSON.stringify(cfg.default));
    }),
    set: vi.fn(async (ns, key, value) => {
      const cfg = registered[key];
      (cfg.scope === "client" ? store.client : store.world)[key] = JSON.parse(JSON.stringify(value));
      cfg.onChange?.(value);
      return value;
    }),
  };
  game.users = Object.assign(Object.values(users), { get: (id) => users[id], activeGM: gmUser, contents: Object.values(users) });
  game.i18n = { localize: (k) => k, format: (k) => k };
  global.ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
  for (const [id] of WodPuzzleWindow.windows()) WodPuzzleWindow.windows().get(id)?.close();
  as("gm");
  registerPuzzleTable();
});

/** A player's click, the way it really travels: their User flag → the GM's updateUser hook. */
async function playerClick(userId, runId, pieceId, kind = "click", value = null) {
  as(userId);
  await Puzzles.act(runId, pieceId, kind, value);
  const call = users[userId].update.mock.calls.at(-1)[0];
  const input = call[`flags.wodsystem.puzzleInput`];
  // Foundry sends only what changed: a repeat click on the same piece differs only in its nonce
  const prev = users[userId].flags?.wodsystem?.puzzleInput ?? {};
  const diff = Object.fromEntries(Object.entries(input).filter(([k, v]) => prev[k] !== v));
  users[userId].flags = { wodsystem: { puzzleInput: input } };
  as("gm");
  for (const fn of hook("updateUser")) await fn(users[userId], { flags: { wodsystem: { puzzleInput: diff } } });
}

async function makeGate(release = "random", rule = "classic") {
  as("gm");
  const def = montyHallPuzzle();
  def.kindConfig.rule = rule;
  const secrets = { kind: { release: release === "random" ? "random" : def.kindConfig.controls[release] } };
  await Puzzles.saveDefinition(def, secrets);
  const res = await Puzzles.start(def.id, ["ana", "ben"]);
  return { def, run: res.run, ids: { a: def.kindConfig.controls[0], b: def.kindConfig.controls[1], c: def.kindConfig.controls[2], confirm: def.kindConfig.confirm } };
}

describe("storage and secrets", () => {
  it("registers world library / runs and a CLIENT-only secrets store", () => {
    expect(registered.puzzleLibrary.scope).toBe("world");
    expect(registered.puzzleRuns.scope).toBe("world");
    expect(registered.puzzleSecrets.scope).toBe("client");
  });

  it("the release never reaches world data (what every player's computer receives)", async () => {
    const { ids } = await makeGate(1);
    const world = JSON.stringify(store.world);
    expect(world).not.toContain('"release"');
    const runSecrets = Object.values(store.client.puzzleSecrets.runs)[0];
    expect(runSecrets.release).toBe(ids.b);
    as("ana");
    expect(Puzzles.secrets()).toEqual({ defs: {}, runs: {} });
  });

  it("library: save, duplicate (with secrets), export / import, delete — GM only", async () => {
    const def = montyHallPuzzle();
    await Puzzles.saveDefinition(def, { kind: { release: "random" } });
    const dup = await Puzzles.duplicateDefinition(def.id);
    expect(Object.keys(Puzzles.library())).toHaveLength(2);
    expect(Puzzles.defSecrets(dup.def.id)).toEqual({ kind: { release: "random" } });
    const exported = Puzzles.exportDefinition(def.id);
    const imported = await Puzzles.importDefinition(exported);
    expect(imported.def.id).not.toBe(def.id); // id clash → new id
    expect((await Puzzles.importDefinition({ nope: 1 })).error).toBe("BadImport");
    await Puzzles.deleteDefinition(def.id);
    expect(Puzzles.library()[def.id]).toBeUndefined();
    expect(Puzzles.defSecrets(def.id)).toEqual({});
    as("ana");
    expect((await Puzzles.saveDefinition(def)).error).toBe("GmOnly");
  });
});

describe("the Armory gate, end to end through the relay", () => {
  it("select (live for all) → automatic withdraw → change → Confirm waits → GM approves → released", async () => {
    const { run, ids } = await makeGate(0); // release = A
    await playerClick("ana", run.id, ids.b);
    let r = Puzzles.run(run.id);
    expect(r.pieces.find(p => p.id === ids.b).look).toBe("selected");
    expect(r.kindState.withdrawn).toBe(ids.c); // forced: the other loser
    as("ben");
    const benView = Puzzles.view(run.id);
    expect(benView.pieces.find(p => p.id === ids.b).lookId).toBe("selected"); // Ben sees Ana's pick live
    expect(benView.pieces.find(p => p.id === ids.c).clickable).toBe(false);
    expect(benView.narration.map(n => n.text)).toContain("MH.TextWithdrawn");

    await playerClick("ben", run.id, ids.a); // change
    await playerClick("ana", run.id, ids.confirm);
    r = Puzzles.run(run.id);
    expect(r.outcome).toBeNull();
    expect(ui.notifications.info).toHaveBeenCalled(); // the GM is told a request is waiting
    as("ana");
    expect(Puzzles.view(run.id).waiting).toBe(true);
    as("gm");
    const req = Puzzles.view(run.id).requests[0];
    await Puzzles.approve(run.id, req.id);
    expect(Puzzles.run(run.id).outcome).toBe("released");
  });

  it("'changing always wins': after the withdrawal a player's own window lets them change, and changing releases", async () => {
    const { run, ids } = await makeGate("random", "switchWins");
    await playerClick("ana", run.id, ids.a);
    const gone = Puzzles.run(run.id).kindState.withdrawn;
    const other = [ids.b, ids.c].find((id) => id !== gone);
    as("ben");
    const win = new WodPuzzleWindow({}, run.id);
    const ctxBen = await win._prepareContext();
    const card = (id) => ctxBen.pieces.find((p) => p.id === id);
    expect(card(other).clickable).toBe(true);   // the unlit one
    expect(card(ids.a).clickable).toBe(true);   // the current selection (harmless)
    expect(card(gone).clickable).toBe(false);   // the red one
    await playerClick("ben", run.id, other);
    expect(Puzzles.run(run.id).kindState.selected).toBe(other);
    await playerClick("ana", run.id, ids.confirm);
    as("gm");
    await Puzzles.approve(run.id, Puzzles.view(run.id).requests[0].id);
    expect(Puzzles.run(run.id).outcome).toBe("released");
  });

  it("GM 'Purge now' ends it as a loss; the GM's own clicks are not player input", async () => {
    const { run, ids } = await makeGate(0);
    expect((await Puzzles.act(run.id, ids.a)).error).toBe("GmUsesControls");
    await Puzzles.kindAction(run.id, "purge");
    expect(Puzzles.run(run.id).outcome).toBe("purged");
  });

  it("only the active GM referees; a player outside the audience can't click", async () => {
    const { run, ids } = await makeGate(0);
    users.cal = { id: "cal", name: "Cal", isGM: false, active: true, update: vi.fn() };
    await playerClick("cal", run.id, ids.a);
    expect(Puzzles.run(run.id).kindState.selected).toBeNull();
    const other = { id: "gm2", isGM: true };
    game.user = other; // a second GM screen
    expect((await Puzzles.receiveInput("ana", { runId: run.id, pieceId: ids.a, kind: "click" })).error).toBe("NotReferee");
    delete users.cal;
  });
});

describe("repeat clicks", () => {
  it("clicking the same piece twice reaches the GM twice (the diff only carries the nonce)", async () => {
    const def = M.normalizeDefinition({ name: "Lever", pieces: [M.newPiece("button", { id: "lever" })] });
    await Puzzles.saveDefinition(def, {});
    const run = (await Puzzles.start(def.id, ["ana"])).run;
    await playerClick("ana", run.id, "lever");
    await playerClick("ana", run.id, "lever");
    expect(Puzzles.run(run.id).log.filter(e => e.type === "click")).toHaveLength(2);
    expect(Puzzles.run(run.id).pieces[0].look).toBe(def.pieces[0].looks[0].id); // off → on → off
  });
});

describe("GM controls during play (manual puzzle)", () => {
  async function manual() {
    const def = M.normalizeDefinition({
      name: "Map halves",
      pieces: [
        M.newPiece("picture", { id: "left", img: "left.webp", visibleTo: "users", users: ["ana"] }),
        M.newPiece("picture", { id: "right", img: "right.webp", visibleTo: "users", users: ["ben"] }),
        M.newPiece("button", { id: "lever" }),
        M.newPiece("code", { id: "code", looks: [{ id: "idle" }, { id: "ok" }, { id: "bad" }], action: { reaction: "check", correctLook: "ok", wrongLook: "bad", mode: "final" } }),
        M.newPiece("narration", { id: "log" }),
      ],
      lines: [{ id: "intro", label: "Intro", text: "The wall hums.", onStart: true }],
    });
    await Puzzles.saveDefinition(def, { answers: { code: "1234" } });
    return (await Puzzles.start(def.id, ["ana", "ben"])).run;
  }

  it("each player sees their own half; the GM sees both and can preview each player", async () => {
    const run = await manual();
    as("ana"); expect(Puzzles.view(run.id).pieces.map(p => p.id)).toEqual(["left", "lever", "code", "log"]);
    as("ben"); expect(Puzzles.view(run.id).pieces.map(p => p.id)).toEqual(["right", "lever", "code", "log"]);
    as("gm");
    expect(Puzzles.view(run.id).pieces).toHaveLength(5);
    expect(Puzzles.view(run.id, { seeAs: "ben" }).pieces.map(p => p.id)).toEqual(["right", "lever", "code", "log"]);
  });

  it("show, hide, change looks, lock, narrate — live, for all or one player", async () => {
    const run = await manual();
    await Puzzles.setHidden(run.id, "left", false, { userId: "ben" });
    await Puzzles.setHidden(run.id, "lever", true, { userId: "ana" });
    await Puzzles.narrate(run.id, "Ben hears a click.", ["ben"]);
    await Puzzles.setLook(run.id, "lever", Puzzles.run(run.id).pieces.find(p => p.id === "lever").looks[1].id);
    as("ben");
    const v = Puzzles.view(run.id);
    expect(v.pieces.map(p => p.id)).toContain("left");
    expect(v.pieces.find(p => p.id === "lever").lookName).toBe("On");
    expect(v.narration.map(n => n.text)).toEqual(["The wall hums.", "Ben hears a click."]);
    as("ana");
    expect(Puzzles.view(run.id).pieces.map(p => p.id)).not.toContain("lever");
    expect(Puzzles.view(run.id).narration.map(n => n.text)).toEqual(["The wall hums."]);
    as("gm");
    await Puzzles.setLocked(run.id, true);
    await playerClick("ben", run.id, "lever");
    expect(Puzzles.run(run.id).log.filter(e => e.type === "click")).toHaveLength(0);
  });

  it("a code entry marked as a decision waits for the GM, then is checked against the secret answer", async () => {
    const run = await manual();
    await playerClick("ana", run.id, "code", "submit", "1234");
    expect(Puzzles.run(run.id).pieces.find(p => p.id === "code").look).toBe("idle");
    const req = Puzzles.view(run.id).requests[0];
    expect(req.input.value).toBe("1234");
    await Puzzles.approve(run.id, req.id);
    expect(Puzzles.run(run.id).pieces.find(p => p.id === "code").look).toBe("ok");
    expect(JSON.stringify(store.world)).not.toContain('"answers"');
  });

  it("reveal, reset and close", async () => {
    const run = await manual();
    await Puzzles.reveal(run.id);
    expect(Puzzles.run(run.id).pieces.find(p => p.id === "code").value).toBe("1234");
    await Puzzles.reset(run.id);
    expect(Puzzles.run(run.id).revealed).toBe(false);
    expect(Puzzles.run(run.id).id).toBe(run.id);
    await Puzzles.close(run.id);
    as("ana");
    expect(Puzzles.openRunsForMe()).toEqual([]);
  });
});

describe("windows and the toolbar", () => {
  it("a started puzzle pops open on the chosen players' screens, once; closing it closes them", async () => {
    const { run } = await makeGate(0);
    as("ana");
    WodPuzzleWindow.sync();
    expect(WodPuzzleWindow.windows().get(run.id)?.rendered).toBe(true);
    WodPuzzleWindow.windows().get(run.id).close();
    WodPuzzleWindow.sync();
    expect(WodPuzzleWindow.windows().has(run.id)).toBe(false); // not forced back open
    expect(onToolbarButton()).toBe(1); // the toolbar button re-opens it
    expect(WodPuzzleWindow.windows().has(run.id)).toBe(true);
    as("gm");
    await Puzzles.close(run.id);
    as("ana");
    WodPuzzleWindow.sync();
    expect(WodPuzzleWindow.windows().has(run.id)).toBe(false);
  });

  it("the toolbar button: GM → library; player with nothing open → a note", () => {
    as("gm");
    expect(onToolbarButton()).toBeInstanceOf(WodPuzzleLibrary);
    as("ben");
    expect(onToolbarButton()).toBeNull();
    expect(ui.notifications.info).toHaveBeenCalledWith("NoneOpen");
  });

  it("the toolbar tool is added for everyone; a reload re-opens running puzzles", async () => {
    const controls = { tokens: { tools: {} } };
    for (const fn of hook("getSceneControlButtons")) fn(controls);
    expect(controls.tokens.tools["wod-puzzles"].button).toBe(true);
    const { run } = await makeGate(0);
    as("ben");
    for (const [id, w] of WodPuzzleWindow.windows()) w.close();
    for (const fn of hook("ready")) fn();
    expect(WodPuzzleWindow.windows().has(run.id)).toBe(true);
  });
});

describe("editor helpers", () => {
  it("form fields write into the draft: puzzle, piece, looks, users, per-player looks, secrets, kind", () => {
    const def = montyHallPuzzle();
    const state = { def, secrets: JSON.parse(JSON.stringify(MONTY_HALL_SECRETS)), selected: def.pieces[0].id };
    applyField(state, "def.board.width", 1000);
    applyField(state, "piece.x", 12.5);
    applyField(state, "look.1.color", "#00ff00");
    applyField(state, "pieceUser.users.ana", true);
    applyField(state, "piece.visibleTo", "users");
    applyField(state, "playerLook.ben", "withdrawn");
    applyField(state, "secret.release", def.kindConfig.controls[2]);
    applyField(state, "kind.autoWithdraw", false);
    applyField(state, "kind.texts.offer", "Choose.");
    expect(def.board.width).toBe(1000);
    expect(def.pieces[0]).toMatchObject({ x: 12.5, visibleTo: "users", users: ["ana"], playerLooks: { ben: "withdrawn" } });
    expect(def.pieces[0].looks[1].color).toBe("#00ff00");
    expect(state.secrets.kind.release).toBe(def.kindConfig.controls[2]);
    expect(def.kindConfig).toMatchObject({ autoWithdraw: false });
    expect(def.kindConfig.texts.offer).toBe("Choose.");
    expect(setPath({}, "a.0.b", 1)).toEqual({ a: [{ b: 1 }] });
  });

  it("choosing the Monty Hall rules on a blank board sets up its pieces (once)", () => {
    const def = blankPuzzle();
    const state = { def, secrets: {}, selected: null };
    def.kind = "monty-hall";
    expect(applyKindDefaults(state)).toBe(true);
    expect(validate(def)).toEqual([]);
    expect(def.pieces).toHaveLength(5);
    expect(state.secrets.kind.release).toBe("random");
    expect(state.selected).toBe(def.kindConfig.controls[0]);
    expect(applyKindDefaults(state)).toBe(false); // already set up
    def.kind = "manual";
    expect(applyKindDefaults({ def: blankPuzzle(), secrets: {} })).toBe(false);
  });

  it("library cards preview the board without GM-only pieces", () => {
    const def = montyHallPuzzle();
    def.pieces[0].visibleTo = "gm";
    const prev = boardPreview(def);
    expect(prev.pieces).toHaveLength(4);
    expect(prev.style).toContain("aspect-ratio");
  });

  it("validate: a Monty Hall gate needs three controls with the three looks and a separate Confirm", () => {
    const def = montyHallPuzzle();
    expect(validate(def)).toEqual([]);
    def.kindConfig.controls[2] = def.kindConfig.controls[0];
    def.kindConfig.confirm = "";
    expect(validate(def)).toEqual(["MH.NeedThreeControls", "MH.NeedConfirm"]);
  });
});

describe("window contents", () => {
  it("player and GM windows build their contents; the GM panel lists requests, per-player rows, kind buttons", async () => {
    const { run, ids } = await makeGate(0);
    await playerClick("ana", run.id, ids.b);
    await playerClick("ana", run.id, ids.confirm);
    as("ana");
    const pw = new WodPuzzleWindow({}, run.id);
    const pc = await pw._prepareContext();
    expect(pc.isGM).toBe(false);
    expect(pc.requests).toBeUndefined();
    expect(pc.pieces.find(p => p.id === ids.b).style).toContain("left:");
    expect(pc.view.waiting).toBe(true);
    as("gm");
    const gw = new WodPuzzleWindow({}, run.id);
    gw.selected = ids.a;
    const gc = await gw._prepareContext();
    expect(gc.requests).toHaveLength(1);
    expect(gc.sel.perPlayer.map(p => p.name)).toEqual(["Ana", "Ben"]);
    expect(gc.kindActions.map(a => a.name)).toEqual(["purge"]);
    expect(gc.pieces.find(p => p.id === ids.a).mark).toBe("Mark.release");
    gw.seeAs = "ben";
    const asBen = await gw._prepareContext();
    expect(asBen.isGM).toBe(false);
    expect(asBen.pieces.some(p => p.mark)).toBe(false);
  });

  it("library and editor build their contents", async () => {
    const { WodPuzzleEditor } = await import('../../module/puzzle/wod-puzzle-editor.js');
    await makeGate(0);
    const lib = new WodPuzzleLibrary({});
    const lc = await lib._prepareContext();
    expect(lc.defs).toHaveLength(1);
    expect(lc.runs).toHaveLength(1);
    expect(lc.players.map(p => p.id)).toEqual(["ana", "ben"]);
    const def = montyHallPuzzle();
    const ed = new WodPuzzleEditor({}, def, { kind: { release: "random" } });
    const ec = await ed._prepareContext();
    expect(ec.isMontyHall).toBe(true);
    expect(ec.mh.controls).toHaveLength(3);
    expect(ec.piece.looks.map(l => l.id)).toEqual(["unlit", "selected", "withdrawn"]);
    expect(ec.issues).toEqual([]);
  });
});

describe("editor: plain-words explanation of a piece", () => {
  it("describes who sees it, who clicks it, step vs decision and what a click does", async () => {
    const { describePiece } = await import('../../module/puzzle/wod-puzzle-editor.js');
    const tr = (k, d) => (d ? `${k}:${JSON.stringify(d)}` : k);
    const lever = M.newPiece("button", { id: "l", looks: [{ id: "off", name: "Off" }, { id: "on", name: "On" }], hidden: true, clickable: "users", clickUsers: ["ana"], playerLooks: { ben: "on" } });
    const s1 = describePiece(lever, { kind: "manual" }, (id) => users[id].name, tr);
    expect(s1[0]).toBe("SeeAll");
    expect(s1).toContain("StartsHidden");
    expect(s1).toContain('OwnLooks:{"n":1}');
    expect(s1).toContain('ClickUsers:{"names":"Ana"}');
    expect(s1).toContain("Instant");
    expect(s1).toContain('Cycle:{"looks":"Off → On"}');
    lever.action.mode = "final";
    expect(describePiece(lever, {}, undefined, tr)).toContain("Final");
    lever.action = { ...lever.action, mode: "partial", auto: false, reaction: "none" };
    const s2 = describePiece(lever, {}, undefined, tr);
    expect(s2).toContain("GmApplies");
    expect(s2).toContain("Nothing");
    const gate = montyHallPuzzle();
    expect(describePiece(gate.pieces[0], gate, undefined, tr).at(-1)).toBe("MhControl");
    expect(describePiece(gate.pieces[3], gate, undefined, tr).at(-1)).toBe("MhConfirmSwitch");
    gate.kindConfig.rule = "classic";
    expect(describePiece(gate.pieces[3], gate, undefined, tr).at(-1)).toBe("MhConfirm");
    expect(describePiece(M.newPiece("text"), {}, undefined, tr).at(-1)).toBe("NoClick");
  });
});

describe("editor: a piece hiding a clickable one", () => {
  it("warns when a piece that can't be clicked lies on top of a clickable one (the Armory 'Picture 6' over B)", () => {
    const def = montyHallPuzzle();
    const b = def.pieces[1];
    def.pieces.push(M.newPiece("picture", { name: "Picture 6", x: b.x, y: b.y + 1, w: b.w, h: b.h - 1 }));
    const issues = validate(def);
    expect(issues).toContainEqual({ key: "Covers", data: { top: "Picture 6", under: b.name } });
    def.pieces.pop();
    expect(validate(def)).toEqual([]); // the gate's own layout is clean
  });
});
