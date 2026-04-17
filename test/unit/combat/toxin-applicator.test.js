import { ToxinApplicator } from '../../../module/combat/domain/toxin-applicator.js';
import { CombatConditionApplicator } from '../../../module/combat/domain/combat-condition-applicator.js';

let _rollQueue = [];
global.WodDicePool = {
  roll: vi.fn(async (ctx) => {
    if (_rollQueue.length > 0) return _rollQueue.shift();
    return { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: ctx.pool, finalDifficulty: ctx.difficulty };
  }),
};

// Mock CombatConditionApplicator
vi.spyOn(CombatConditionApplicator, 'apply').mockResolvedValue({ applied: true });

const mockManager = {
  enableCoreEffect: vi.fn(async () => {}),
  disableCoreEffect: vi.fn(async () => {}),
  isCoreEffectEnabled: vi.fn(() => false),
};

function makeTarget(overrides = {}) {
  return {
    id: overrides.id ?? "target-1",
    name: "Target",
    type: "Mortal",
    system: {
      attributes: { stamina: overrides.stamina ?? 3 },
      miscellaneous: {
        health: {
          maximum: 7,
          levels: makeLevels(),
          derived: { currentPenalty: 0, totalDamage: 0, bashingDamage: 0, lethalDamage: 0, aggravatedDamage: 0, isIncapacitated: false },
        },
      },
    },
    effects: [],
    update: vi.fn(async () => {}),
  };
}

function makeLevels() {
  return Array.from({ length: 7 }, (_, i) => ({
    index: i,
    name: ["Bruised", "Hurt", "Injured", "Wounded", "Mauled", "Crippled", "Incapacitated"][i],
    penalty: [0, -1, -1, -2, -2, -5, 0][i],
    damageType: null,
    marked: false,
  }));
}

function makeToken(actor) {
  return { id: `token-${actor.id}`, actor };
}

beforeEach(() => {
  vi.clearAllMocks();
  _rollQueue = [];
  game.wod.coreEffectsManager = mockManager;
  CombatConditionApplicator.apply.mockResolvedValue({ applied: true });
});

