import { AoEResolver } from '../../../module/combat/domain/aoe-resolver.js';

let _rollQueue = [];
global.WodDicePool = {
  roll: vi.fn(async (ctx) => {
    if (_rollQueue.length > 0) return _rollQueue.shift();
    return { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: ctx.pool, finalDifficulty: ctx.difficulty };
  }),
};

const mockManager = {
  enableCoreEffect: vi.fn(async () => {}),
  disableCoreEffect: vi.fn(async () => {}),
  isCoreEffectEnabled: vi.fn(() => false),
};

function makeTarget(id = "t1", stamina = 2) {
  return {
    id,
    name: `Target ${id}`,
    system: {
      attributes: { stamina },
      miscellaneous: {
        health: {
          maximum: 7,
          levels: Array.from({ length: 7 }, (_, i) => ({
            index: i, name: "Level", penalty: 0, damageType: null, marked: false,
          })),
          derived: { currentPenalty: 0, totalDamage: 0, bashingDamage: 0, lethalDamage: 0, aggravatedDamage: 0, isIncapacitated: false },
        },
      },
    },
    update: vi.fn(async () => {}),
  };
}

function makeToken(actor, distance = 0) {
  return { id: `token-${actor.id}`, actor, distanceFromCenter: distance };
}

function makeExplosive(overrides = {}) {
  return {
    name: overrides.name ?? "Grenade",
    system: {
      subtype: "explosive",
      blast_area: overrides.blast_area ?? 3,
      blast_power: overrides.blast_power ?? 12,
      burn: overrides.burn ?? false,
      damage_type: overrides.damage_type ?? "L",
    },
  };
}

function makeToxinItem() {
  return {
    name: "Gas Grenade",
    system: {
      subtype: "toxin",
      toxin_rating: 1,
      toxin_difficulty: 6,
      damage_type: "B",
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  _rollQueue = [];
  game.wod.coreEffectsManager = mockManager;
});

describe('AoEResolver', () => {

  describe('resolve() — explosive', () => {
    it('applies explosion to all tokens in area', async () => {
      // Each token needs a roll for explosion damage
      _rollQueue = [
        { successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 12, finalDifficulty: 6 },
        { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 12, finalDifficulty: 6 },
      ];

      const targets = [makeTarget("t1"), makeTarget("t2")];
      const tokens = targets.map(a => makeToken(a, 0));

      const result = await AoEResolver.resolve(makeExplosive(), tokens);

      expect(result.tokenCount).toBe(2);
      expect(result.results).toHaveLength(2);
      expect(result.subtype).toBe("explosive");
    });

    it('computes falloff for tokens beyond blast area', async () => {
      _rollQueue = [
        { successes: 5, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 12, finalDifficulty: 6 },
      ];

      // blast_area 3 = 30 feet = 10 yards. Token at 15 yards = 5 yards beyond.
      const target = makeTarget();
      const token = makeToken(target, 15);
      const result = await AoEResolver.resolve(makeExplosive({ blast_area: 3 }), [token]);

      // Falloff should reduce successes
      expect(result.results).toHaveLength(1);
    });

    it('fire-based explosives use Aggravated damage', async () => {
      _rollQueue = [
        { successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 8, finalDifficulty: 4 },
      ];

      const token = makeToken(makeTarget(), 0);
      const result = await AoEResolver.resolve(
        makeExplosive({ burn: true, blast_power: 8, damage_type: "A" }),
        [token]
      );

      expect(result.results).toHaveLength(1);
    });
  });

  describe('resolve() — toxin', () => {
    it('applies toxin to all tokens', async () => {
      _rollQueue = [
        { successes: 0, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 2, finalDifficulty: 6 }, // resistance
        { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 1, finalDifficulty: 6 }, // damage
      ];

      const token = makeToken(makeTarget(), 0);
      const result = await AoEResolver.resolve(makeToxinItem(), [token]);

      expect(result.subtype).toBe("toxin");
      expect(result.results).toHaveLength(1);
    });
  });

  describe('resolve() — empty tokens', () => {
    it('returns empty results for no tokens', async () => {
      const result = await AoEResolver.resolve(makeExplosive(), []);
      expect(result.tokenCount).toBe(0);
      expect(result.results).toHaveLength(0);
    });

    it('skips tokens without actors', async () => {
      const result = await AoEResolver.resolve(makeExplosive(), [
        { id: "t1", actor: null, distanceFromCenter: 0 },
      ]);
      expect(result.results).toHaveLength(0);
    });
  });

  describe('processOnHitEffects()', () => {
    it('processes bonusDamage effect', async () => {
      const target = makeTarget();
      const ammo = {
        system: { onHitEffects: [{ type: "bonusDamage", amount: 2, damageType: "L" }] },
      };
      const results = await AoEResolver.processOnHitEffects(target, ammo, {});
      expect(results).toHaveLength(1);
      expect(results[0].effectType).toBe("bonusDamage");
    });

    it('processes damageTypeOverride', async () => {
      const results = await AoEResolver.processOnHitEffects(makeTarget(), {
        system: { onHitEffects: [{ type: "damageTypeOverride", damageType: "A" }] },
      }, {});
      expect(results[0].overrideTo).toBe("A");
    });

    it('processes armorReduction', async () => {
      const results = await AoEResolver.processOnHitEffects(makeTarget(), {
        system: { onHitEffects: [{ type: "armorReduction", amount: 2 }] },
      }, {});
      expect(results[0].armorReduced).toBe(2);
    });

    it('handles empty onHitEffects', async () => {
      const results = await AoEResolver.processOnHitEffects(makeTarget(), { system: {} }, {});
      expect(results).toHaveLength(0);
    });

    it('handles unknown effect type', async () => {
      const results = await AoEResolver.processOnHitEffects(makeTarget(), {
        system: { onHitEffects: [{ type: "unknownXYZ" }] },
      }, {});
      expect(results[0].unknown).toBe(true);
    });
  });

  describe('applyPoisonedWeapon()', () => {
    it('applies toxin and decrements uses', async () => {
      _rollQueue = [
        { successes: 0, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 2, finalDifficulty: 7 },
        { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 6 },
      ];

      const weapon = {
        system: { appliedToxin: { name: "Venom", rating: 3, difficulty: 7, damageType: "L", uses: 3 } },
      };
      const result = await AoEResolver.applyPoisonedWeapon(makeTarget(), weapon);

      expect(result.applied).toBe(true);
      expect(result.usesRemaining).toBe(2);
      expect(result.toxinCleared).toBe(false);
    });

    it('clears toxin when uses reach 0', async () => {
      _rollQueue = [
        { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 2, finalDifficulty: 7 },
      ];

      const weapon = {
        system: { appliedToxin: { name: "Venom", rating: 3, uses: 1 } },
      };
      const result = await AoEResolver.applyPoisonedWeapon(makeTarget(), weapon);

      expect(result.usesRemaining).toBe(0);
      expect(result.toxinCleared).toBe(true);
    });

    it('no-op when no toxin applied', async () => {
      const result = await AoEResolver.applyPoisonedWeapon(makeTarget(), { system: {} });
      expect(result.applied).toBe(false);
    });

    it('no-op when uses already 0', async () => {
      const weapon = {
        system: { appliedToxin: { name: "Depleted", rating: 1, uses: 0 } },
      };
      const result = await AoEResolver.applyPoisonedWeapon(makeTarget(), weapon);
      expect(result.applied).toBe(false);
    });
  });
});
