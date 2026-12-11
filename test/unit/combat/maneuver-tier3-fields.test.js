import { describe, it, expect } from 'vitest';
import { ManeuverRegistry, registerManeuvers } from '../../../module/combat/domain/maneuver-registry.js';

function makeSnapshot(overrides = {}) {
  return {
    system: {
      attributes: { dexterity: 3, strength: 3, stamina: 2, ...overrides.attributes },
      abilities: { brawl: 3, melee: 3, athletics: 2, "martial arts": 3, martialarts: 3, ...overrides.abilities },
      health: { derived: { currentPenalty: 0 } },
    },
    items: overrides.items ?? [],
    effects: overrides.effects ?? [],
    capabilities: overrides.capabilities ?? {},
  };
}

describe('ManeuverDef Tier 3 Fields — compute() returns all fields', () => {
  let registry;

  beforeEach(() => {
    registry = new ManeuverRegistry();
    registerManeuvers(registry);
  });

  it('unannotated maneuver returns null/false defaults for all Tier 3 fields', () => {
    const config = registry.compute("punch", makeSnapshot());
    expect(config.damageTypeChoice).toBeNull();
    expect(config.secondaryRoll).toBeNull();
    expect(config.selfEffect).toBeNull();
    expect(config.ongoingEffect).toBeNull();
    expect(config.armorInteraction).toBeNull();
    expect(config.damageUsesTargetStat).toBeNull();
    expect(config.addsSuccessesToDamage).toBe(false);
    expect(config.secondPhase).toBeNull();
    expect(config.cooldownTurns).toBeNull();
  });

  describe('damageTypeChoice', () => {
    it('low-blow has ["B", "L"]', () => {
      const config = registry.compute("low-blow", makeSnapshot());
      expect(config.damageTypeChoice).toEqual(["B", "L"]);
    });

    it('body-slam has ["B", "L"]', () => {
      const config = registry.compute("body-slam", makeSnapshot());
      expect(config.damageTypeChoice).toEqual(["B", "L"]);
    });

    it('bite has no B/L choice — natural weapons are lethal (aggravated at double cost)', () => {
      const config = registry.compute("bite", makeSnapshot({ capabilities: { hasNaturalWeapons: true } }));
      expect(config.damageTypeChoice).toBeNull();
      expect(config.damageType).toBe("L");
      const agg = registry.compute("bite", makeSnapshot({ capabilities: { hasNaturalWeapons: true, naturalWeaponDamageType: "A" } }));
      expect(agg.damageType).toBe("A");
    });
  });

  describe('secondaryRoll', () => {
    it('pistol-whip: defender rolls Stamina diff 8 or stunned', () => {
      const config = registry.compute("pistol-whip", makeSnapshot());
      expect(config.secondaryRoll).toEqual({
        roller: "defender",
        pool: "stamina",
        difficulty: 8,
        onFail: "stunned",
      });
    });

    it('nerve-strike: defender rolls Stamina diff 8, threshold 3', () => {
      const config = registry.compute("nerve-strike", makeSnapshot());
      expect(config.secondaryRoll).toEqual({
        roller: "defender",
        pool: "stamina",
        difficulty: 8,
        onFail: "stunned",
        threshold: 3,
      });
    });
  });

  describe('selfEffect', () => {
    it('head-butt: stunned when all damage soaked', () => {
      const config = registry.compute("head-butt", makeSnapshot());
      expect(config.selfEffect).toEqual({
        condition: "stunned",
        when: "allDamageSoaked",
        duration: "1-turn",
      });
    });

    it('stabbing-frenzy: vulnerability with -2 modifier', () => {
      const config = registry.compute("stabbing-frenzy", makeSnapshot());
      expect(config.selfEffect).toEqual({
        condition: "vulnerability",
        when: "always",
        duration: "until-end-of-turn",
        modifier: -2,
      });
    });
  });

  describe('ongoingEffect', () => {
    it('thrust: bleeding 1L/turn until treated', () => {
      const config = registry.compute("thrust", makeSnapshot());
      expect(config.ongoingEffect).toEqual({
        damage: "fixed:1",
        damageType: "L",
        perTurn: true,
        until: "treated",
        condition: "bleeding",
      });
    });

    it('shiv: 1A/turn until removed', () => {
      const snap = makeSnapshot({
        effects: [{ flags: { wodsystem: { role: "gate", gatesManeuvers: ["shiv"] } } }],
        items: [{ type: "weapon", system: { equipped: true } }],
      });
      const config = registry.compute("shiv", snap);
      expect(config.ongoingEffect).toEqual({
        damage: "fixed:1",
        damageType: "A",
        perTurn: true,
        until: "removed",
      });
    });
  });

  describe('armorInteraction', () => {
    it('shiv bypasses armor', () => {
      const snap = makeSnapshot({
        effects: [{ flags: { wodsystem: { role: "gate", gatesManeuvers: ["shiv"] } } }],
        items: [{ type: "weapon", system: { equipped: true } }],
      });
      const config = registry.compute("shiv", snap);
      expect(config.armorInteraction).toEqual({ bypasses: true });
    });

    it('stabbing-frenzy useless above armor 3', () => {
      const config = registry.compute("stabbing-frenzy", makeSnapshot());
      expect(config.armorInteraction).toEqual({ bypasses: false, uselessAbove: 3 });
    });
  });

  describe('damageUsesTargetStat', () => {
    it('dragon-tail-sweep uses target strength', () => {
      const config = registry.compute("dragon-tail-sweep", makeSnapshot());
      expect(config.damageUsesTargetStat).toBe("strength");
    });
  });

  describe('addsSuccessesToDamage', () => {
    it('thunder-kick adds successes to damage', () => {
      const config = registry.compute("thunder-kick", makeSnapshot());
      expect(config.addsSuccessesToDamage).toBe(true);
    });

    it('punch does not add successes', () => {
      const config = registry.compute("punch", makeSnapshot());
      expect(config.addsSuccessesToDamage).toBe(false);
    });
  });

  describe('cooldownTurns', () => {
    it('thunder-kick has 5-turn cooldown', () => {
      const config = registry.compute("thunder-kick", makeSnapshot());
      expect(config.cooldownTurns).toBe(5);
    });
  });
});
