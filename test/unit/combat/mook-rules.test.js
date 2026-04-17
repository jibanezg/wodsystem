import { MookResolver } from '../../../module/combat/domain/mook-resolver.js';

let _rollQueue = [];
global.WodDicePool = {
  roll: vi.fn(async (ctx) => {
    if (_rollQueue.length > 0) return _rollQueue.shift();
    return { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: ctx.pool, finalDifficulty: ctx.difficulty };
  }),
};

function makeLevels(markedUpTo = -1, damageType = "L") {
  return Array.from({ length: 7 }, (_, i) => ({
    index: i,
    name: ["Bruised", "Hurt", "Injured", "Wounded", "Mauled", "Crippled", "Incapacitated"][i],
    penalty: [0, -1, -1, -2, -2, -5, 0][i],
    damageType: i <= markedUpTo ? damageType : null,
    marked: i <= markedUpTo,
  }));
}

function makeHealthUpdate(markedUpTo = -1) {
  return {
    actorId: "actor-1",
    damageApplied: markedUpTo + 1,
    damageType: "L",
    newHealthState: { levels: makeLevels(markedUpTo) },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  _rollQueue = [];
});

describe('MookResolver', () => {

  // --- checkDefeat ---

  describe('checkDefeat()', () => {
    it('not defeated when mookRules disabled', () => {
      const result = MookResolver.checkDefeat(makeHealthUpdate(4), true, false);
      expect(result.defeated).toBe(false);
    });

    it('not defeated when not a mook', () => {
      const result = MookResolver.checkDefeat(makeHealthUpdate(4), false, true);
      expect(result.defeated).toBe(false);
    });

    it('not defeated at Bruised (level 0)', () => {
      const result = MookResolver.checkDefeat(makeHealthUpdate(0), true, true);
      expect(result.defeated).toBe(false);
    });

    it('not defeated at Hurt (level 1)', () => {
      const result = MookResolver.checkDefeat(makeHealthUpdate(1), true, true);
      expect(result.defeated).toBe(false);
    });

    it('not defeated at Injured (level 2)', () => {
      const result = MookResolver.checkDefeat(makeHealthUpdate(2), true, true);
      expect(result.defeated).toBe(false);
    });

    it('defeated at Wounded (level 3) — threshold', () => {
      const result = MookResolver.checkDefeat(makeHealthUpdate(3), true, true);
      expect(result.defeated).toBe(true);
    });

    it('defeated at Mauled (level 4)', () => {
      const result = MookResolver.checkDefeat(makeHealthUpdate(4), true, true);
      expect(result.defeated).toBe(true);
    });

    it('defeated at Crippled (level 5)', () => {
      const result = MookResolver.checkDefeat(makeHealthUpdate(5), true, true);
      expect(result.defeated).toBe(true);
    });

    it('defeated at Incapacitated (level 6)', () => {
      const result = MookResolver.checkDefeat(makeHealthUpdate(6), true, true);
      expect(result.defeated).toBe(true);
    });

    it('handles null healthUpdate', () => {
      const result = MookResolver.checkDefeat(null, true, true);
      expect(result.defeated).toBe(false);
    });

    it('handles no marked levels', () => {
      const result = MookResolver.checkDefeat(makeHealthUpdate(-1), true, true);
      expect(result.defeated).toBe(false);
    });
  });

  // --- resolveGeneralAction ---

  describe('resolveGeneralAction()', () => {
    it('actor wins when more successes', async () => {
      _rollQueue = [
        { successes: 4, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 7 }, // actor
        { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 5, finalDifficulty: 7 }, // mooks
      ];
      const result = await MookResolver.resolveGeneralAction({
        actorPool: 6, mookPool: 5, difficulty: 7, actorName: "Hero",
      });

      expect(result.actorWins).toBe(true);
      expect(result.tie).toBe(false);
      expect(result.actorSuccesses).toBe(4);
      expect(result.mookSuccesses).toBe(2);
      expect(result.actorName).toBe("Hero");
    });

    it('mooks win when more successes', async () => {
      _rollQueue = [
        { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 8 },
        { successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 8, finalDifficulty: 8 },
      ];
      const result = await MookResolver.resolveGeneralAction({
        actorPool: 6, mookPool: 8, difficulty: 8,
      });

      expect(result.actorWins).toBe(false);
      expect(result.tie).toBe(false);
    });

    it('tie when equal successes', async () => {
      _rollQueue = [
        { successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 7 },
        { successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 7 },
      ];
      const result = await MookResolver.resolveGeneralAction({
        actorPool: 6, mookPool: 6, difficulty: 7,
      });

      expect(result.tie).toBe(true);
      expect(result.actorWins).toBe(false);
    });

    it('uses correct difficulty for both rolls', async () => {
      _rollQueue = [
        { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 5, finalDifficulty: 9 },
        { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 9 },
      ];
      await MookResolver.resolveGeneralAction({
        actorPool: 5, mookPool: 4, difficulty: 9,
      });

      expect(WodDicePool.roll).toHaveBeenNthCalledWith(1, expect.objectContaining({ pool: 5, difficulty: 9 }));
      expect(WodDicePool.roll).toHaveBeenNthCalledWith(2, expect.objectContaining({ pool: 4, difficulty: 9 }));
    });

    it('emits GENERAL_ACTION_RESOLVED hook', async () => {
      _rollQueue = [
        { successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 7 },
        { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 7 },
      ];
      await MookResolver.resolveGeneralAction({
        actorPool: 6, mookPool: 4, difficulty: 7,
      });

      expect(Hooks.callAll).toHaveBeenCalledWith(
        "wod.combat.generalActionResolved",
        expect.objectContaining({ actorWins: true })
      );
    });
  });

  // --- Difficulty labels ---

  describe('DIFFICULTY_LABELS', () => {
    it('7 = Easy', () => {
      expect(MookResolver.DIFFICULTY_LABELS[7]).toBe("Easy");
    });

    it('8 = Challenging', () => {
      expect(MookResolver.DIFFICULTY_LABELS[8]).toBe("Challenging");
    });

    it('9 = Hard', () => {
      expect(MookResolver.DIFFICULTY_LABELS[9]).toBe("Hard");
    });

    it('10 = Damn Near Impossible', () => {
      expect(MookResolver.DIFFICULTY_LABELS[10]).toBe("Damn Near Impossible");
    });
  });

  // --- DEFEAT_THRESHOLD ---

  describe('DEFEAT_THRESHOLD', () => {
    it('is 3 (Wounded)', () => {
      expect(MookResolver.DEFEAT_THRESHOLD).toBe(3);
    });
  });
});
