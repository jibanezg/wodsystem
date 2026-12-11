/**
 * Automated creature powers — Deadly Demise (cascade), Musk, mutagenic burst.
 * Fixtures follow the Anastasia Reverant (4 dice lethal, ~2 m, chains) and Mutator (3 m burst).
 */
import { describe, it, expect } from "vitest";
import {
  deadlyDemiseConfig, muskConfig, mutagenConfig, detectDeaths, deadlyDemiseTargets, muskAffected,
  mutagenDifficulty, hasImpediment, inRadius, netAfterSoak,
} from "../../../module/combat/domain/creature-powers.js";

const levels = (n, damage = 0) => Array.from({ length: n }, (_, i) => ({ index: i, name: `L${i}`, penalty: 0, damageType: i < damage ? "lethal" : null, marked: i < damage }));

function creature(id, { x = 0, sa = [], hl = 1, damage = 0, base = "reverant", flaws = [] } = {}) {
  return { id, x, baseActorId: base, system: { miscellaneous: { health: { levels: levels(hl, damage) }, flaws }, advantages: { sAdvantages: sa } } };
}
const reverantSA = [
  { name: "Deadly Demise", points: 2, radiusMeters: 2, chain: true },
  { name: "Musk", rangeMeters: 6 },
];
const reverant = (id, x, dead = false) => creature(id, { x, sa: reverantSA, hl: 1, damage: dead ? 1 : 0 });
const pc = (id, x, opts = {}) => creature(id, { x, hl: 7, base: `pc-${id}`, ...opts });

// 1-D board: distance = |dx| metres; walls = set of blocked pairs
const board = (walls = new Set()) => ({
  distanceMeters: (a, b) => Math.abs(a.x - b.x),
  isBlocked: (a, b) => walls.has([a.id, b.id].sort().join("|")),
});

describe("config from Special Advantage entries", () => {
  it("Deadly Demise: M20 value table, book radius, cascade flag", () => {
    expect(deadlyDemiseConfig(reverant("r", 0).system)).toEqual({ dice: 4, damageType: "L", radiusMeters: 2, chain: true });
    expect(deadlyDemiseConfig(creature("x", { sa: [{ name: "Deadly Demise", points: 6, aggravated: true }] }).system))
      .toEqual({ dice: 6, damageType: "A", radiusMeters: 9, chain: false });
    expect(deadlyDemiseConfig(pc("p", 0).system)).toBeNull();
  });

  it("Musk range and the mutagen radius", () => {
    expect(muskConfig(reverant("r", 0).system)).toEqual({ rangeMeters: 6, difficulty: 2 });
    expect(mutagenConfig(creature("m", { sa: [{ name: "The Mutagen", mutagen: { radiusMeters: 3 } }] }).system).radiusMeters).toBe(3);
    expect(mutagenConfig(pc("p", 0).system)).toBeNull();
  });
});

describe("detectDeaths", () => {
  it("fires only on the alive → 0 transition, never on first sight", () => {
    const r = reverant("r", 0, true);
    expect(detectDeaths(new Map(), [r]).died).toHaveLength(0);            // first sighting: baseline only
    expect(detectDeaths(new Map([["r", 1]]), [r]).died.map(c => c.id)).toEqual(["r"]);
    expect(detectDeaths(new Map([["r", 0]]), [r]).died).toHaveLength(0);  // already dead: no second blast
  });
});

describe("Deadly Demise targets", () => {
  it("a kill cascades through nearby Reverants and hits everyone else in 2 m", () => {
    const source = reverant("r1", 0, true);
    const kin = reverant("r2", 1.5);
    const far = reverant("r3", 5);
    const hero = pc("hero", 1);
    const { detonate, damage } = deadlyDemiseTargets(source, [source, kin, far, hero], board());
    expect(detonate.map(c => c.id)).toEqual(["r2"]);
    expect(damage.map(c => c.id)).toEqual(["hero"]);
  });

  it("a closed door shields whoever is behind it", () => {
    const source = reverant("r1", 0, true);
    const hero = pc("hero", 1);
    expect(deadlyDemiseTargets(source, [hero], board(new Set(["hero|r1"]))).damage).toHaveLength(0);
  });

  it("the dead take nothing more", () => {
    const source = reverant("r1", 0, true);
    expect(deadlyDemiseTargets(source, [reverant("r2", 1, true)], board()).detonate).toHaveLength(0);
  });

  it("without the cascade flag, kin just take damage", () => {
    const sa = [{ name: "Deadly Demise", points: 2, radiusMeters: 2 }];
    const source = creature("a", { sa, damage: 1 });
    const kin = creature("b", { x: 1, sa });
    const { detonate, damage } = deadlyDemiseTargets(source, [kin], board());
    expect(detonate).toHaveLength(0);
    expect(damage.map(c => c.id)).toEqual(["b"]);
  });

  it("soak never makes damage negative", () => {
    expect(netAfterSoak(3, 1)).toBe(2);
    expect(netAfterSoak(2, 5)).toBe(0);
  });
});

describe("Musk", () => {
  it("affects everyone within range with an open span, never stacks, spares the Reverants", () => {
    const creatures = [reverant("r1", 0), reverant("r2", 1), pc("near", 4), pc("far", 8), pc("walled", 2)];
    const affected = muskAffected(creatures, board(new Set(["r1|walled", "r2|walled"])));
    expect([...affected].sort()).toEqual(["near"]);
  });

  it("a dead Reverant no longer reeks", () => {
    expect(muskAffected([reverant("r1", 0, true), pc("near", 1)], board()).size).toBe(0);
  });
});

describe("Mutagen", () => {
  it("difficulty 6, +1 per earlier exposure this scene, capped at 10", () => {
    expect(mutagenDifficulty(0)).toBe(6);
    expect(mutagenDifficulty(2)).toBe(8);
    expect(mutagenDifficulty(9)).toBe(10);
  });

  it("Impediments don't stack", () => {
    expect(hasImpediment(pc("p", 0, { flaws: [{ name: "Impediment", value: 4 }] }).system)).toBe(true);
    expect(hasImpediment(pc("p", 0).system)).toBe(false);
  });

  it("burst radius is 3 m", () => {
    const m = creature("m", { sa: [{ name: "The Mutagen", mutagen: { radiusMeters: 3 } }], damage: 1 });
    expect(inRadius(m, [m, pc("a", 2.5), pc("b", 3.5)], 3, board()).map(x => x.creature.id)).toEqual(["a"]);
  });
});
