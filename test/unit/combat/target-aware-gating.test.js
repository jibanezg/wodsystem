/**
 * STORY 11-1 — Target-Aware Maneuver Gating
 * Tests that maneuver gates correctly filter based on target conditions.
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
      attributes: { dexterity: 4, strength: 3, stamina: 2, ...(overrides.attributes ?? {}) },
      abilities: { brawl: overrides.brawl ?? 4, melee: 1, athletics: 2, ...(overrides.abilities ?? {}) },
      specialties: {},
      health: { derived: { currentPenalty: 0 } },
    },
    effects: overrides.effects ?? [],
    items: overrides.items ?? [],
    capabilities: overrides.capabilities ?? {},
  };
}

function makeTargetSnapshot(conditions = {}) {
  const effects = [];
  if (conditions.grappled) {
    effects.push({ disabled: false, flags: { wodsystem: { coreEffectId: "grappled", blocksActions: true, isImmobilized: true } } });
  }
  if (conditions.held) {
    effects.push({ disabled: false, flags: { wodsystem: { coreEffectId: "held", blocksActions: true, isImmobilized: true } } });
  }
  if (conditions.stunned) {
    effects.push({ disabled: false, flags: { wodsystem: { coreEffectId: "stunned", blocksActions: true } } });
  }
  if (conditions.immobilized) {
    effects.push({ disabled: false, flags: { wodsystem: { coreEffectId: "immobilized", isImmobilized: true } } });
  }
  return {
    system: { attributes: { dexterity: 2, strength: 2 }, abilities: { brawl: 1 }, specialties: {}, health: { derived: { currentPenalty: 0 } } },
    effects,
    items: [],
    capabilities: {},
  };
}

describe("Target-Aware Maneuver Gating (STORY 11-1)", () => {
  let registry;

  beforeEach(() => {
    registry = makeRegistry();
  });

  describe("body-slam gate", () => {
    it("passes when Brawl 3+ and target is grappled", () => {
      const snap = makeSnapshot({ brawl: 3 });
      const ctx = { targetGrappled: true };
      const available = registry.getAvailable("attack-cqc", snap, ctx);
      const bodySlam = available.find(m => m.id === "body-slam");
      expect(bodySlam).toBeDefined();
    });

    it("fails when Brawl 3+ but target is NOT grappled", () => {
      const snap = makeSnapshot({ brawl: 3 });
      const ctx = { targetGrappled: false };
      const available = registry.getAvailable("attack-cqc", snap, ctx);
      const bodySlam = available.find(m => m.id === "body-slam");
      expect(bodySlam).toBeUndefined();
    });

    it("fails when Brawl < 3 even if target is grappled", () => {
      const snap = makeSnapshot({ brawl: 2 });
      const ctx = { targetGrappled: true };
      const available = registry.getAvailable("attack-cqc", snap, ctx);
      const bodySlam = available.find(m => m.id === "body-slam");
      expect(bodySlam).toBeUndefined();
    });
  });

  describe("curbstomp gate", () => {
    it("passes when Brawl 3+ and target is stunned", () => {
      const snap = makeSnapshot({ brawl: 3 });
      const targetSnap = makeTargetSnapshot({ stunned: true });
      const ctx = { targetSnapshot: targetSnap };
      const available = registry.getAvailable("attack-cqc", snap, ctx);
      const curbstomp = available.find(m => m.id === "curbstomp");
      expect(curbstomp).toBeDefined();
    });

    it("passes when Brawl 3+ and target is immobilized", () => {
      const snap = makeSnapshot({ brawl: 3 });
      const targetSnap = makeTargetSnapshot({ immobilized: true });
      const ctx = { targetSnapshot: targetSnap };
      const available = registry.getAvailable("attack-cqc", snap, ctx);
      const curbstomp = available.find(m => m.id === "curbstomp");
      expect(curbstomp).toBeDefined();
    });

    it("fails when Brawl 3+ but target is healthy", () => {
      const snap = makeSnapshot({ brawl: 3 });
      const targetSnap = makeTargetSnapshot({});
      const ctx = { targetSnapshot: targetSnap };
      const available = registry.getAvailable("attack-cqc", snap, ctx);
      const curbstomp = available.find(m => m.id === "curbstomp");
      expect(curbstomp).toBeUndefined();
    });
  });

  describe("punch gate (no target requirement)", () => {
    it("passes regardless of target state", () => {
      const snap = makeSnapshot();
      const available = registry.getAvailable("attack-cqc", snap, {});
      const punch = available.find(m => m.id === "punch");
      expect(punch).toBeDefined();
    });

    it("still passes when target is grappled (irrelevant to punch)", () => {
      const snap = makeSnapshot();
      const ctx = { targetGrappled: true, targetStunned: true };
      const available = registry.getAvailable("attack-cqc", snap, ctx);
      const punch = available.find(m => m.id === "punch");
      expect(punch).toBeDefined();
    });
  });

  describe("hasTargetCondition utility", () => {
    it("detects blocksActions on target", () => {
      const targetSnap = makeTargetSnapshot({ stunned: true });
      expect(ManeuverRegistry.hasTargetCondition(targetSnap, "blocksActions")).toBe(true);
    });

    it("detects isImmobilized on target", () => {
      const targetSnap = makeTargetSnapshot({ immobilized: true });
      expect(ManeuverRegistry.hasTargetCondition(targetSnap, "isImmobilized")).toBe(true);
    });

    it("returns false for healthy target", () => {
      const targetSnap = makeTargetSnapshot({});
      expect(ManeuverRegistry.hasTargetCondition(targetSnap, "blocksActions")).toBe(false);
      expect(ManeuverRegistry.hasTargetCondition(targetSnap, "isImmobilized")).toBe(false);
    });
  });
});
