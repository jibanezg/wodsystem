/**
 * STORY-15.1 — Puzzle Table engine (pure): definitions, runs, the view rule, partial vs final
 * actions, per-player visibility / looks, GM changes, reveal, kinds.
 */
import { describe, it, expect } from 'vitest';
import * as M from '../../../module/puzzle/puzzle-model.js';

const GM = { id: "gm", isGM: true };
const ANA = { id: "ana", isGM: false };
const BEN = { id: "ben", isGM: false };
const CAL = { id: "cal", isGM: false };

function lever(id, over = {}) {
  return M.newPiece("button", { id, name: id, looks: [{ id: "off", name: "Off" }, { id: "on", name: "On", color: "#0f0" }], look: "off", ...over });
}

function def(pieces, over = {}) {
  return M.normalizeDefinition({ id: "d1", name: "Levers", pieces, ...over });
}

const start = (d, audience = ["ana", "ben"], ctx = {}) => M.startRun(d, audience, { runId: "r1", now: 1, ...ctx });

describe("definitions", () => {
  it("normalizes pieces: clamps positions, keeps a valid look, defaults the action", () => {
    const d = def([{ id: "a", type: "button", x: 150, y: -3, looks: [{ id: "x" }], look: "missing" }]);
    const p = d.pieces[0];
    expect(p.x).toBe(100);
    expect(p.y).toBe(0);
    expect(p.look).toBe("x");
    expect(p.action.mode).toBe("partial");
  });

  it("a new button has Off / On looks and cycles; a code piece checks", () => {
    expect(M.newPiece("button").looks.map(l => l.name)).toEqual(["Off", "On"]);
    expect(M.newPiece("button").action.reaction).toBe("cycle");
    expect(M.newPiece("code").action.reaction).toBe("check");
    expect(M.newPiece("text").clickable).toBe("none");
  });
});

describe("partial actions: anyone, live, no request", () => {
  it("a player click cycles the look for everyone", () => {
    const run = start(def([lever("a")]));
    const { run: next, error, request } = M.applyInput(run, { userId: "ana", pieceId: "a", kind: "click" });
    expect(error).toBeUndefined();
    expect(request).toBeUndefined();
    expect(next.pieces[0].look).toBe("on");
    expect(M.viewFor(next, BEN).pieces[0].lookId).toBe("on");
    expect(next.log.at(-1)).toMatchObject({ type: "click", userId: "ana", pieceId: "a" });
    expect(run.pieces[0].look).toBe("off"); // input run untouched
  });

  it("a player outside the audience, a locked run or a locked piece can't click", () => {
    const run = start(def([lever("a")]));
    expect(M.applyInput(run, { userId: "cal", pieceId: "a" }).error).toBe("NotAllowed");
    expect(M.applyInput(M.setRunLocked(run, true).run, { userId: "ana", pieceId: "a" }).error).toBe("NotAllowed");
    expect(M.applyInput(M.setPieceLocked(run, "a", true).run, { userId: "ana", pieceId: "a" }).error).toBe("NotAllowed");
  });

  it("clickable by some players only; inert looks can't be clicked", () => {
    const d = def([lever("a", { clickable: "users", clickUsers: ["ben"] }), lever("b", { looks: [{ id: "dead", inert: true }] })]);
    const run = start(d);
    expect(M.applyInput(run, { userId: "ana", pieceId: "a" }).error).toBe("NotAllowed");
    expect(M.applyInput(run, { userId: "ben", pieceId: "a" }).error).toBeUndefined();
    expect(M.applyInput(run, { userId: "ana", pieceId: "b" }).error).toBe("NotAllowed");
  });

  it("'set' reaction sets one look; GM clicks are not player input", () => {
    const run = start(def([lever("a", { action: { reaction: "set", setLook: "on" } })]));
    expect(M.applyInput(run, { userId: "ana", pieceId: "a" }).run.pieces[0].look).toBe("on");
    expect(M.applyInput(run, { userId: "gm", pieceId: "a" }, { user: GM }).error).toBe("NotAllowed");
  });
});

