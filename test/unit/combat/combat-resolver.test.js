import { CombatResolver } from '../../../module/combat/domain/combat-resolver.js';

// Mock WodSettings
vi.mock('../../../module/settings/wod-settings.js', () => ({
  WodSettings: {
    get swiftMode() { return global._testSwiftMode ?? false; },
    get cinematicDamage() { return global._testCinematicDamage ?? false; },
  },
}));

// Mock WodDicePool as global (CombatResolver references it as a global)
let _rollQueue = [];
global.WodDicePool = {
  roll: vi.fn(async (ctx) => {
    if (_rollQueue.length > 0) return _rollQueue.shift();
    return { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: ctx.pool, finalDifficulty: ctx.difficulty };
  }),
};

function makeActor(id, overrides = {}) {
  return {
    id,
    name: overrides.name ?? `Actor-${id}`,
    type: overrides.type ?? "Mortal",
    system: {
      attributes: { dexterity: 3, stamina: 3, wits: 2, willpower: 5, ...(overrides.attributes ?? {}) },
      abilities: { brawl: 2, melee: 1, ...(overrides.abilities ?? {}) },
      spheres: overrides.spheres ?? {},
      combat: {},
      miscellaneous: { health: { maximum: 7, levels: makeHealthLevels(), derived: { currentPenalty: 0, totalDamage: 0, bashingDamage: 0, lethalDamage: 0, aggravatedDamage: 0, isIncapacitated: false } } },
      arete: overrides.arete ?? 0,
    },
    items: overrides.items ?? [],
    effects: overrides.effects ?? [],
    update: vi.fn(async () => {}),
  };
}

function makeHealthLevels() {
  return [
    { index: 0, name: "Bruised", penalty: 0, damageType: null, marked: false },
    { index: 1, name: "Hurt", penalty: -1, damageType: null, marked: false },
    { index: 2, name: "Injured", penalty: -1, damageType: null, marked: false },
    { index: 3, name: "Wounded", penalty: -2, damageType: null, marked: false },
    { index: 4, name: "Mauled", penalty: -2, damageType: null, marked: false },
    { index: 5, name: "Crippled", penalty: -5, damageType: null, marked: false },
    { index: 6, name: "Incapacitated", penalty: 0, damageType: null, marked: false },
  ];
}

function makeAction(attackPool = 5, defensePool = 4) {
  return {
    buildAttackContext: () => ({ pool: attackPool, difficulty: 6 }),
    buildDefenseContext: () => ({ pool: defensePool, difficulty: 6 }),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  _rollQueue = [];
  global._testSwiftMode = false;
  global._testCinematicDamage = false;
  // Setup mock effects registry
  game.wod = {
    effects: {
      getModifiers: vi.fn(() => []),
      getOpponentModifiers: vi.fn(() => []),
    },
  };
});

