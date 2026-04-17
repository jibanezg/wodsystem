import { SpiritCombatResolver } from '../../../module/combat/domain/spirit-combat-resolver.js';

let _rollQueue = [];
global.WodDicePool = {
  roll: vi.fn(async (ctx) => {
    if (_rollQueue.length > 0) return _rollQueue.shift();
    return { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: ctx.pool, finalDifficulty: ctx.difficulty };
  }),
};

function makeSpirit(overrides = {}) {
  return {
    id: overrides.id ?? "spirit-1",
    name: "Spirit",
    type: "Spirit",
    system: {
      attributes: { willpower: 6, rage: 4, stamina: 2 },
      abilities: {},
      spheres: {},
      essence: overrides.essence ?? 20,
      miscellaneous: { health: { derived: {}, levels: [] } },
    },
    items: [],
    effects: overrides.effects ?? [],
    update: vi.fn(async () => {}),
  };
}

function makeMage(overrides = {}) {
  return {
    id: overrides.id ?? "mage-1",
    name: "Mage",
    type: "Mage",
    system: {
      attributes: { willpower: 5, stamina: 3, dexterity: 3 },
      abilities: { melee: 2 },
      spheres: overrides.spheres ?? { spirit: 3 },
      arete: overrides.arete ?? 3,
      essence: 0,
      miscellaneous: { health: { maximum: 7, levels: makeLevels(), derived: { currentPenalty: 0, totalDamage: 0, bashingDamage: 0, lethalDamage: 0, aggravatedDamage: 0, isIncapacitated: false } } },
    },
    items: [],
    effects: [],
    update: vi.fn(async () => {}),
  };
}

function makeMortal() {
  return {
    id: "mortal-1", name: "Mortal", type: "Mortal",
    system: {
      attributes: { willpower: 3, stamina: 2 },
      abilities: {}, spheres: {}, arete: 0, essence: 0,
      miscellaneous: { health: { maximum: 7, levels: makeLevels(), derived: { currentPenalty: 0, totalDamage: 0, bashingDamage: 0, lethalDamage: 0, aggravatedDamage: 0, isIncapacitated: false } } },
    },
    items: [], effects: [],
    update: vi.fn(async () => {}),
  };
}

