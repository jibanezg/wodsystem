import { AdvancedCountermagickResolver } from '../../../module/combat/domain/advanced-countermagick-resolver.js';

let _rollQueue = [];
global.WodDicePool = {
  roll: vi.fn(async (ctx) => {
    if (_rollQueue.length > 0) return _rollQueue.shift();
    return { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: ctx.pool, finalDifficulty: ctx.difficulty };
  }),
};

function makeSnapshot(overrides = {}) {
  return {
    system: {
      arete: overrides.arete ?? 4,
      spheres: { prime: overrides.prime ?? 2, ...overrides.spheres },
    },
    capabilities: {
      canCastEffects: overrides.canCastEffects ?? true,
      canWeaveReality: overrides.canWeaveReality ?? true,
      aretePool: overrides.arete ?? 4,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  _rollQueue = [];
});

describe('AdvancedCountermagickResolver', () => {

  // --- Basic ---

  describe('resolveBasic()', () => {
    it('rolls Arete vs diff 7', async () => {
      _rollQueue = [{ successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 7 }];
      const result = await AdvancedCountermagickResolver.resolveBasic(makeSnapshot());

      expect(result.mode).toBe("basic");
      expect(result.successes).toBe(3);
      expect(result.cancelled).toBe(3);
      expect(WodDicePool.roll).toHaveBeenCalledWith(expect.objectContaining({ pool: 4, difficulty: 7 }));
    });
  });

  // --- Protect ---

  describe('resolveProtect()', () => {
    it('rolls Arete vs diff 8, cancels attacker successes', async () => {
      _rollQueue = [{ successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 8 }];
      const result = await AdvancedCountermagickResolver.resolveProtect(makeSnapshot(), 3);

      expect(result.mode).toBe("protect");
      expect(result.eligible).toBe(true);
      expect(result.cancelled).toBe(2); // min(2, 3)
      expect(result.effectCancelled).toBe(false);
      expect(result.quintessenceCost).toBe(1);
    });

    it('fully cancels Effect when successes >= attacker', async () => {
      _rollQueue = [{ successes: 5, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 8 }];
      const result = await AdvancedCountermagickResolver.resolveProtect(makeSnapshot(), 3);

      expect(result.cancelled).toBe(3);
      expect(result.effectCancelled).toBe(true);
    });

    it('ineligible without canWeaveReality', async () => {
      const result = await AdvancedCountermagickResolver.resolveProtect(
        makeSnapshot({ canWeaveReality: false }), 3
      );
      expect(result.eligible).toBe(false);
      expect(result.reason).toContain("Prime");
    });

    it('ineligible without canCastEffects', async () => {
      const result = await AdvancedCountermagickResolver.resolveProtect(
        makeSnapshot({ canCastEffects: false }), 3
      );
      expect(result.eligible).toBe(false);
    });
  });

  // --- Reflect ---

  describe('resolveReflect()', () => {
    it('rolls Arete vs diff 9, reflects excess successes', async () => {
      _rollQueue = [{ successes: 5, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 9 }];
      const result = await AdvancedCountermagickResolver.resolveReflect(makeSnapshot(), 3);

      expect(result.mode).toBe("reflect");
      expect(result.reflectedSuccesses).toBe(2); // 5 - 3
      expect(result.quintessenceCost).toBe(1);
    });

    it('0 reflected when caster < attacker', async () => {
      _rollQueue = [{ successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 9 }];
      const result = await AdvancedCountermagickResolver.resolveReflect(makeSnapshot(), 3);

      expect(result.reflectedSuccesses).toBe(0);
    });

    it('ineligible without canWeaveReality', async () => {
      const result = await AdvancedCountermagickResolver.resolveReflect(
        makeSnapshot({ canWeaveReality: false }), 3
      );
      expect(result.eligible).toBe(false);
    });
  });

  // --- Anti-Magick ---

  describe('resolveAntiMagick()', () => {
    it('rolls Prime pool vs diff 8', async () => {
      _rollQueue = [{ successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 2, finalDifficulty: 8 }];
      const result = await AdvancedCountermagickResolver.resolveAntiMagick(makeSnapshot({ prime: 2 }));

      expect(result.mode).toBe("antiMagick");
      expect(result.penaltyApplied).toBe(3);
      expect(result.quintessenceCost).toBe(3); // 1 per success
      expect(WodDicePool.roll).toHaveBeenCalledWith(expect.objectContaining({ pool: 2, difficulty: 8 }));
    });

    it('0 successes = 0 penalty, 0 cost', async () => {
      _rollQueue = [{ successes: 0, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 2, finalDifficulty: 8 }];
      const result = await AdvancedCountermagickResolver.resolveAntiMagick(makeSnapshot());

      expect(result.penaltyApplied).toBe(0);
      expect(result.quintessenceCost).toBe(0);
    });
  });

  // --- Unweave ---

  describe('resolveUnweave()', () => {
    it('unwoven when successes > effect threshold', async () => {
      _rollQueue = [{ successes: 4, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 8 }];
      const result = await AdvancedCountermagickResolver.resolveUnweave(makeSnapshot(), 3); // threshold = 3+1=4

      expect(result.mode).toBe("unweave");
      expect(result.unwoven).toBe(true);
      expect(result.threshold).toBe(4);
      expect(result.totalSuccesses).toBe(4);
    });

    it('partial when insufficient successes', async () => {
      _rollQueue = [{ successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 8 }];
      const result = await AdvancedCountermagickResolver.resolveUnweave(makeSnapshot(), 3);

      expect(result.unwoven).toBe(false);
      expect(result.partial).toBe(true);
      expect(result.totalSuccesses).toBe(2);
    });

    it('accumulates existing progress', async () => {
      _rollQueue = [{ successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 8 }];
      const result = await AdvancedCountermagickResolver.resolveUnweave(
        makeSnapshot(), 3, { existingProgress: 2 }
      );

      expect(result.totalSuccesses).toBe(4); // 2 existing + 2 new
      expect(result.unwoven).toBe(true);
    });

    it('0 successes = not partial', async () => {
      _rollQueue = [{ successes: 0, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 8 }];
      const result = await AdvancedCountermagickResolver.resolveUnweave(makeSnapshot(), 3);

      expect(result.unwoven).toBe(false);
      expect(result.partial).toBe(false);
    });
  });
});