describe('ToxinApplicator', () => {

  // --- Resistance roll ---

  describe('Resistance Roll', () => {
    it('uses Stamina vs chart difficulty (NOT vs rating)', async () => {
      // Rating 4 → difficulty 8 (from A21 chart)
      _rollQueue = [
        { successes: 0, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 8 }, // resistance
        { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 6 }, // damage
      ];
      const target = makeTarget({ stamina: 3 });
      await ToxinApplicator.apply(target, { name: "Heroin", rating: 4, damageType: "L" });

      // First roll should be Stamina (3) vs difficulty 8
      expect(WodDicePool.roll).toHaveBeenNthCalledWith(1, expect.objectContaining({ pool: 3, difficulty: 8 }));
    });

    it('Rating 1 → difficulty 6', async () => {
      _rollQueue = [
        { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 6 },
      ];
      await ToxinApplicator.apply(makeTarget(), { name: "Cannabis", rating: 1, damageType: "B" });

      expect(WodDicePool.roll).toHaveBeenCalledWith(expect.objectContaining({ difficulty: 6 }));
    });

    it('Rating 6 → difficulty 9', async () => {
      _rollQueue = [
        { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 9 },
      ];
      await ToxinApplicator.apply(makeTarget(), { name: "Cyanide", rating: 6, damageType: "L" });

      expect(WodDicePool.roll).toHaveBeenCalledWith(expect.objectContaining({ difficulty: 9 }));
    });

    it('explicit difficulty overrides chart lookup', async () => {
      _rollQueue = [
        { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 5 },
      ];
      await ToxinApplicator.apply(makeTarget(), { name: "Custom", rating: 3, difficulty: 5, damageType: "B" });

      expect(WodDicePool.roll).toHaveBeenCalledWith(expect.objectContaining({ difficulty: 5 }));
    });
  });

  // --- Full damage (0 resistance successes) ---

  describe('Full Damage (0 resistance successes)', () => {
    it('rolls full rating as damage pool', async () => {
      _rollQueue = [
        { successes: 0, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 8 }, // resistance: 0
        { successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 6 }, // damage
      ];
      const target = makeTarget();
      const result = await ToxinApplicator.apply(target, { name: "Heroin", rating: 4, damageType: "L" });

      expect(result.negated).toBe(false);
      expect(result.resistanceSuccesses).toBe(0);
      // Damage roll uses full rating (4) as pool
      expect(WodDicePool.roll).toHaveBeenNthCalledWith(2, expect.objectContaining({ pool: 4, difficulty: 6 }));
      expect(result.netDamage).toBe(3);
      expect(result.healthUpdate).not.toBeNull();
      expect(target.update).toHaveBeenCalled();
    });
  });

  // --- Halved damage (1 resistance success) ---

  describe('Halved Damage (1 resistance success)', () => {
    it('halves damage pool (floor)', async () => {
      _rollQueue = [
        { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 8 }, // resistance: 1
        { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 2, finalDifficulty: 6 }, // damage
      ];
      const target = makeTarget();
      const result = await ToxinApplicator.apply(target, { name: "Poison", rating: 5, damageType: "L" });

      expect(result.resistanceSuccesses).toBe(1);
      expect(result.negated).toBe(false);
      // floor(5/2) = 2 damage dice
      expect(WodDicePool.roll).toHaveBeenNthCalledWith(2, expect.objectContaining({ pool: 2 }));
    });

    it('Rating 1 halved = 0 → no damage roll', async () => {
      _rollQueue = [
        { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 6 }, // resistance: 1
      ];
      const target = makeTarget();
      const result = await ToxinApplicator.apply(target, { name: "Cannabis", rating: 1, damageType: "B" });

      expect(result.resistanceSuccesses).toBe(1);
      expect(result.negated).toBe(false);
      expect(result.damageRoll).toBeNull();
      expect(result.netDamage).toBe(0);
      // Only 1 roll (resistance), no damage roll since pool = 0
      expect(WodDicePool.roll).toHaveBeenCalledTimes(1);
    });
  });

  // --- Negated (2+ resistance successes) ---

  describe('Negated (2+ resistance successes)', () => {
    it('no damage roll when 2+ successes', async () => {
      _rollQueue = [
        { successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 7 }, // resistance: 3
      ];
      const target = makeTarget();
      const result = await ToxinApplicator.apply(target, { name: "Alcohol", rating: 2, damageType: "B" });

      expect(result.negated).toBe(true);
      expect(result.damageRoll).toBeNull();
      expect(result.netDamage).toBe(0);
      expect(result.healthUpdate).toBeNull();
      // Only resistance roll, no damage roll
      expect(WodDicePool.roll).toHaveBeenCalledTimes(1);
    });
  });

  // --- Nerve Agent (Aggravated, Rating 7) ---

  describe('Nerve Agent (Rating 7, Aggravated)', () => {
    it('resistance at diff 9, damage type Aggravated', async () => {
      _rollQueue = [
        { successes: 0, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 9 }, // resistance
        { successes: 5, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 7, finalDifficulty: 6 }, // damage
      ];
      const target = makeTarget();
      const result = await ToxinApplicator.apply(target, { name: "Sarin", rating: 7, damageType: "A" });

      expect(WodDicePool.roll).toHaveBeenNthCalledWith(1, expect.objectContaining({ difficulty: 9 }));
      expect(WodDicePool.roll).toHaveBeenNthCalledWith(2, expect.objectContaining({ pool: 7 }));
      expect(result.healthUpdate.damageType).toBe("A");
    });
  });

  // --- Drug Condition ---

  describe('Drug Condition', () => {
    it('applies drug condition alongside damage', async () => {
      _rollQueue = [
        { successes: 0, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 7 }, // resistance
        { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 2, finalDifficulty: 6 }, // damage
      ];
      const target = makeTarget();
      const result = await ToxinApplicator.apply(target, {
        name: "Alcohol",
        rating: 2,
        damageType: "B",
        drugConditionId: "intoxicated",
      });

      expect(CombatConditionApplicator.apply).toHaveBeenCalledWith(
        target, "intoxicated", { sourceId: "toxin" }
      );
      expect(result.drugConditionApplied).toBe("intoxicated");
    });

    it('does not apply drug condition when negated', async () => {
      _rollQueue = [
        { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 7 },
      ];
      const target = makeTarget();
      await ToxinApplicator.apply(target, {
        name: "Alcohol",
        rating: 2,
        damageType: "B",
        drugConditionId: "intoxicated",
      });

      // Negated — drug condition should NOT be applied
      expect(CombatConditionApplicator.apply).not.toHaveBeenCalled();
    });

    it('stimulant applies stimulated condition', async () => {
      _rollQueue = [
        { successes: 0, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 7 },
        { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 6 },
      ];
      await ToxinApplicator.apply(makeTarget(), {
        name: "Cocaine",
        rating: 3,
        damageType: "B",
        drugConditionId: "stimulated",
      });

      expect(CombatConditionApplicator.apply).toHaveBeenCalledWith(
        expect.anything(), "stimulated", { sourceId: "toxin" }
      );
    });
  });

  // --- Cloud application ---

  describe('applyCloud()', () => {
    it('applies toxin to all tokens in area', async () => {
      // 3 tokens, each needs resistance + damage rolls
      _rollQueue = [
        { successes: 0, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 6 },
        { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 1, finalDifficulty: 6 },
        { successes: 0, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 2, finalDifficulty: 6 },
        { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 1, finalDifficulty: 6 },
        { successes: 0, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 6 },
        { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 1, finalDifficulty: 6 },
      ];

      const targets = [
        makeTarget({ id: "a1", stamina: 3 }),
        makeTarget({ id: "a2", stamina: 2 }),
        makeTarget({ id: "a3", stamina: 3 }),
      ];
      const tokens = targets.map(a => makeToken(a));

      const results = await ToxinApplicator.applyCloud(tokens, {
        name: "Tear Gas",
        rating: 1,
        damageType: "B",
      });

      expect(results).toHaveLength(3);
      expect(results[0].tokenId).toBe("token-a1");
      expect(results[1].tokenId).toBe("token-a2");
      expect(results[2].tokenId).toBe("token-a3");
    });

    it('skips tokens without actors', async () => {
      const tokens = [
        makeToken(makeTarget()),
        { id: "token-empty", actor: null },
      ];

      _rollQueue = [
        { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 6 },
      ];

      const results = await ToxinApplicator.applyCloud(tokens, {
        name: "Gas", rating: 1, damageType: "B",
      });

      expect(results).toHaveLength(1);
    });
  });

  // --- Hook emission ---

  describe('Hooks', () => {
    it('emits TOXIN_APPLIED hook', async () => {
      _rollQueue = [
        { successes: 0, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 7 },
        { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 2, finalDifficulty: 6 },
      ];
      await ToxinApplicator.apply(makeTarget(), { name: "Poison", rating: 2, damageType: "L" });

      expect(Hooks.callAll).toHaveBeenCalledWith(
        "wod.combat.toxinApplied",
        expect.objectContaining({ toxinName: "Poison" })
      );
    });

    it('emits hook even when negated', async () => {
      _rollQueue = [
        { successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 7 },
      ];
      await ToxinApplicator.apply(makeTarget(), { name: "Poison", rating: 2, damageType: "L" });

      expect(Hooks.callAll).toHaveBeenCalledWith(
        "wod.combat.toxinApplied",
        expect.objectContaining({ negated: true })
      );
    });
  });

  // --- getDifficulty() ---

  describe('getDifficulty()', () => {
    it.each([
      [1, 6], [2, 7], [3, 7], [4, 8], [5, 8], [6, 9], [7, 9],
    ])('rating %i → difficulty %i', (rating, expected) => {
      expect(ToxinApplicator.getDifficulty(rating)).toBe(expected);
    });

    it('unknown rating defaults to 6', () => {
      expect(ToxinApplicator.getDifficulty(0)).toBe(6);
      expect(ToxinApplicator.getDifficulty(10)).toBe(6);
    });
  });

  // --- Edge cases ---

  describe('Edge cases', () => {
    it('target with 0 stamina skips resistance roll', async () => {
      _rollQueue = [
        { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 6 },
      ];
      const target = makeTarget({ stamina: 0 });
      target.system.attributes.stamina = 0;
      const result = await ToxinApplicator.apply(target, { name: "Poison", rating: 4, damageType: "L" });

      expect(result.resistanceRoll).toBeNull();
      expect(result.resistanceSuccesses).toBe(0);
      expect(result.negated).toBe(false);
      // Goes straight to damage roll
      expect(WodDicePool.roll).toHaveBeenCalledTimes(1);
      expect(WodDicePool.roll).toHaveBeenCalledWith(expect.objectContaining({ pool: 4, difficulty: 6 }));
    });
  });
});
