/**
 * Assimilate (Anastasia bestiary, Assimilator) — rules as written:
 * fires at ≤3 Health Levels left, peer of its own kind within 2 m with an open span,
 * total reset for the feeder, the peer is consumed, the dead are no use.
 */
import { describe, it, expect } from "vitest";
import {
  assimilateConfig, remainingHealthLevels, needsAssimilate, pickPeer, kindKey,
  restoredHealth, consumedHealth, toMeters,
} from "../../../module/combat/domain/assimilate.js";

const NINE = ["Bruised", "Hurt", "Injured", "Wounded", "Mauled", "Mauled", "Mauled", "Crippled", "Incapacitated"];

/** An Assimilator token with `damage` levels marked. */
function assimilator(id, damage, { enabled = true, group = "", baseActorId = "assimilator", x = 0 } = {}) {
  const levels = NINE.map((name, index) => ({
    index, name, penalty: index >= 1 ? -1 : 0, damageType: index < damage ? "lethal" : null, marked: index < damage,
  }));
  return {
    id, baseActorId, x,
    system: {
      miscellaneous: { health: { levels } },
      advantages: { assimilate: { enabled, threshold: 3, rangeMeters: 2, group } },
    },
  };
}

// 1-D board: distance = |x difference| metres; a "wall" set blocks named pairs
const board = (walls = new Set()) => ({
  distanceMeters: (a, b) => Math.abs(a.x - b.x),
  isBlocked: (a, b) => walls.has([a.id, b.id].sort().join("|")),
});

describe("Assimilate — trigger", () => {
  it("disabled creatures never assimilate", () => {
    expect(assimilateConfig(assimilator("a", 7, { enabled: false }).system)).toBeNull();
    expect(needsAssimilate(assimilator("a", 7, { enabled: false }).system)).toBe(false);
  });

  it("six damage on a fresh one leaves three levels — it fires", () => {
    const a = assimilator("a", 6);
    expect(remainingHealthLevels(a.system)).toBe(3);
    expect(needsAssimilate(a.system)).toBe(true);
  });

  it("five damage (four left) — not yet", () => {
    expect(needsAssimilate(assimilator("a", 5).system)).toBe(false);
  });

  it("nine damage kills it outright — the dead don't assimilate", () => {
    expect(needsAssimilate(assimilator("a", 9).system)).toBe(false);
  });
});

describe("Assimilate — choosing the peer", () => {
  it("takes the nearest living one of its kind within 2 m, regardless of the peer's health", () => {
    const feeder = assimilator("a", 7, { x: 0 });
    const fresh = assimilator("b", 0, { x: 1.5 });
    const dying = assimilator("c", 8, { x: 1 });
    const match = pickPeer(feeder, [feeder, fresh, dying], board());
    expect(match.peer.id).toBe("c"); // nearest wins; a dying peer serves as well as a fresh one
  });

  it("a peer 2.5 m away is out of range", () => {
    const feeder = assimilator("a", 7, { x: 0 });
    expect(pickPeer(feeder, [assimilator("b", 0, { x: 2.5 })], board())).toBeNull();
  });

  it("a closed door cancels it however short the gap", () => {
    const feeder = assimilator("a", 7, { x: 0 });
    const peer = assimilator("b", 0, { x: 1 });
    expect(pickPeer(feeder, [peer], board(new Set(["a|b"])))).toBeNull();
  });

  it("corpses don't feed it", () => {
    const feeder = assimilator("a", 7, { x: 0 });
    expect(pickPeer(feeder, [assimilator("b", 9, { x: 1 })], board())).toBeNull();
  });

  it("it feeds only on its own kind (same actor, or same Kind name)", () => {
    const feeder = assimilator("a", 7, { x: 0 });
    const otherCreature = assimilator("b", 0, { x: 1, baseActorId: "subjugator" });
    expect(pickPeer(feeder, [otherCreature], board())).toBeNull();

    const grouped = assimilator("g1", 7, { x: 0, group: "Paragon Pack", baseActorId: "assimilator-a" });
    const kin = assimilator("g2", 0, { x: 1, group: "paragon pack", baseActorId: "assimilator-b" });
    expect(kindKey(grouped)).toBe(kindKey(kin));
    expect(pickPeer(grouped, [kin], board()).peer.id).toBe("g2");
  });

  it("a lone Assimilator cannot be restored", () => {
    const feeder = assimilator("a", 7);
    expect(pickPeer(feeder, [feeder], board())).toBeNull();
  });
});

describe("Assimilate — outcome", () => {
  it("the reset is total: every level cleared, back to 9", () => {
    const r = restoredHealth(assimilator("a", 8).system);
    expect(r.levels.filter(l => l.marked)).toHaveLength(0);
    expect(r.levels).toHaveLength(9);
    expect(r.derived.totalDamage).toBe(0);
    expect(r.derived.isIncapacitated).toBe(false);
  });

  it("the peer is consumed: every level filled, keeping existing damage types", () => {
    const peerSystem = assimilator("b", 2).system;
    peerSystem.miscellaneous.health.levels[0].damageType = "B";
    const c = consumedHealth(peerSystem);
    expect(c.levels.every(l => l.marked)).toBe(true);
    expect(c.levels[0].damageType).toBe("bashing");
    expect(c.levels[8].damageType).toBe("lethal");
    expect(c.derived.isIncapacitated).toBe(true);
    expect(remainingHealthLevels({ miscellaneous: { health: { levels: c.levels } } })).toBe(0);
  });
});

describe("toMeters", () => {
  it("converts common scene units", () => {
    expect(toMeters(2, "m")).toBe(2);
    expect(toMeters(5, "ft")).toBeCloseTo(1.524);
    expect(toMeters(2, "yd")).toBeCloseTo(1.8288);
    expect(toMeters(3, "")).toBe(3);
  });
});
