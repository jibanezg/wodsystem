import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ManeuverEffectProcessor } from '../../../module/combat/domain/maneuver-effect-processor.js';
import { ManeuverRegistry, registerManeuvers } from '../../../module/combat/domain/maneuver-registry.js';

function makeActor(overrides = {}) {
  return {
    id: overrides.id ?? "actor-1",
    name: overrides.name ?? "Test",
    uuid: `Actor.${overrides.id ?? "actor-1"}`,
    system: {
      attributes: { dexterity: 3, strength: 3, manipulation: 4, ...overrides.attributes },
      abilities: { melee: 3, brawl: 2, subterfuge: 2, ...overrides.abilities },
      health: { derived: { currentPenalty: 0, ...overrides.penalty } },
    },
    effects: overrides.effects ?? [],
  };
}

describe('Multi-Phase Resolution — buildSecondPhaseContext()', () => {

  it('resolves pool from "dexterity+weaponAbility" using context', () => {
    const secondPhase = { pool: "dexterity+weaponAbility", difficulty: 6, label: "Strike" };
    const result = ManeuverEffectProcessor.buildSecondPhaseContext(
      secondPhase, { netSuccesses: 2 }, makeActor(), { weaponAbility: "melee" }
    );
    expect(result.pool).toBe(6); // Dex 3 + Melee 3
    expect(result.difficulty).toBe(6);
    expect(result.label).toBe("Strike");
  });

  it('weaponAbility defaults to melee when not in context', () => {
    const secondPhase = { pool: "dexterity+weaponAbility", difficulty: 6, label: "Strike" };
    const result = ManeuverEffectProcessor.buildSecondPhaseContext(
      secondPhase, { netSuccesses: 1 }, makeActor(), {}
    );
    expect(result.pool).toBe(6); // Dex 3 + Melee 3 (default)
  });

  it('returns null when secondPhase is null', () => {
    expect(ManeuverEffectProcessor.buildSecondPhaseContext(null, {}, makeActor())).toBeNull();
  });

  describe('Feint — difficulty reduction', () => {
    const feintPhase2 = { pool: "dexterity+weaponAbility", difficulty: 6, label: "Strike", diffReduction: true };

    it('reduces difficulty by phase 1 successes (2 successes = -2 diff)', () => {
      const result = ManeuverEffectProcessor.buildSecondPhaseContext(
        feintPhase2, { netSuccesses: 2 }, makeActor(), {}
      );
      expect(result.difficulty).toBe(4); // 6 - 2
      expect(result.diffReduction).toBe(2);
    });

    it('caps difficulty reduction at -3', () => {
      const result = ManeuverEffectProcessor.buildSecondPhaseContext(
        feintPhase2, { netSuccesses: 5 }, makeActor(), {}
      );
      expect(result.difficulty).toBe(3); // 6 - 3 (capped)
      expect(result.diffReduction).toBe(3);
    });

    it('never reduces difficulty below 3', () => {
      const result = ManeuverEffectProcessor.buildSecondPhaseContext(
        feintPhase2, { netSuccesses: 3 }, makeActor(), {}
      );
      expect(result.difficulty).toBeGreaterThanOrEqual(3);
    });

    it('0 phase 1 successes = no reduction', () => {
      const result = ManeuverEffectProcessor.buildSecondPhaseContext(
        feintPhase2, { netSuccesses: 0 }, makeActor(), {}
      );
      expect(result.difficulty).toBe(6);
      expect(result.diffReduction).toBe(0);
    });
  });

  describe('Great Blow — weaponDifficulty-based difficulty', () => {
    const greatBlowPhase2 = { pool: "dexterity+melee", difficulty: "weaponDifficulty+2", label: "Strike" };

    it('resolves difficulty from weaponDifficulty context', () => {
      const result = ManeuverEffectProcessor.buildSecondPhaseContext(
        greatBlowPhase2, { netSuccesses: 1 }, makeActor(), { weaponDifficulty: 6 }
      );
      expect(result.difficulty).toBe(8); // 6 + 2
    });

    it('defaults weaponDifficulty to 6 when missing', () => {
      const result = ManeuverEffectProcessor.buildSecondPhaseContext(
        greatBlowPhase2, { netSuccesses: 1 }, makeActor(), {}
      );
      expect(result.difficulty).toBe(8); // default 6 + 2
    });
  });

  it('applies wound penalty to phase 2 pool', () => {
    const secondPhase = { pool: "dexterity+weaponAbility", difficulty: 6, label: "Strike" };
    const actor = makeActor({ penalty: { currentPenalty: -2 } });
    const result = ManeuverEffectProcessor.buildSecondPhaseContext(
      secondPhase, { netSuccesses: 1 }, actor, {}
    );
    expect(result.pool).toBe(4); // 6 - 2 penalty
  });

  it('pool clamped to 0 minimum', () => {
    const secondPhase = { pool: "dexterity+weaponAbility", difficulty: 6, label: "Strike" };
    const actor = makeActor({ penalty: { currentPenalty: -10 } });
    const result = ManeuverEffectProcessor.buildSecondPhaseContext(
      secondPhase, { netSuccesses: 1 }, actor, {}
    );
    expect(result.pool).toBe(0);
  });
});

describe('Multi-Phase — ManeuverRegistry annotations', () => {
  let registry;

  beforeEach(() => {
    registry = new ManeuverRegistry();
    registerManeuvers(registry);
  });

  it('feint has secondPhase with diffReduction', () => {
    const config = registry.compute("feint", makeActor());
    expect(config.secondPhase).toBeDefined();
    expect(config.secondPhase.pool).toBe("dexterity+weaponAbility");
    expect(config.secondPhase.diffReduction).toBe(true);
    expect(config.secondPhase.label).toBe("Strike");
    expect(config.twoAction).toBe(true);
  });

  it('great-blow has secondPhase without diffReduction', () => {
    const config = registry.compute("great-blow", makeActor());
    expect(config.secondPhase).toBeDefined();
    expect(config.secondPhase.pool).toBe("dexterity+weaponAbility");
    expect(config.secondPhase.difficulty).toBe("weaponDifficulty+2");
    expect(config.secondPhase.diffReduction).toBeUndefined();
    expect(config.twoAction).toBe(true);
  });

  it('punch has no secondPhase', () => {
    const config = registry.compute("punch", makeActor());
    expect(config.secondPhase).toBeNull();
    expect(config.twoAction).toBe(false);
  });
});