function makeLevels() {
  return Array.from({ length: 7 }, (_, i) => ({
    index: i, name: ["Bruised","Hurt","Injured","Wounded","Mauled","Crippled","Incapacitated"][i],
    penalty: [0,-1,-1,-2,-2,-5,0][i], damageType: null, marked: false,
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  _rollQueue = [];
  game.wod = { effects: { getModifiers: vi.fn(() => []), getOpponentModifiers: vi.fn(() => []) } };
});

describe('SpiritCombatResolver', () => {
  describe('Materialization routing', () => {
    it('returns routed: true when attacker is materialized', async () => {
      const spirit = makeSpirit({ effects: [{ flags: { wodsystem: { isMaterialized: true } } }] });
      const target = makeSpirit({ id: "spirit-2" });
      const result = await SpiritCombatResolver.resolve(spirit, target, {});
      expect(result.eligible).toBe(false);
      expect(result.routed).toBe(true);
    });
  });

  describe('Eligibility check', () => {
    it('rejects mage without canHarmEphemeralSpirits attacking spirit', async () => {
      const mage = makeMage({ spheres: { spirit: 1 } }); // Spirit 1 = touch only, not harm
      const spirit = makeSpirit();
      const result = await SpiritCombatResolver.resolve(mage, spirit, {});
      expect(result.eligible).toBe(false);
      expect(result.reason).toContain("Cannot harm");
    });

    it('allows mage with Spirit 3+', async () => {
      _rollQueue = [
        { successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 6 }, // attack
        { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 6 }, // defense
        { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 6 }, // damage
        { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 6 }, // soak
      ];
      const mage = makeMage({ spheres: { spirit: 3 } });
      const spirit = makeSpirit();
      const result = await SpiritCombatResolver.resolve(mage, spirit, { attackPool: 5 });
      expect(result.eligible).toBe(true);
    });
  });

  describe('Spirit standard attack chain', () => {
    it('uses Willpower for attack, Rage for damage', async () => {
      _rollQueue = [
        { successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 6 }, // attack (Willpower)
        { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 6 }, // defense
        { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 6 }, // damage (Rage + net)
        { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 6 }, // soak
      ];
      const attacker = makeSpirit({ id: "s1" });
      const target = makeSpirit({ id: "s2" });
      const result = await SpiritCombatResolver.resolve(attacker, target, {});
      expect(result.eligible).toBe(true);
      expect(result.attackRoll.successes).toBe(3);
      expect(result.netDamage).toBe(1); // damage 2 - soak 1
    });
  });

  describe('Botch', () => {
    it('terminates chain on attack botch', async () => {
      _rollQueue = [{ successes: 0, ones: 2, botch: true, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 6 }];
      const result = await SpiritCombatResolver.resolve(makeSpirit(), makeSpirit({ id: "s2" }), {});
      expect(result.botch).toBe(true);
      expect(result.defenseRoll).toBeNull();
    });
  });

  describe('Spirit dodge', () => {
    it('defense reduces net successes', async () => {
      _rollQueue = [
        { successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 6 },
        { successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 6 }, // dodge matches
      ];
      const result = await SpiritCombatResolver.resolve(makeSpirit(), makeSpirit({ id: "s2" }), {});
      expect(result.netDamage).toBe(0); // 3 - 3 = 0
    });

    it('attackCannotBeDodged skips defense', async () => {
      _rollQueue = [
        { successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 6 },
        { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 7, finalDifficulty: 6 }, // damage
        { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 6 }, // soak
      ];
      const result = await SpiritCombatResolver.resolve(makeSpirit(), makeSpirit({ id: "s2" }), { attackCannotBeDodged: true });
      expect(result.defenseRoll).toBeNull();
      expect(result.netDamage).toBe(1); // damage 2 - soak 1
    });
  });

  describe('Soak routing', () => {
    it('mage with Spirit Sphere: Stamina diff 6', async () => {
      _rollQueue = [
        { successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 6 },
        // no defense for non-spirit target (stub)
        { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 5, finalDifficulty: 6 }, // damage
        { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 6 }, // soak at diff 6
      ];
      const spirit = makeSpirit();
      const mage = makeMage({ spheres: { spirit: 1 }, arete: 3 }); // Spirit 1 = canSoakSpiritDamageAtDiff6
      const result = await SpiritCombatResolver.resolve(spirit, mage, {});
      expect(result.eligible).toBe(true);
      expect(result.healthUpdate).toBeDefined(); // non-spirit target gets health damage
    });

    it('mortal: no soak at all', async () => {
      _rollQueue = [
        { successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 6 },
        { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 7, finalDifficulty: 6 }, // damage
      ];
      const spirit = makeSpirit();
      const mortal = makeMortal();
      const result = await SpiritCombatResolver.resolve(spirit, mortal, {});
      // Mortal has no soak → full damage applied
      expect(result.soakRoll).toBeNull();
      expect(result.netDamage).toBe(2); // all damage hits
    });
  });

  describe('Spirit destroyed', () => {
    it('spiritDestroyed when Essence reaches 0', async () => {
      _rollQueue = [
        { successes: 5, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 6 },
        { successes: 0, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 6 }, // no dodge
        { successes: 10, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 9, finalDifficulty: 6 }, // huge damage
        { successes: 0, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 6 }, // no soak
      ];
      const spirit = makeSpirit({ id: "s2", essence: 3 }); // only 3 Essence
      const result = await SpiritCombatResolver.resolve(makeSpirit(), spirit, {});
      expect(result.spiritDestroyed).toBe(true);
      expect(Hooks.callAll).toHaveBeenCalledWith("wod.combat.spiritDestroyed", expect.any(Object));
    });
  });

  describe('Charm attack (abilityConfig)', () => {
    it('uses abilityConfig pool and damage', async () => {
      _rollQueue = [
        { successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 5, finalDifficulty: 6 }, // charm attack
        { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 6 }, // defense
        { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 6 }, // charm damage
        { successes: 0, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 6 }, // soak
      ];
      const result = await SpiritCombatResolver.resolve(makeSpirit(), makeSpirit({ id: "s2" }), {
        abilityConfig: { id: "blast", pool: 5, difficulty: 6, damage: { pool: 3, type: "A" }, essenceCost: 3 },
      });
      expect(result.charmUsed).toBe("blast");
      expect(result.essenceSpent).toBe(3);
      expect(result.damageType).toBe("A");
    });
  });
});
