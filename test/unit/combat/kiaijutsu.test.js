/**
 * STORY 11-5 — Kiaijutsu Three Modes
 */
import { ManeuverRegistry, registerManeuvers } from "../../../module/combat/domain/maneuver-registry.js";
import { CombatMemory } from "../../../module/combat/domain/combat-memory.js";

function makeRegistry() {
  const r = new ManeuverRegistry();
  registerManeuvers(r);
  return r;
}

function makeSnapshot(overrides = {}) {
  return {
    id: "actor-do",
    system: {
      attributes: {
        dexterity: 3, strength: 3, stamina: overrides.stamina ?? 3,
        manipulation: overrides.manipulation ?? 2, charisma: overrides.charisma ?? 2,
      },
      abilities: { do: overrides.do ?? 3, brawl: 2 },
      specialties: {},
      health: { derived: { currentPenalty: 0 } },
    },
    effects: [],
    items: [],
    capabilities: {},
    // CombatMemory reads from actor flags
    flags: { wodsystem: { combatMemory: overrides.combatMemory ?? {} } },
    getFlag: function(scope, key) { return this.flags?.[scope]?.[key]; },
  };
}

describe("Kiaijutsu Three Modes (STORY 11-5)", () => {
  let registry;

  beforeEach(() => {
    registry = makeRegistry();
  });

  describe("all 3 modes appear in picker", () => {
    it("shows all 3 kiaijutsu variants when Do 2+ and no cooldown", () => {
      const snap = makeSnapshot({ do: 3 });
      const available = registry.getAvailable("attack-cqc", snap, { currentRound: 1 });
      const ids = available.map(m => m.id);
      expect(ids).toContain("kiaijutsu-stamina");
      expect(ids).toContain("kiaijutsu-terror");
      expect(ids).toContain("kiaijutsu-eloquence");
    });

    it("hides all 3 when Do < 2", () => {
      const snap = makeSnapshot({ do: 1 });
      const available = registry.getAvailable("attack-cqc", snap, { currentRound: 1 });
      const ids = available.map(m => m.id);
      expect(ids).not.toContain("kiaijutsu-stamina");
      expect(ids).not.toContain("kiaijutsu-terror");
      expect(ids).not.toContain("kiaijutsu-eloquence");
    });
  });

  describe("correct pools and difficulties", () => {
    it("kiaijutsu-stamina: Sta+Do, diff 7", () => {
      const snap = makeSnapshot({ do: 3, stamina: 4 });
      const config = registry.compute("kiaijutsu-stamina", snap, {});
      expect(config.pool).toBe(7); // Sta(4) + Do(3)
      expect(config.difficulty).toBe(7);
      expect(config.damagePool).toBe(0);
    });

    it("kiaijutsu-terror: Manip+Do, diff 8", () => {
      const snap = makeSnapshot({ do: 3, manipulation: 3 });
      const config = registry.compute("kiaijutsu-terror", snap, {});
      expect(config.pool).toBe(6); // Manip(3) + Do(3)
      expect(config.difficulty).toBe(8);
      expect(config.damagePool).toBe(0);
    });

    it("kiaijutsu-eloquence: Cha+Do, diff 8", () => {
      const snap = makeSnapshot({ do: 3, charisma: 4 });
      const config = registry.compute("kiaijutsu-eloquence", snap, {});
      expect(config.pool).toBe(7); // Cha(4) + Do(3)
      expect(config.difficulty).toBe(8);
      expect(config.damagePool).toBe(0);
    });
  });

  describe("shared cooldown", () => {
    it("all 3 unavailable after using kiaijutsu-stamina", () => {
      // Simulate cooldown: combatMemory has kiaijutsu cooldown at round 1
      const snap = makeSnapshot({
        do: 3,
        combatMemory: { cooldowns: { kiaijutsu: 1 } },
      });
      const available = registry.getAvailable("attack-cqc", snap, { currentRound: 2 });
      const ids = available.map(m => m.id);
      expect(ids).not.toContain("kiaijutsu-stamina");
      expect(ids).not.toContain("kiaijutsu-terror");
      expect(ids).not.toContain("kiaijutsu-eloquence");
    });

    it("all 3 have cooldownKey = kiaijutsu", () => {
      const stamina = registry.get("kiaijutsu-stamina");
      const terror = registry.get("kiaijutsu-terror");
      const eloquence = registry.get("kiaijutsu-eloquence");
      expect(stamina.cooldownKey).toBe("kiaijutsu");
      expect(terror.cooldownKey).toBe("kiaijutsu");
      expect(eloquence.cooldownKey).toBe("kiaijutsu");
    });
  });

  describe("no damage for any mode", () => {
    it("all 3 have damagePool 0", () => {
      const snap = makeSnapshot({ do: 3 });
      for (const id of ["kiaijutsu-stamina", "kiaijutsu-terror", "kiaijutsu-eloquence"]) {
        const config = registry.compute(id, snap, {});
        expect(config.damagePool).toBe(0);
      }
    });
  });

  describe("alias backward compat", () => {
    it("'kiaijutsu' alias resolves to kiaijutsu-stamina", () => {
      const def = registry.get("kiaijutsu");
      expect(def).not.toBeNull();
      expect(def.label).toContain("Stamina");
    });
  });
});
