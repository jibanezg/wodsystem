/**
 * STORY-15.4 — Monty Hall gate kind: the Armory custody assessment rules.
 */
import { describe, it, expect } from 'vitest';
import * as M from '../../../module/puzzle/puzzle-model.js';
import { MontyHallKind, PHASES } from '../../../module/puzzle/kinds/monty-hall.js';
import { montyHallPuzzle } from '../../../module/puzzle/puzzle-templates.js';

const kinds = M.makeKindRegistry([MontyHallKind]);
const GM = { id: "gm", isGM: true };
const ANA = { id: "ana", isGM: false };

/** A deterministic random source. */
function seeded(seed = 1) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

function setup({ release = "random", rng = seeded(7), autoWithdraw = true, rule = "classic" } = {}) {
  const def = montyHallPuzzle();
  def.kindConfig.autoWithdraw = autoWithdraw;
  def.kindConfig.rule = rule;
  const [a, b, c] = def.kindConfig.controls;
  const ids = { a, b, c, confirm: def.kindConfig.confirm };
  const rel = release === "random" ? "random" : ids[release];
  const ctx = { kinds, rng, secrets: { def: { kind: { release: rel } }, run: {} } };
  const run = M.startRun(def, ["ana", "ben"], ctx);
  return { def, ids, ctx, run };
}

const click = (run, pieceId, ctx, userId = "ana") => {
  const res = M.applyInput(run, { userId, pieceId, kind: "click" }, ctx);
  if (res.error) throw new Error(res.error);
  return res;
};
const look = (run, id) => run.pieces.find(p => p.id === id).look;

describe("Monty Hall gate — classic rule (hidden release)", () => {
  it("the release is fixed at start, lives only in the GM's secrets, never in the run", () => {
    const { run, ctx, ids } = setup({ release: "b" });
    expect(ctx.secrets.run.release).toBe(ids.b);
    expect(JSON.stringify(run)).not.toContain('"release"');
    expect(M.viewFor(run, ANA, ctx).pieces.every(p => p.gm === null)).toBe(true);
    expect(M.viewFor(run, GM, ctx).pieces.find(p => p.id === ids.b).gm.mark).toBe("release");
  });

  it("step 1: selecting lights it green and nothing executes; Confirm isn't available yet", () => {
    const { run, ids, ctx } = setup({ release: "a", autoWithdraw: false });
    expect(M.applyInput(run, { userId: "ana", pieceId: ids.confirm }, ctx).error).toBe("NotAllowed");
    const r = click(run, ids.b, ctx).run;
    expect(look(r, ids.b)).toBe("selected");
    expect(r.outcome).toBeNull();
    expect(r.kindState.phase).toBe(PHASES.AWAIT_WITHDRAW);
    expect(r.narration.at(-1).text).toBe("MH.TextSelected");
  });

  it("step 2 when they picked a loser: the machine is forced to drop the OTHER loser", () => {
    for (let i = 0; i < 20; i++) {
      const { run, ids, ctx } = setup({ release: "a", rng: seeded(i + 1) });
      const r = click(run, ids.b, ctx).run;
      expect(r.kindState.withdrawn).toBe(ids.c);
      expect(look(r, ids.c)).toBe("withdrawn");
      expect(look(r, ids.a)).toBe("unlit"); // the release never lights
    }
  });

  it("step 2 when they picked the release: one of the two losers, at random — and it ALWAYS withdraws", () => {
    const seen = new Set();
    const rng = seeded(11);
    for (let i = 0; i < 40; i++) {
      const { run, ids, ctx } = setup({ release: "a", rng });
      const r = click(run, ids.a, ctx).run;
      expect([ids.b, ids.c]).toContain(r.kindState.withdrawn);
      seen.add(r.kindState.withdrawn === ids.b ? "b" : "c");
    }
    expect(seen).toEqual(new Set(["b", "c"]));
  });

  it("the withdrawn control is dead; players can move the selection to the unlit one (live, no request)", () => {
    const { run, ids, ctx } = setup({ release: "a" });
    let r = click(run, ids.b, ctx).run; // c withdrawn
    expect(M.applyInput(r, { userId: "ben", pieceId: ids.c }, ctx).error).toBe("NotAllowed");
    const moved = click(r, ids.a, ctx, "ben");
    expect(moved.request).toBeUndefined();
    r = moved.run;
    expect(look(r, ids.a)).toBe("selected");
    expect(look(r, ids.b)).toBe("unlit");
    expect(r.kindState.selected).toBe(ids.a);
  });

  it("step 3: Confirm is FINAL — a request; on GM approval switching to the release releases", () => {
    const { run, ids, ctx } = setup({ release: "a" });
    let r = click(run, ids.b, ctx).run;
    r = click(r, ids.a, ctx).run;
    const req = M.applyInput(r, { userId: "ana", pieceId: ids.confirm }, ctx);
    expect(req.request.final).toBe(true);
    expect(req.run.outcome).toBeNull();
    expect(M.viewFor(req.run, ANA, ctx).waiting).toBe(true);
    const done = M.approveRequest(req.run, req.request.id, ctx).run;
    expect(done.outcome).toBe("released");
    expect(done.narration.at(-1).text).toBe("MH.TextReleased");
    expect(M.viewFor(done, ANA, ctx).pieces.some(p => p.clickable)).toBe(false); // over
  });

  it("keeping a losing pick purges; the GM rejecting a Confirm changes nothing", () => {
    const { run, ids, ctx } = setup({ release: "a" });
    let r = click(run, ids.b, ctx).run;
    const req = M.applyInput(r, { userId: "ana", pieceId: ids.confirm }, ctx);
    expect(M.rejectRequest(req.run, req.request.id, ctx).run.outcome).toBeNull();
    expect(M.approveRequest(req.run, req.request.id, ctx).run.outcome).toBe("purged");
  });

  it("GM 'Purge now' ends it at any step; 'Withdraw' is offered when the withdraw is manual", () => {
    const { run, ids, ctx } = setup({ release: "a", autoWithdraw: false });
    expect(M.viewFor(run, GM, ctx).kindActions.map(a => a.name)).toEqual(["purge"]);
    let r = click(run, ids.b, ctx).run;
    expect(M.viewFor(r, GM, ctx).kindActions.map(a => a.name)).toEqual(["withdraw", "purge"]);
    r = M.kindAction(r, "withdraw", {}, ctx).run;
    expect(r.kindState.withdrawn).toBe(ids.c);
    r = M.kindAction(r, "purge", {}, ctx).run;
    expect(r.outcome).toBe("purged");
    expect(M.viewFor(r, GM, ctx).kindActions).toEqual([]);
  });

  it("on a GM screen that lost the secret: status says so and 'pick release' is offered before the selection", () => {
    const { run, ctx } = setup({ release: "a" });
    const other = { kinds, secrets: { def: {}, run: {} } };
    const v = M.viewFor(run, GM, other);
    expect(v.kindStatus).toBe("noRelease");
    expect(v.kindActions.map(a => a.name)).toContain("pickRelease");
    const r = M.kindAction(run, "pickRelease", {}, other).run;
    expect(other.secrets.run.release).toBeTruthy();
    expect(M.viewFor(r, GM, ctx).kindStatus).toBe("select");
  });

  it("the odds are honest: staying wins about 1/3, switching about 2/3", () => {
    const rng = seeded(2024);
    let stay = 0, swap = 0;
    const N = 3000;
    for (let i = 0; i < N; i++) {
      for (const mode of ["stay", "swap"]) {
        const { run, ids, ctx } = setup({ release: "random", rng });
        const list = [ids.a, ids.b, ids.c];
        const first = list[Math.floor(rng() * 3)];
        let r = click(run, first, ctx).run;
        if (mode === "swap") {
          const other = list.find(x => x !== first && x !== r.kindState.withdrawn);
          r = click(r, other, ctx).run;
        }
        const req = M.applyInput(r, { userId: "ana", pieceId: ids.confirm }, ctx);
        const done = M.approveRequest(req.run, req.request.id, ctx).run;
        if (done.outcome === "released") mode === "stay" ? stay++ : swap++;
      }
    }
    expect(stay / N).toBeGreaterThan(0.28);
    expect(stay / N).toBeLessThan(0.39);
    expect(swap / N).toBeGreaterThan(0.61);
    expect(swap / N).toBeLessThan(0.72);
  });
});