describe("final actions: a request to the GM", () => {
  it("waits, players see 'waiting', the piece can't be clicked again; approve executes", () => {
    const run = start(def([lever("a", { action: { mode: "final" } })]));
    const r1 = M.applyInput(run, { userId: "ana", pieceId: "a" });
    expect(r1.request).toMatchObject({ final: true, status: "pending", userId: "ana" });
    expect(r1.run.pieces[0].look).toBe("off");
    expect(M.viewFor(r1.run, BEN).waiting).toBe(true);
    expect(M.applyInput(r1.run, { userId: "ben", pieceId: "a" }).error).toBe("NotAllowed");
    expect(M.viewFor(r1.run, GM).requests).toHaveLength(1);
    const r2 = M.approveRequest(r1.run, r1.request.id);
    expect(r2.run.pieces[0].look).toBe("on");
    expect(M.viewFor(r2.run, BEN).waiting).toBe(false);
  });

  it("reject executes nothing", () => {
    const run = start(def([lever("a", { action: { mode: "final" } })]));
    const r1 = M.applyInput(run, { userId: "ana", pieceId: "a" });
    const r2 = M.rejectRequest(r1.run, r1.request.id);
    expect(r2.run.pieces[0].look).toBe("off");
    expect(r2.run.requests[0].status).toBe("rejected");
  });

  it("a partial action set to 'GM clicks it' (auto off) waits for the GM but players aren't told", () => {
    const run = start(def([lever("a", { action: { auto: false } })]));
    const r1 = M.applyInput(run, { userId: "ana", pieceId: "a" });
    expect(r1.request.final).toBe(false);
    expect(M.viewFor(r1.run, ANA).waiting).toBe(false);
    expect(M.approveRequest(r1.run, r1.request.id).run.pieces[0].look).toBe("on");
  });
});

describe("code entry", () => {
  const code = () => M.newPiece("code", { id: "c", looks: [{ id: "idle" }, { id: "ok", color: "#0f0" }, { id: "bad", color: "#f00" }], look: "idle", action: { reaction: "check", correctLook: "ok", wrongLook: "bad" } });

  it("checks against the GM's secret answer, case and spaces ignored", () => {
    const secrets = { def: { answers: { c: "Forty Two" } } };
    const run = start(def([code()]));
    const wrong = M.applyInput(run, { userId: "ana", pieceId: "c", kind: "submit", value: "41" }, { secrets });
    expect(wrong.run.pieces[0].look).toBe("bad");
    const right = M.applyInput(run, { userId: "ana", pieceId: "c", kind: "submit", value: "  forty   two " }, { secrets });
    expect(right.run.pieces[0].look).toBe("ok");
    expect(right.run.log.at(-1)).toMatchObject({ type: "check", result: "correct" });
  });

  it("the answer is never in the run or a player's view", () => {
    const secrets = { def: { answers: { c: "SECRET" } } };
    const run = start(def([code()]), ["ana"], { secrets });
    expect(JSON.stringify(run)).not.toContain("SECRET");
    expect(JSON.stringify(M.viewFor(run, ANA, { secrets }))).not.toContain("SECRET");
    expect(M.viewFor(run, GM, { secrets }).pieces[0].gm.answer).toBe("SECRET");
  });
});

describe("view rule: who sees what", () => {
  it("GM-only, some players, hidden until shown, per-player hide/show", () => {
    const d = def([
      lever("gmOnly", { visibleTo: "gm" }),
      lever("anaOnly", { visibleTo: "users", users: ["ana"] }),
      lever("later", { hidden: true }),
      lever("all"),
    ]);
    let run = start(d);
    const ids = (u) => M.viewFor(run, u).pieces.map(p => p.id);
    expect(ids(ANA)).toEqual(["anaOnly", "all"]);
    expect(ids(BEN)).toEqual(["all"]);
    expect(ids(GM)).toEqual(["gmOnly", "anaOnly", "later", "all"]);

    run = M.setHidden(run, "later", false, { userId: "ben" }).run;
    expect(ids(BEN)).toEqual(["later", "all"]);
    expect(ids(ANA)).toEqual(["anaOnly", "all"]);
    run = M.setHidden(run, "all", true, { userId: "ana" }).run;
    expect(ids(ANA)).toEqual(["anaOnly"]);
    run = M.setHidden(run, "later", false).run;
    expect(ids(ANA)).toEqual(["anaOnly", "later"]); // "all" stays hidden for Ana only
    run = M.setHidden(run, "gmOnly", false, { userId: "ana" }).run;
    expect(ids(ANA)).toContain("gmOnly");
    expect(ids(BEN)).not.toContain("gmOnly");
  });

  it("each player can see a different look of the same piece", () => {
    const d = def([lever("a", { playerLooks: { ana: "on" } })]);
    let run = start(d);
    expect(M.viewFor(run, ANA).pieces[0].lookId).toBe("on");
    expect(M.viewFor(run, BEN).pieces[0].lookId).toBe("off");
    run = M.setLook(run, "a", "on", { userId: "ben" }).run;
    expect(M.viewFor(run, BEN).pieces[0].lookId).toBe("on");
    run = M.setLook(run, "a", null, { userId: "ana" }).run;
    expect(M.viewFor(run, ANA).pieces[0].lookId).toBe("off");
  });

  it("GM 'see as' shows exactly the player's view, without GM details", () => {
    const d = def([lever("gmOnly", { visibleTo: "gm" }), lever("all")]);
    const run = start(d);
    const asAna = M.viewFor(run, GM, { seeAs: "ana" });
    expect(asAna.pieces.map(p => p.id)).toEqual(["all"]);
    expect(asAna.isGM).toBe(false);
    expect(asAna.pieces[0].gm).toBeNull();
    expect(asAna.requests).toBeUndefined();
  });

  it("narration: lines to everyone or to some players; onStart lines are sent on open", () => {
    const d = def([], { lines: [{ id: "n1", label: "Intro", text: "Welcome.", onStart: true }, { id: "n2", text: "Later" }] });
    let run = start(d);
    expect(M.viewFor(run, ANA).narration.map(n => n.text)).toEqual(["Welcome."]);
    run = M.narrate(run, "Only Ben hears this", ["ben"]).run;
    expect(M.viewFor(run, ANA).narration).toHaveLength(1);
    expect(M.viewFor(run, BEN).narration.at(-1)).toMatchObject({ text: "Only Ben hears this", private: true });
    expect(M.viewFor(run, GM).narration).toHaveLength(2);
  });
});

