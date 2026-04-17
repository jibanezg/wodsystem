import { SoakCalculator } from '../../../module/combat/domain/soak-calculator.js';

// Mock WodSettings
vi.mock('../../../module/settings/wod-settings.js', () => ({
  WodSettings: {
    get swiftMode() { return global._testSwiftMode ?? false; },
    get cinematicDamage() { return global._testCinematicDamage ?? false; },
  },
}));

function makeSnapshot(overrides = {}) {
  return {
    type: overrides.type ?? "Mortal",
    system: {
      attributes: {
        stamina: overrides.stamina ?? 3,
        willpower: overrides.willpower ?? 5,
      },
      modifiers: {
        magickArmor: overrides.magickArmor ?? 0,
      },
    },
    items: overrides.items ?? [],
    capabilities: {
      soaksWithWillpower: overrides.soaksWithWillpower ?? false,
      soakRulesDefined: overrides.soakRulesDefined ?? true,
    },
  };
}

function makeArmorItem(soakRating, dexPenalty = 0) {
  return { type: "armor", system: { equipped: true, soak_rating: soakRating, dex_penalty: dexPenalty } };
}

afterEach(() => {
  global._testSwiftMode = false;
  global._testCinematicDamage = false;
});

describe('SoakCalculator', () => {
  describe('Bashing damage — Mortal/Mage/Technocrat', () => {
    it('soak = Stamina (no armor)', () => {
      const result = SoakCalculator.build(makeSnapshot({ stamina: 3 }), "B");
      expect(result.pool).toBe(3);
      expect(result.canSoak).toBe(true);
      expect(result.difficulty).toBe(6);
    });

    it('soak = Stamina + armor', () => {
      const result = SoakCalculator.build(makeSnapshot({ stamina: 3, items: [makeArmorItem(2)] }), "B");
      expect(result.pool).toBe(5);
    });

    it('includes magick armor bonus', () => {
      const result = SoakCalculator.build(makeSnapshot({ stamina: 3, magickArmor: 1 }), "B");
      expect(result.pool).toBe(4);
    });
  });

  describe('Lethal damage — Mortal/Mage/Technocrat', () => {
    it('cannot soak without armor (normal mode)', () => {
      const result = SoakCalculator.build(makeSnapshot({ stamina: 3 }), "L");
      expect(result.canSoak).toBe(false);
    });

    it('soak = Stamina + armor with armor equipped', () => {
      const result = SoakCalculator.build(makeSnapshot({ stamina: 3, items: [makeArmorItem(3)] }), "L");
      expect(result.pool).toBe(6);
      expect(result.canSoak).toBe(true);
    });

    it('Cinematic Damage: soak without armor at diff 8', () => {
      global._testCinematicDamage = true;
      const result = SoakCalculator.build(makeSnapshot({ stamina: 3 }), "L");
      expect(result.pool).toBe(3);
      expect(result.canSoak).toBe(true);
      expect(result.difficulty).toBe(8);
    });
  });

  describe('Aggravated damage', () => {
    it('cannot soak without special armor', () => {
      const result = SoakCalculator.build(makeSnapshot({ stamina: 3, items: [makeArmorItem(2)] }), "A");
      expect(result.canSoak).toBe(false);
    });

    it('can soak with armorSoaksAgg + armor', () => {
      const result = SoakCalculator.build(makeSnapshot({ stamina: 3, items: [makeArmorItem(2)] }), "A", { armorSoaksAgg: true });
      expect(result.pool).toBe(5);
      expect(result.canSoak).toBe(true);
    });
  });

  describe('Psychic Trauma (R26)', () => {
    it('uses Willpower regardless of damage type', () => {
      const result = SoakCalculator.build(makeSnapshot({ willpower: 6 }), "A", { isPsychicAttack: true });
      expect(result.pool).toBe(6);
      expect(result.canSoak).toBe(true);
      expect(result.difficulty).toBe(6);
      expect(result.dexPenalty).toBe(0);
    });
  });

  describe('Spirit (soaksWithWillpower)', () => {
    it('soak = Willpower for all damage types', () => {
      const snapshot = makeSnapshot({ willpower: 7, soaksWithWillpower: true });
      const result = SoakCalculator.build(snapshot, "A");
      expect(result.pool).toBe(7);
      expect(result.canSoak).toBe(true);
      expect(result.dexPenalty).toBe(0);
    });
  });

  describe('Demon/Earthbound (soakRulesDefined: false)', () => {
    it('returns canSoak: false with pending message', () => {
      const snapshot = makeSnapshot({ soakRulesDefined: false });
      const result = SoakCalculator.build(snapshot, "B");
      expect(result.canSoak).toBe(false);
      expect(result.source).toContain("Soak rules pending for this actor type");
    });
  });

  describe('Swift Mode (R23b)', () => {
    it('returns static soak rating + hardened threshold, pool = 0', () => {
      global._testSwiftMode = true;
      const result = SoakCalculator.build(makeSnapshot({ stamina: 4, items: [makeArmorItem(2)] }), "B");
      expect(result.pool).toBe(0);
      expect(result.static).toBe(6); // Stamina 4 + Armor 2
      expect(result.hardened).toBe(3); // ceil(6/2)
      expect(result.canSoak).toBe(true);
    });

    it('Swift mode + no armor + lethal = canSoak false', () => {
      global._testSwiftMode = true;
      const result = SoakCalculator.build(makeSnapshot({ stamina: 3 }), "L");
      expect(result.canSoak).toBe(false);
    });
  });

  describe('Armor dexPenalty', () => {
    it('returns dexPenalty from equipped armor', () => {
      const result = SoakCalculator.build(makeSnapshot({ stamina: 3, items: [makeArmorItem(3, -2)] }), "B");
      expect(result.dexPenalty).toBe(-2);
    });

    it('sums dexPenalty from multiple armor pieces', () => {
      const items = [makeArmorItem(2, -1), makeArmorItem(1, -1)];
      const result = SoakCalculator.build(makeSnapshot({ stamina: 3, items }), "B");
      expect(result.dexPenalty).toBe(-2);
      expect(result.pool).toBe(6); // 3 + 2 + 1
    });

    it('magick armor does NOT add dexPenalty', () => {
      const result = SoakCalculator.build(makeSnapshot({ stamina: 3, magickArmor: 2 }), "B");
      expect(result.pool).toBe(5);
      expect(result.dexPenalty).toBe(0);
    });
  });
});
