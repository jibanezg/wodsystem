import { SpellResolver } from '../../../module/combat/domain/spell-resolver.js';

// Mock ParadoxTracker
vi.mock('../../../module/combat/domain/paradox-tracker.js', () => ({
  ParadoxTracker: {
    accumulate: vi.fn(async (actor, amount, source) => ({
      previousParadox: 0, addedAmount: amount, newParadox: amount, backlashTriggered: amount > 5,
    })),
  },
}));

let _rollQueue = [];
global.WodDicePool = {
  roll: vi.fn(async (ctx) => {
    if (_rollQueue.length > 0) return _rollQueue.shift();
    return { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: ctx.pool, finalDifficulty: ctx.difficulty };
  }),
};

function makeCaster(arete = 3) {
  return {
    id: "mage-1",
    name: "Test Mage",
    type: "Mage",
    system: {
      arete,
      attributes: { dexterity: 3, wits: 2, stamina: 2 },
      abilities: {},
      spheres: { forces: 2 },
      miscellaneous: { health: { derived: {} } },
    },
    items: [],
    effects: [],
    update: vi.fn(async () => {}),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  _rollQueue = [];
});

describe('SpellResolver', () => {
  describe('resolveEffect (utility — Arete only)', () => {
    it('rolls Arete and returns SpellResult', async () => {
      _rollQueue = [{ successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 6 }];
      const result = await SpellResolver.resolveEffect(makeCaster(3), {
        spheres: ["Forces"], vulgarity: "coincidental", difficulty: 6,
      });
      expect(result.areteRoll.successes).toBe(3);
      expect(result.attackRoll).toBeNull();
      expect(result.paradoxAdded).toBe(0); // coincidental = 0 Paradox
    });

    it('applies fast-cast penalty (+1 diff)', async () => {
      _rollQueue = [{ successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 7 }];
      await SpellResolver.resolveEffect(makeCaster(3), {
        spheres: ["Forces"], vulgarity: "coincidental", difficulty: 6, isFastCast: true,
      });
      // Should have called roll with difficulty 7 (6 + 1 fast-cast)
      expect(WodDicePool.roll).toHaveBeenCalledWith(expect.objectContaining({ difficulty: 7 }));
    });

    it('fast-cast penalty skipped when isWeaponInstrument', async () => {
      _rollQueue = [{ successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 6 }];
      await SpellResolver.resolveEffect(makeCaster(3), {
        spheres: ["Forces"], vulgarity: "coincidental", difficulty: 6, isFastCast: true, isWeaponInstrument: true,
      });
      expect(WodDicePool.roll).toHaveBeenCalledWith(expect.objectContaining({ difficulty: 6 }));
    });

    it('adds +1 rote die', async () => {
      _rollQueue = [{ successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 6 }];
      await SpellResolver.resolveEffect(makeCaster(3), {
        spheres: ["Forces"], vulgarity: "coincidental", difficulty: 6, isRote: true,
      });
      expect(WodDicePool.roll).toHaveBeenCalledWith(expect.objectContaining({ pool: 4 })); // 3 arete + 1 rote
    });
  });

  describe('Paradox accumulation', () => {
    it('coincidental success: 0 Paradox', async () => {
      _rollQueue = [{ successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 6 }];
      const result = await SpellResolver.resolveEffect(makeCaster(3), {
        spheres: ["Forces"], vulgarity: "coincidental", difficulty: 6,
      });
      expect(result.paradoxAdded).toBe(0);
    });

    it('vulgar success: +1 Paradox', async () => {
      const { ParadoxTracker } = await import('../../../module/combat/domain/paradox-tracker.js');
      _rollQueue = [{ successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 7 }];
      const result = await SpellResolver.resolveEffect(makeCaster(3), {
        spheres: ["Forces"], vulgarity: "vulgar", difficulty: 7,
      });
      expect(result.paradoxAdded).toBe(1);
      expect(ParadoxTracker.accumulate).toHaveBeenCalledWith(expect.anything(), 1, "vulgar-cast", { noBacklash: false });
    });

    it('vulgar-witnessed success: +1 Paradox (same as vulgar for successes)', async () => {
      _rollQueue = [{ successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 8 }];
      const result = await SpellResolver.resolveEffect(makeCaster(3), {
        spheres: ["Forces"], vulgarity: "vulgar-witnessed", difficulty: 8,
      });
      expect(result.paradoxAdded).toBe(1);
    });
  });

  describe('resolveViolenceAsFocus', () => {
    it('rolls both attack and Arete', async () => {
      _rollQueue = [
        { successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 5, finalDifficulty: 6 }, // attack
        { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 6 }, // arete
      ];
      const result = await SpellResolver.resolveViolenceAsFocus(makeCaster(3), {}, {
        spheres: ["Forces"], vulgarity: "vulgar", difficulty: 6, attackPool: 5, attackDifficulty: 6,
      });
      expect(result.attackRoll.successes).toBe(3);
      expect(result.areteRoll.successes).toBe(2);
      expect(result.bothSucceed).toBe(true);
    });

    it('bothSucceed false when attack fails', async () => {
      _rollQueue = [
        { successes: 0, ones: 1, botch: false, dice: [], modifiers: [], finalPool: 5, finalDifficulty: 6 }, // attack fails
        { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 6 }, // arete succeeds
      ];
      const result = await SpellResolver.resolveViolenceAsFocus(makeCaster(3), {}, {
        spheres: ["Forces"], vulgarity: "vulgar", difficulty: 6, attackPool: 5,
      });
      expect(result.bothSucceed).toBe(false);
    });
  });

  describe('resolveViolenceEnhancesMagick', () => {
    it('attack successes reduce Arete difficulty (max -3)', async () => {
      _rollQueue = [
        { successes: 4, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 5, finalDifficulty: 6 }, // attack: 4 successes
        { successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 4 }, // arete at reduced diff
      ];
      const result = await SpellResolver.resolveViolenceEnhancesMagick(makeCaster(3), {}, {
        spheres: ["Forces"], vulgarity: "vulgar", difficulty: 7, attackPool: 5, attackDifficulty: 6,
      });
      expect(result.diffReduction).toBe(3); // capped at 3 (even though 4 successes)
      // Arete diff should be 7 - 3 = 4
      expect(WodDicePool.roll).toHaveBeenCalledTimes(2);
    });
  });

  describe('resolveMagickEnhancesViolence', () => {
    it('Arete successes reduce attack difficulty (max -3)', async () => {
      _rollQueue = [
        { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 7 }, // arete: 2 successes
        { successes: 4, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 5, finalDifficulty: 4 }, // attack at reduced diff
      ];
      const result = await SpellResolver.resolveMagickEnhancesViolence(makeCaster(3), {}, {
        spheres: ["Forces"], vulgarity: "vulgar", difficulty: 7, attackPool: 5, attackDifficulty: 6,
      });
      expect(result.diffReduction).toBe(2); // 2 Arete successes = -2 attack diff
    });
  });

  describe('Damage type auto-resolution', () => {
    it('Mind → Bashing', async () => {
      _rollQueue = [{ successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 6 }];
      const result = await SpellResolver.resolveEffect(makeCaster(3), {
        spheres: ["Mind"], vulgarity: "coincidental", difficulty: 6,
      });
      expect(result.damageType).toBe("B");
    });

    it('Forces + fire → Aggravated', async () => {
      _rollQueue = [{ successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 6 }];
      const result = await SpellResolver.resolveEffect(makeCaster(3), {
        spheres: ["Forces", "fire"], vulgarity: "coincidental", difficulty: 6,
      });
      expect(result.damageType).toBe("A");
    });

    it('Prime + Quintessence → Aggravated', async () => {
      _rollQueue = [{ successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 6 }];
      const result = await SpellResolver.resolveEffect(makeCaster(3), {
        spheres: ["Prime", "Life"], vulgarity: "coincidental", difficulty: 6, quintessenceSpent: 1,
      });
      expect(result.damageType).toBe("A");
    });

    it('Default → Lethal', async () => {
      _rollQueue = [{ successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 6 }];
      const result = await SpellResolver.resolveEffect(makeCaster(3), {
        spheres: ["Life"], vulgarity: "coincidental", difficulty: 6,
      });
      expect(result.damageType).toBe("L");
    });
  });
});
