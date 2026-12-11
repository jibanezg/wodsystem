/**
 * Combat movement by dragging (no Move action): per-round walk / jog / run limit.
 * Drives MovementTracker.onPreMoveToken — the preMoveToken hook Foundry calls for every drag.
 */
import { MovementTracker } from '../../../module/combat/movement-tracker.js';

const levels = (damage = 0) => Array.from({ length: 7 }, (_, i) => ({ index: i, marked: i < damage }));

function makeToken({ id = "tok", dexterity = 3, damage = 0, effects = [], units = "m" } = {}) {
  const actor = {
    id: `actor-${id}`, name: "Runner", type: "Mortal",
    system: {
      attributes: { physical: { Dexterity: dexterity, Strength: 2, Stamina: 2 } },
      abilities: {},
      miscellaneous: { health: { levels: levels(damage), derived: { isIncapacitated: false } } },
    },
    items: [], effects,
  };
  return { id, name: "Runner", actor, parent: { id: "scene", grid: { units } } };
}

// distances in scene units (metres); 1 yd = 0.9144 m
const yd = (y) => y * 0.9144;
const move = (historyYards, thisMoveYards, method = "dragging") => ({
  method,
  history: { distance: yd(historyYards) },
  passed: { distance: yd(thisMoveYards), waypoints: [{ action: "walk" }] },
  pending: { distance: 0, waypoints: [] },
});

beforeEach(() => {
  globalThis.ui = { notifications: { warn: vi.fn() } };
  game.i18n.format = vi.fn((key, data) => `${key} ${JSON.stringify(data)}`);
  game.combat = { started: true, combatants: [{ tokenId: "tok", sceneId: "scene" }] };
});

describe("MovementTracker — per-round limit (Dex 3: walk 7, jog 15, run 29 yd)", () => {
  it("allows walking, jogging and running up to the run distance", () => {
    expect(MovementTracker.onPreMoveToken(makeToken(), move(0, 7))).toBeUndefined();
    expect(MovementTracker.onPreMoveToken(makeToken(), move(10, 19))).toBeUndefined(); // 29 total
  });

  it("refuses a move that goes past the run distance, counting earlier moves this round", () => {
    expect(MovementTracker.onPreMoveToken(makeToken(), move(20, 10))).toBe(false); // 30 > 29
    expect(ui.notifications.warn).toHaveBeenCalled();
  });

  it("once the run distance is used up, no further movement", () => {
    expect(MovementTracker.onPreMoveToken(makeToken(), move(29, 1))).toBe(false);
  });

  it("Injured or worse: half rate (run 14.5 yd)", () => {
    expect(MovementTracker.onPreMoveToken(makeToken({ damage: 3 }), move(0, 15))).toBe(false);
    expect(MovementTracker.onPreMoveToken(makeToken({ id: "tok", damage: 3 }), move(0, 14))).toBeUndefined();
  });

  it("stunned (can't act): can't move either", () => {
    const stunned = makeToken({ effects: [{ disabled: false, flags: { wodsystem: { conditionId: "stunned", blocksActions: true } } }] });
    expect(MovementTracker.onPreMoveToken(stunned, move(0, 1))).toBe(false);
  });

  it("knocked down / grappled: can't move at all", () => {
    const pinned = makeToken({ effects: [{ disabled: false, flags: { wodsystem: { isImmobilized: true } } }] });
    expect(MovementTracker.onPreMoveToken(pinned, move(0, 1))).toBe(false);
  });

  it("not limited outside combat, for non-combatants, or for GM placement through the config", () => {
    expect(MovementTracker.onPreMoveToken(makeToken(), move(0, 100, "config"))).toBeUndefined();
    game.combat = { started: true, combatants: [] };
    expect(MovementTracker.onPreMoveToken(makeToken(), move(0, 100))).toBeUndefined();
    game.combat = null;
    expect(MovementTracker.onPreMoveToken(makeToken(), move(0, 100))).toBeUndefined();
  });
});

describe("movementActionPenalty (M20)", async () => {
  const { movementRates, movementActionPenalty } = await import('../../../module/combat/domain/movement-rates.js');
  const r = movementRates({ dexterity: 3 }); // run 29 → half 14.5
  it("free up to half the running distance, then 1 die per full yard beyond", () => {
    expect(movementActionPenalty(14.5, r)).toBe(0);
    expect(movementActionPenalty(15, r)).toBe(0);   // half a yard over: no full yard yet
    expect(movementActionPenalty(15.5, r)).toBe(1);
    expect(movementActionPenalty(29, r)).toBe(14);
  });
});

describe("Undo movement (token HUD)", () => {
  const tokenWith = (ids) => ({
    _source: { _movementHistory: ids.flatMap(id => [{ movementId: id }, { movementId: id }]) },
    revertRecordedMovement: vi.fn(async () => true),
  });

  it("undo last move reverts the most recent drag; 'back to round start' reverts the first", async () => {
    const tok = tokenWith(["m1", "m2", "m3"]);
    await MovementTracker.undoMovement(tok, "last");
    expect(tok.revertRecordedMovement).toHaveBeenLastCalledWith("m3");
    await MovementTracker.undoMovement(tok, "all");
    expect(tok.revertRecordedMovement).toHaveBeenLastCalledWith("m1");
  });

  it("nothing moved this round: says so, does nothing", async () => {
    const tok = tokenWith([]);
    game.i18n.localize = vi.fn((k) => k);
    expect(await MovementTracker.undoMovement(tok, "last")).toBe(false);
    expect(tok.revertRecordedMovement).not.toHaveBeenCalled();
  });
});