describe("Monty Hall gate — 'changing always wins' (the Armory's rule, the default)", () => {
  const finishWith = (run, ctx, ids, first, change) => {
    let r = click(run, ids[first], ctx).run;
    if (change) r = click(r, [ids.a, ids.b, ids.c].find((id) => id !== ids[first] && id !== r.kindState.withdrawn), ctx, "ben").run;
    const res = click(r, ids.confirm, ctx);
    return M.approveRequest(res.run, res.request.id, { ...ctx, user: GM }).run;
  };

  it("is the default for a new gate and needs no secret release", () => {
    const def = montyHallPuzzle();
    expect(def.kindConfig.rule ?? "switchWins").toBe("switchWins");
    const { run, ctx } = setup({ rule: null });
    expect(ctx.secrets.run.release).toBeUndefined();
    expect(MontyHallKind.status(run, ctx)).toBe(PHASES.SELECT);
    expect(MontyHallKind.gmActions.pickRelease.available(run, ctx)).toBe(false);
  });

  it("changing away from the first selection ALWAYS releases; keeping it ALWAYS purges", () => {
    for (let seed = 1; seed <= 60; seed++) {
      for (const first of ["a", "b", "c"]) {
        const a = setup({ rule: "switchWins", rng: seeded(seed) });
        expect(finishWith(a.run, a.ctx, a.ids, first, true).outcome).toBe("released");
        const b = setup({ rule: "switchWins", rng: seeded(seed) });
        expect(finishWith(b.run, b.ctx, b.ids, first, false).outcome).toBe("purged");
      }
    }
  });

  it("players can change their mind as often as they like before Confirm (back to the first = purge)", () => {
    const { run, ids, ctx } = setup({ rule: "switchWins", rng: seeded(3) });
    let r = click(run, ids.a, ctx).run;
    const other = [ids.b, ids.c].find((id) => id !== r.kindState.withdrawn);
    for (const id of [other, ids.a, other, ids.a]) {
      expect(M.isClickableBy(r, r.pieces.find((p) => p.id === id), { id: "ben", isGM: false }, ctx)).toBe(true);
      r = click(r, id, ctx, "ben").run;
      expect(look(r, id)).toBe("selected");
      expect(r.kindState.selected).toBe(id);
    }
    expect(M.applyInput(r, { userId: "ben", pieceId: r.kindState.withdrawn }, ctx).error).toBe("NotAllowed");
    const res = click(r, ids.confirm, ctx);
    expect(M.approveRequest(res.run, res.request.id, { ...ctx, user: GM }).run.outcome).toBe("purged");
  });

  it("the GM sees which control wins as soon as one is withdrawn", () => {
    const { run, ids, ctx } = setup({ rule: "switchWins", rng: seeded(5) });
    expect(MontyHallKind.gmMarks(run, ctx)).toEqual({});
    const r = click(run, ids.b, ctx).run;
    const winner = [ids.a, ids.c].find((id) => id !== r.kindState.withdrawn);
    expect(MontyHallKind.gmMarks(r, ctx)).toEqual({ [winner]: "release" });
  });
});
