import { describe, it, expect } from 'vitest';
import { ManeuverRegistry, registerManeuvers } from '../../../module/combat/domain/maneuver-registry.js';

function makeSnapshot(overrides = {}) {
  return {
    system: {
      attributes: {
        dexterity: 3, strength: 3, stamina: 2, willpower: 5,
        ...overrides.attributes,
      },
      abilities: {
        melee: 3, brawl: 3, firearms: 2, athletics: 2, martialarts: 2,
        ...overrides.abilities,
      },
      health: { derived: { currentPenalty: 0 } },
    },
    items: overrides.items ?? [],
    effects: overrides.effects ?? [],
    capabilities: {
      aretePool: 0,
      canCountermagick: false,
      ...overrides.capabilities,
    },
  };
}

function gateEffect(effectId, gatesManeuvers) {
  return {
    flags: {
      wodsystem: {
        role: "gate",
        coreEffectId: effectId,
        gatesManeuvers,
      },
    },
  };
}

function conditionEffect(flagName) {
  return {
    flags: {
      wodsystem: {
        [flagName]: true,
      },
    },
  };
}

describe('ManeuverRegistry — hasGateEffect()', () => {
  it('returns true when gate-role effect includes maneuverId', () => {
    const snap = makeSnapshot({
      effects: [gateEffect("grappled", ["hold", "clinch"])],
    });
    expect(ManeuverRegistry.hasGateEffect(snap, "hold")).toBe(true);
    expect(ManeuverRegistry.hasGateEffect(snap, "clinch")).toBe(true);
  });

  it('returns false when maneuverId not in gatesManeuvers', () => {
    const snap = makeSnapshot({
      effects: [gateEffect("grappled", ["hold", "clinch"])],
    });
    expect(ManeuverRegistry.hasGateEffect(snap, "joint-lock")).toBe(false);
  });

  it('returns false when no effects', () => {
    expect(ManeuverRegistry.hasGateEffect(makeSnapshot(), "hold")).toBe(false);
  });

  it('returns false for non-gate role effects', () => {
    const snap = makeSnapshot({
      effects: [{
        flags: { wodsystem: { role: "modifier", gatesManeuvers: ["hold"] } },
      }],
    });
    expect(ManeuverRegistry.hasGateEffect(snap, "hold")).toBe(false);
  });

  it('handles multiple gate effects', () => {
    const snap = makeSnapshot({
      effects: [
        gateEffect("grappled", ["hold", "clinch"]),
        gateEffect("held", ["joint-lock", "shiv", "curbstomp", "escape-grapple", "release-grapple"]),
      ],
    });
    expect(ManeuverRegistry.hasGateEffect(snap, "hold")).toBe(true);
    expect(ManeuverRegistry.hasGateEffect(snap, "joint-lock")).toBe(true);
    expect(ManeuverRegistry.hasGateEffect(snap, "shiv")).toBe(true);
  });
});

describe('ManeuverRegistry — hasTargetCondition()', () => {
  it('returns true when target has the condition', () => {
    const targetSnap = makeSnapshot({ effects: [conditionEffect("blocksActions")] });
    expect(ManeuverRegistry.hasTargetCondition(targetSnap, "blocksActions")).toBe(true);
  });

  it('returns false when target lacks the condition', () => {
    expect(ManeuverRegistry.hasTargetCondition(makeSnapshot(), "blocksActions")).toBe(false);
  });

  it('returns false for null/undefined target', () => {
    expect(ManeuverRegistry.hasTargetCondition(null, "blocksActions")).toBe(false);
    expect(ManeuverRegistry.hasTargetCondition(undefined, "blocksActions")).toBe(false);
  });
});