describe('CombatResolver', () => {
  describe('Successful hit chain', () => {
    it('returns a full ResolutionResult', async () => {
      // Attack: 3 successes, Defense: 1 success, Damage: 2, Soak: 1
      _rollQueue = [
        { successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 5, finalDifficulty: 6 }, // attack
        { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 6 }, // defense
        { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 6 }, // damage
        { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 6 }, // soak
      ];

      const attacker = makeActor("a1");
      const target = makeActor("a2");
      const result = await CombatResolver.resolve(attacker, target, makeAction(), { weaponRating: 2, damageType: "B" });

      expect(result.attackRoll).toBeDefined();
      expect(result.defenseRoll).toBeDefined();
      expect(result.damageRoll).toBeDefined();
      expect(result.netDamage).toBe(1); // damage 2 - soak 1
      expect(result.healthUpdate).toBeDefined();
    });
  });

  describe('Botch termination', () => {
    it('stops at step 2 on botch', async () => {
      _rollQueue = [
        { successes: 0, ones: 2, botch: true, dice: [], modifiers: [], finalPool: 5, finalDifficulty: 6 },
      ];

      const result = await CombatResolver.resolve(makeActor("a1"), makeActor("a2"), makeAction(), {});
      expect(result.botch).toBe(true);
      expect(result.defenseRoll).toBeNull();
      expect(result.damageRoll).toBeNull();
      expect(result.netDamage).toBe(0);
    });
  });

  describe('Miss / net 0', () => {
    it('terminates after step 4 when defense matches attack', async () => {
      _rollQueue = [
        { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 5, finalDifficulty: 6 }, // attack
        { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 6 }, // defense
      ];

      const result = await CombatResolver.resolve(makeActor("a1"), makeActor("a2"), makeAction(), {});
      expect(result.netDamage).toBe(0);
      expect(result.damageRoll).toBeNull();
      expect(result.defenseSucceeded).toBe(true);
    });
  });

  describe('Modifier pipeline (ADR-022)', () => {
    it('applies self-directed modifiers from EffectRegistry', async () => {
      game.wod.effects.getModifiers.mockReturnValue([
        { source: "Blinded", label: "Blinded", value: 2, type: "difficulty" },
      ]);

      _rollQueue = [
        { successes: 0, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 5, finalDifficulty: 8 },
        { successes: 0, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 6 },
      ];

      await CombatResolver.resolve(makeActor("a1"), makeActor("a2"), makeAction(), {});
      expect(game.wod.effects.getModifiers).toHaveBeenCalled();
    });

    it('applies opponent-directed modifiers from target', async () => {
      game.wod.effects.getOpponentModifiers.mockReturnValue([
        { source: "Stunned", label: "Target Stunned", value: -2, type: "difficulty" },
      ]);

      _rollQueue = [
        { successes: 4, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 5, finalDifficulty: 4 },
        { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 6 },
        { successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 5, finalDifficulty: 6 },
        { successes: 0, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 6 },
      ];

      await CombatResolver.resolve(makeActor("a1"), makeActor("a2"), makeAction(), { weaponRating: 2, damageType: "B" });
      expect(game.wod.effects.getOpponentModifiers).toHaveBeenCalled();
    });
  });

  describe('Rebound (R21)', () => {
    it('rebound available when brawl + parry + parry wins', async () => {
      _rollQueue = [
        { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 5, finalDifficulty: 6 }, // attack
        { successes: 4, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 6 }, // defense wins
      ];

      const result = await CombatResolver.resolve(makeActor("a1"), makeActor("a2"), makeAction(), {
        attackType: "brawl", defenseType: "parry",
      });
      expect(result.reboundAvailable).toBe(true);
      expect(result.reboundExcessSuccesses).toBe(2);
    });

    it('no rebound when melee + parry', async () => {
      _rollQueue = [
        { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 5, finalDifficulty: 6 },
        { successes: 4, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 6 },
      ];

      const result = await CombatResolver.resolve(makeActor("a1"), makeActor("a2"), makeAction(), {
        attackType: "melee", defenseType: "parry",
      });
      expect(result.reboundAvailable).toBe(false);
    });

    it('no rebound when brawl + dodge', async () => {
      _rollQueue = [
        { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 5, finalDifficulty: 6 },
        { successes: 4, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 6 },
      ];

      const result = await CombatResolver.resolve(makeActor("a1"), makeActor("a2"), makeAction(), {
        attackType: "brawl", defenseType: "dodge",
      });
      expect(result.reboundAvailable).toBe(false);
    });

    it('no rebound when parry ties (not strictly greater)', async () => {
      _rollQueue = [
        { successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 5, finalDifficulty: 6 },
        { successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 6 },
      ];

      const result = await CombatResolver.resolve(makeActor("a1"), makeActor("a2"), makeAction(), {
        attackType: "brawl", defenseType: "parry",
      });
      expect(result.reboundAvailable).toBe(false);
    });
  });

  describe('Stun flagging (R18)', () => {
    it('propagates wasStunned from DamageApplicator', async () => {
      // 4 attack, 0 defense, 3 damage, 0 soak → 3 net damage, stamina 3 → stunned
      _rollQueue = [
        { successes: 4, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 5, finalDifficulty: 6 },
        { successes: 0, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 6 },
        { successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 6 },
        { successes: 0, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 6 },
      ];

      const result = await CombatResolver.resolve(
        makeActor("a1"),
        makeActor("a2", { attributes: { stamina: 3 } }),
        makeAction(),
        { weaponRating: 2, damageType: "B" },
      );
      expect(result.wasStunned).toBe(true);
    });
  });

  describe('No damage path', () => {
    it('no healthUpdate when soak absorbs all damage', async () => {
      _rollQueue = [
        { successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 5, finalDifficulty: 6 }, // attack
        { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 6 }, // defense
        { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 6 }, // damage
        { successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 6 }, // soak absorbs all
      ];

      const result = await CombatResolver.resolve(makeActor("a1"), makeActor("a2"), makeAction(), { weaponRating: 2, damageType: "B" });
      expect(result.netDamage).toBe(0);
      expect(result.healthUpdate).toBeNull();
    });
  });
});

describe('CombatResolver — declared values are authoritative (audit 2026-11)', () => {
  it('keeps caller pool/difficulty instead of the handler defaults (maneuvers, split pools, Aim)', async () => {
    global.WodDicePool.roll.mockClear();
    const handler = {
      buildAttackContext: (snap, ctx) => ({ ...ctx, pool: 5, difficulty: 6, damageType: "B" }),
      buildDefenseContext: () => null,
    };
    await CombatResolver.resolve(makeActor("a1"), makeActor("a2"), handler, { pool: 9, difficulty: 7, damageType: "L", weaponRating: 1 });
    const attackCall = global.WodDicePool.roll.mock.calls[0][0];
    expect(attackCall.pool).toBe(9);
    expect(attackCall.difficulty).toBe(7);
  });
});