describe("GM changes, reveal, reset, close", () => {
  it("reveal applies solution looks, fills code answers and marks the run", () => {
    const d = def([lever("a"), M.newPiece("code", { id: "c" })]);
    const secrets = { def: { solutionLooks: { a: "on" }, answers: { c: "7" }, notes: "It was 7." } };
    const run = M.reveal(start(d), { secrets }).run;
    expect(run.pieces[0].look).toBe("on");
    expect(run.pieces[1].value).toBe("7");
    expect(run.revealed).toBe(true);
    expect(run.narration.at(-1).text).toBe("It was 7.");
  });

  it("reset restarts with the same id and audience; close rejects pending requests", () => {
    const d = def([lever("a", { action: { mode: "final" } })]);
    let run = M.applyInput(start(d), { userId: "ana", pieceId: "a" }).run;
    const again = M.resetRun(run, d, {});
    expect(again.id).toBe("r1");
    expect(again.audience).toEqual(["ana", "ben"]);
    expect(again.requests).toEqual([]);
    run = M.closeRun(run).run;
    expect(run.status).toBe("closed");
    expect(run.requests[0].status).toBe("rejected");
    expect(M.runsForUser({ r1: run }, ANA)).toEqual([]);
  });

  it("runsForUser: open runs in the user's audience (GM: all open)", () => {
    const run = start(def([]), ["ana"]);
    expect(M.runsForUser({ r1: run }, ANA)).toHaveLength(1);
    expect(M.runsForUser({ r1: run }, BEN)).toHaveLength(0);
    expect(M.runsForUser({ r1: run }, GM)).toHaveLength(1);
  });
});

describe("kinds", () => {
  it("a kind can take over input, gate clicks, add GM actions and keep secrets in ctx", () => {
    const kind = {
      id: "test",
      label: "Test",
      onStart(run, ctx) { run.kindState.count = 0; ctx.secrets.run.hidden = "x"; },
      onInput(run, piece) { run.kindState.count += 1; return true; },
      isClickable(run) { return run.kindState.count < 2; },
      gmActions: { boom: { label: "Boom", run(run) { run.outcome = "boom"; } } },
      gmMarks() { return { a: "★" }; },
    };
    const kinds = M.makeKindRegistry([kind]);
    const ctx = { kinds, secrets: { def: {}, run: {} } };
    let run = start(def([lever("a")], { kind: "test" }), ["ana"], ctx);
    expect(ctx.secrets.run.hidden).toBe("x");
    expect(JSON.stringify(run)).not.toContain('"hidden":"x"');
    run = M.applyInput(run, { userId: "ana", pieceId: "a" }, ctx).run;
    expect(run.pieces[0].look).toBe("off"); // the kind handled it
    run = M.applyInput(run, { userId: "ana", pieceId: "a" }, ctx).run;
    expect(M.applyInput(run, { userId: "ana", pieceId: "a" }, ctx).error).toBe("NotAllowed");
    const gmView = M.viewFor(run, GM, ctx);
    expect(gmView.kindActions).toEqual([{ name: "boom", label: "Boom", danger: false }]);
    expect(gmView.pieces[0].gm.mark).toBe("★");
    expect(M.kindAction(run, "boom", {}, ctx).run.outcome).toBe("boom");
    expect(M.kindAction(run, "nope", {}, ctx).error).toBe("NoAction");
  });
});