describe('ManeuverRegistry — Gate-Dependent Maneuvers', () => {
  let registry;

  beforeEach(() => {
    registry = new ManeuverRegistry();
    registerManeuvers(registry);
  });

  describe('Grapple chain: Grappled → Hold/Clinch', () => {
    it('hold NOT available without Grappled effect', () => {
      const available = registry.getAvailable("attack-cqc", makeSnapshot());
      expect(available.some(m => m.id === "hold")).toBe(false);
    });

    it('hold available with Grappled effect', () => {
      const snap = makeSnapshot({
        effects: [gateEffect("grappled", ["hold", "clinch"])],
      });
      const available = registry.getAvailable("attack-cqc", snap);
      expect(available.some(m => m.id === "hold")).toBe(true);
    });

    it('clinch available with Grappled effect', () => {
      const snap = makeSnapshot({
        effects: [gateEffect("grappled", ["hold", "clinch"])],
      });
      const available = registry.getAvailable("attack-cqc", snap);
      expect(available.some(m => m.id === "clinch")).toBe(true);
    });

    it('hold computes Str + Brawl pool', () => {
      const snap = makeSnapshot({
        effects: [gateEffect("grappled", ["hold", "clinch"])],
      });
      const config = registry.compute("hold", snap);
      expect(config.pool).toBe(6); // Str 3 + Brawl 3
      expect(config.difficulty).toBe(6);
    });
  });

  describe('Grapple chain: Held → Joint Lock/Shiv/Curbstomp', () => {
    it('joint-lock available with Held effect', () => {
      const snap = makeSnapshot({
        effects: [gateEffect("held", ["joint-lock", "shiv", "curbstomp", "escape-grapple", "release-grapple"])],
      });
      const available = registry.getAvailable("attack-cqc", snap);
      expect(available.some(m => m.id === "joint-lock")).toBe(true);
    });

    it('joint-lock NOT available without Held effect', () => {
      const available = registry.getAvailable("attack-cqc", makeSnapshot());
      expect(available.some(m => m.id === "joint-lock")).toBe(false);
    });

    it('shiv requires Held effect AND equipped weapon', () => {
      // Held but no weapon = not available
      const noWeapon = makeSnapshot({
        effects: [gateEffect("held", ["joint-lock", "shiv", "curbstomp", "escape-grapple", "release-grapple"])],
      });
      const available1 = registry.getAvailable("attack-cqc", noWeapon);
      expect(available1.some(m => m.id === "shiv")).toBe(false);

      // Held with weapon = available
      const withWeapon = makeSnapshot({
        effects: [gateEffect("held", ["joint-lock", "shiv", "curbstomp", "escape-grapple", "release-grapple"])],
        items: [{ type: "weapon", system: { equipped: true } }],
      });
      const available2 = registry.getAvailable("attack-cqc", withWeapon);
      expect(available2.some(m => m.id === "shiv")).toBe(true);
    });

    it('escape-grapple available with Held effect', () => {
      const snap = makeSnapshot({
        effects: [gateEffect("held", ["joint-lock", "shiv", "curbstomp", "escape-grapple", "release-grapple"])],
      });
      const available = registry.getAvailable("attack-cqc", snap);
      expect(available.some(m => m.id === "escape-grapple")).toBe(true);
    });
  });

  describe('Curbstomp: gate OR target condition', () => {
    it('available when self has Held effect gating curbstomp', () => {
      const snap = makeSnapshot({
        effects: [gateEffect("held", ["joint-lock", "shiv", "curbstomp", "escape-grapple", "release-grapple"])],
      });
      const available = registry.getAvailable("attack-cqc", snap);
      expect(available.some(m => m.id === "curbstomp")).toBe(true);
    });

    it('available when target is stunned', () => {
      const snap = makeSnapshot();
      const targetSnap = makeSnapshot({ effects: [conditionEffect("blocksActions")] });
      const available = registry.getAvailable("attack-cqc", snap, { targetSnapshot: targetSnap });
      expect(available.some(m => m.id === "curbstomp")).toBe(true);
    });

    it('available when target is immobilized', () => {
      const snap = makeSnapshot();
      const targetSnap = makeSnapshot({ effects: [conditionEffect("isImmobilized")] });
      const available = registry.getAvailable("attack-cqc", snap, { targetSnapshot: targetSnap });
      expect(available.some(m => m.id === "curbstomp")).toBe(true);
    });

    it('NOT available without gate or target condition', () => {
      const available = registry.getAvailable("attack-cqc", makeSnapshot());
      expect(available.some(m => m.id === "curbstomp")).toBe(false);
    });
  });

  describe('Grappling (Initiator) gates', () => {
    it('hold available with Grappling effect', () => {
      const snap = makeSnapshot({
        effects: [gateEffect("grappling", ["hold", "clinch", "release-grapple"])],
      });
      const available = registry.getAvailable("attack-cqc", snap);
      expect(available.some(m => m.id === "hold")).toBe(true);
      expect(available.some(m => m.id === "clinch")).toBe(true);
      expect(available.some(m => m.id === "release-grapple")).toBe(true);
    });
  });

  describe('Standard maneuvers unaffected', () => {
    it('punch still available without any effects', () => {
      const available = registry.getAvailable("attack-cqc", makeSnapshot());
      expect(available.some(m => m.id === "punch")).toBe(true);
    });

    it('kick still available without any effects', () => {
      const available = registry.getAvailable("attack-cqc", makeSnapshot());
      expect(available.some(m => m.id === "kick")).toBe(true);
    });

    it('dodge defensive maneuver unaffected', () => {
      const available = registry.getAvailable("defense", makeSnapshot());
      expect(available.some(m => m.id === "dodge")).toBe(true);
    });
  });
});
