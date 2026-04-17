import { MagickDodgeResolver } from '../../../module/combat/domain/magick-dodge-resolver.js';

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
      attributes: { dexterity: 3, wits: 4 },
      arete: overrides.arete ?? 3,
      spheres: overrides.spheres ?? { forces: 2 },
    },
    capabilities: {
      canUseMagickDodge: overrides.canUseMagickDodge ?? true,
      aretePool: overrides.arete ?? 3,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  _rollQueue = [];
});

describe('MagickDodgeResolver', () => {

  describe('checkEligibility()', () => {
    it('eligible: setting on + capable + small explosion', () => {
      const result = MagickDodgeResolver.checkEligibility(
        makeSnapshot(), "small", { magickDodgeEnabled: true }
      );
      expect(result.eligible).toBe(true);
      expect(result.difficulty).toBe(6);
    });

    it('eligible: large explosion → diff 8', () => {
      const result = MagickDodgeResolver.checkEligibility(
        makeSnapshot(), "large", { magickDodgeEnabled: true }
      );
      expect(result.difficulty).toBe(8);
    });

    it('eligible: huge explosion → diff 9', () => {
      const result = MagickDodgeResolver.checkEligibility(
        makeSnapshot(), "huge", { magickDodgeEnabled: true }
      );
      expect(result.difficulty).toBe(9);
    });

    it('not eligible: setting disabled', () => {
      const result = MagickDodgeResolver.checkEligibility(
        makeSnapshot(), "small", { magickDodgeEnabled: false }
      );
      expect(result.eligible).toBe(false);
    });

    it('not eligible: target lacks canUseMagickDodge', () => {
      const result = MagickDodgeResolver.checkEligibility(
        makeSnapshot({ canUseMagickDodge: false }), "small", { magickDodgeEnabled: true }
      );
      expect(result.eligible).toBe(false);
    });

    it('not eligible: building-scale explosion', () => {
      const result = MagickDodgeResolver.checkEligibility(
        makeSnapshot(), "building", { magickDodgeEnabled: true }
      );
      expect(result.eligible).toBe(false);
      expect(result.reason).toContain("too large");
    });
  });

  describe('resolve()', () => {
    it('0 successes → failure (full damage)', async () => {
      _rollQueue = [{ successes: 0, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 6 }];
      const result = await MagickDodgeResolver.resolve(makeSnapshot(), "dexterity", 6);

      expect(result.outcome).toBe("failure");
      expect(result.dodged).toBe(false);
      expect(result.halfDamage).toBe(false);
    });

    it('1-4 successes → half damage', async () => {
      _rollQueue = [{ successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 6 }];
      const result = await MagickDodgeResolver.resolve(makeSnapshot(), "dexterity", 6);

      expect(result.outcome).toBe("halfDamage");
      expect(result.halfDamage).toBe(true);
      expect(result.dodged).toBe(false);
    });

    it('5+ successes → full dodge (no damage)', async () => {
      _rollQueue = [{ successes: 5, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 7, finalDifficulty: 6 }];
      const result = await MagickDodgeResolver.resolve(makeSnapshot(), "wits", 6);

      expect(result.outcome).toBe("fullDodge");
      expect(result.dodged).toBe(true);
      expect(result.halfDamage).toBe(false);
    });

    it('uses Dex + Arete pool', async () => {
      _rollQueue = [{ successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 8 }];
      const result = await MagickDodgeResolver.resolve(makeSnapshot(), "dexterity", 8);

      expect(result.pool).toBe(6); // Dex 3 + Arete 3
      expect(WodDicePool.roll).toHaveBeenCalledWith(expect.objectContaining({ pool: 6, difficulty: 8 }));
    });

    it('uses Wits + Arete pool', async () => {
      _rollQueue = [{ successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 7, finalDifficulty: 6 }];
      const result = await MagickDodgeResolver.resolve(makeSnapshot(), "wits", 6);

      expect(result.pool).toBe(7); // Wits 4 + Arete 3
    });
  });

  describe('applyToDamage()', () => {
    it('full dodge → 0 damage', () => {
      expect(MagickDodgeResolver.applyToDamage(10, { dodged: true, halfDamage: false })).toBe(0);
    });

    it('half damage → floor(raw/2)', () => {
      expect(MagickDodgeResolver.applyToDamage(7, { dodged: false, halfDamage: true })).toBe(3);
      expect(MagickDodgeResolver.applyToDamage(10, { dodged: false, halfDamage: true })).toBe(5);
    });

    it('failure → full damage', () => {
      expect(MagickDodgeResolver.applyToDamage(10, { dodged: false, halfDamage: false })).toBe(10);
    });
  });

  describe('DODGE_DIFFICULTY', () => {
    it('small=6, large=8, huge=9', () => {
      expect(MagickDodgeResolver.DODGE_DIFFICULTY.small).toBe(6);
      expect(MagickDodgeResolver.DODGE_DIFFICULTY.large).toBe(8);
      expect(MagickDodgeResolver.DODGE_DIFFICULTY.huge).toBe(9);
    });
  });
});
