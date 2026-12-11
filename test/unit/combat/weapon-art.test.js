/**
 * STORY 11-4 — Weapon Art Do Technique
 */
import { ManeuverRegistry, registerManeuvers } from "../../../module/combat/domain/maneuver-registry.js";

function makeRegistry() {
  const r = new ManeuverRegistry();
  registerManeuvers(r);
  return r;
}

function makeSnapshot(overrides = {}) {
  return {
    system: {
      attributes: { dexterity: overrides.dexterity ?? 3, strength: 3, stamina: 2 },
      abilities: { do: overrides.do ?? 0, melee: overrides.melee ?? 0, brawl: 2 },
      specialties: {},
      health: { derived: { currentPenalty: 0 } },
    },
    effects: [],
    items: overrides.items ?? [],
    capabilities: {},
  };
}

describe("Weapon Art Do Technique (STORY 11-4)", () => {
  let registry;

  beforeEach(() => {
    registry = makeRegistry();
  });

  describe("gate", () => {
    const weaponCtx = { weaponDifficulty: 6, weaponDamage: 3 };

    it("passes when Do 3, Melee 2, weapon equipped", () => {
      const snap = makeSnapshot({ do: 3, melee: 2, dexterity: 3 });
      const available = registry.getAvailable("attack-melee", snap, weaponCtx);
      expect(available.find(m => m.id === "weapon-art")).toBeDefined();
    });

    it("fails when Do 2, Melee 4 (Do < Melee)", () => {
      const snap = makeSnapshot({ do: 2, melee: 4, dexterity: 3 });
      const available = registry.getAvailable("attack-melee", snap, weaponCtx);
      expect(available.find(m => m.id === "weapon-art")).toBeUndefined();
    });

    it("fails when Do < 2", () => {
      const snap = makeSnapshot({ do: 1, melee: 1, dexterity: 3 });
      const available = registry.getAvailable("attack-melee", snap, weaponCtx);
      expect(available.find(m => m.id === "weapon-art")).toBeUndefined();
    });

    it("fails when Melee = 0", () => {
      const snap = makeSnapshot({ do: 3, melee: 0, dexterity: 3 });
      const available = registry.getAvailable("attack-melee", snap, weaponCtx);
      expect(available.find(m => m.id === "weapon-art")).toBeUndefined();
    });

    it("passes when Do == Melee (equal pools)", () => {
      const snap = makeSnapshot({ do: 3, melee: 3, dexterity: 3 });
      const available = registry.getAvailable("attack-melee", snap, weaponCtx);
      expect(available.find(m => m.id === "weapon-art")).toBeDefined();
    });

    it("fails when no weapon equipped (no weaponDifficulty in context)", () => {
      const snap = makeSnapshot({ do: 3, melee: 2, dexterity: 3 });
      const available = registry.getAvailable("attack-melee", snap, {});
      expect(available.find(m => m.id === "weapon-art")).toBeUndefined();
    });
  });

  describe("difficulty", () => {
    it("computes weapon difficulty -1", () => {
      const snap = makeSnapshot({ do: 3, melee: 2, dexterity: 3 });
      const config = registry.compute("weapon-art", snap, { weaponDifficulty: 6 });
      expect(config.difficulty).toBe(5); // 6 - 1
    });

    it("computes weapon difficulty -1 for diff 7 weapon", () => {
      const snap = makeSnapshot({ do: 3, melee: 2, dexterity: 3 });
      const config = registry.compute("weapon-art", snap, { weaponDifficulty: 7 });
      expect(config.difficulty).toBe(6); // 7 - 1
    });

    it("defaults to 5 when no weapon context (base 6 - 1)", () => {
      const snap = makeSnapshot({ do: 3, melee: 2, dexterity: 3 });
      const config = registry.compute("weapon-art", snap, {});
      expect(config.difficulty).toBe(5); // default 6 - 1
    });
  });

  describe("damage type", () => {
    it("is lethal (B weapons become L)", () => {
      const snap = makeSnapshot({ do: 3, melee: 2, dexterity: 3 });
      const config = registry.compute("weapon-art", snap, {});
      expect(config.damageType).toBe("L");
    });
  });
});
