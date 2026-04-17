import { StandoffResolver } from '../../../module/combat/domain/standoff-resolver.js';

let _rollQueue = [];
global.WodDicePool = {
  roll: vi.fn(async (ctx) => {
    if (_rollQueue.length > 0) return _rollQueue.shift();
    return { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: ctx.pool, finalDifficulty: ctx.difficulty };
  }),
};

beforeEach(() => {
  vi.clearAllMocks();
  _rollQueue = [];
});

describe('StandoffResolver', () => {

  describe('createState()', () => {
    it('creates initial state with correct defaults', () => {
      const state = StandoffResolver.createState(["c1", "c2", "c3"]);
      expect(state.active).toBe(true);
      expect(state.turn).toBe(0);
      expect(state.baseDifficulty).toBe(5);
      expect(state.autoAttackBonus).toBe(0);
      expect(state.participants).toEqual(["c1", "c2", "c3"]);
    });
  });

  describe('advanceTurn()', () => {
    it('increments turn and difficulty', () => {
      let state = StandoffResolver.createState(["c1", "c2"]);
      state = StandoffResolver.advanceTurn(state);
      expect(state.turn).toBe(1);
      expect(state.baseDifficulty).toBe(6); // 5 + 1
    });

    it('difficulty ramps each turn', () => {
      let state = StandoffResolver.createState(["c1"]);
      state = StandoffResolver.advanceTurn(state); // turn 1, diff 6
      state = StandoffResolver.advanceTurn(state); // turn 2, diff 7
      state = StandoffResolver.advanceTurn(state); // turn 3, diff 8
      expect(state.baseDifficulty).toBe(8);
    });

    it('auto-damage bonus starts at 0, then +1 per turn after first', () => {
      let state = StandoffResolver.createState(["c1"]);
      state = StandoffResolver.advanceTurn(state); // turn 1
      expect(state.autoAttackBonus).toBe(0); // no bonus on first turn

      state = StandoffResolver.advanceTurn(state); // turn 2
      expect(state.autoAttackBonus).toBe(1);

      state = StandoffResolver.advanceTurn(state); // turn 3
      expect(state.autoAttackBonus).toBe(2);
    });
  });

  describe('resolveWillpower()', () => {
    it('passed when successes > 0', async () => {
      _rollQueue = [{ successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 5, finalDifficulty: 6 }];
      const result = await StandoffResolver.resolveWillpower(5, 6);
      expect(result.passed).toBe(true);
      expect(result.canSpendWillpower).toBe(false);
    });

    it('failed (can spend) when 0 successes and no botch', async () => {
      _rollQueue = [{ successes: 0, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 5, finalDifficulty: 6 }];
      const result = await StandoffResolver.resolveWillpower(5, 6);
      expect(result.passed).toBe(false);
      expect(result.canSpendWillpower).toBe(true);
    });

    it('botch: failed and cannot spend', async () => {
      _rollQueue = [{ successes: 0, ones: 2, botch: true, dice: [], modifiers: [], finalPool: 5, finalDifficulty: 6 }];
      const result = await StandoffResolver.resolveWillpower(5, 6);
      expect(result.passed).toBe(false);
      expect(result.botch).toBe(true);
      expect(result.canSpendWillpower).toBe(false);
    });
  });

  describe('getSocialDifficulty()', () => {
    it('starts at 9, decreases by 1 per turn', () => {
      expect(StandoffResolver.getSocialDifficulty(0)).toBe(9);
      expect(StandoffResolver.getSocialDifficulty(1)).toBe(8);
      expect(StandoffResolver.getSocialDifficulty(3)).toBe(6);
    });

    it('clamps at minimum 3', () => {
      expect(StandoffResolver.getSocialDifficulty(10)).toBe(3);
    });
  });

  describe('checkBreak()', () => {
    it('breaks on botch', () => {
      const result = StandoffResolver.checkBreak([
        { participantId: "c1", passed: false, botch: true, spentWillpower: false },
        { participantId: "c2", passed: true, botch: false, spentWillpower: false },
      ]);
      expect(result.broken).toBe(true);
      expect(result.breakerId).toBe("c1");
      expect(result.reason).toBe("botch");
    });

    it('breaks when failed and no Willpower spent', () => {
      const result = StandoffResolver.checkBreak([
        { participantId: "c1", passed: false, botch: false, spentWillpower: false },
      ]);
      expect(result.broken).toBe(true);
      expect(result.reason).toBe("failedWillpower");
    });

    it('does NOT break when failed but Willpower spent', () => {
      const result = StandoffResolver.checkBreak([
        { participantId: "c1", passed: false, botch: false, spentWillpower: true },
      ]);
      expect(result.broken).toBe(false);
    });

    it('does NOT break when all pass', () => {
      const result = StandoffResolver.checkBreak([
        { participantId: "c1", passed: true, botch: false, spentWillpower: false },
        { participantId: "c2", passed: true, botch: false, spentWillpower: false },
      ]);
      expect(result.broken).toBe(false);
    });
  });

  describe('endStandoff()', () => {
    it('marks state as inactive with resolution', () => {
      const state = StandoffResolver.createState(["c1"]);
      const ended = StandoffResolver.endStandoff(state, "combat");
      expect(ended.active).toBe(false);
      expect(ended.resolution).toBe("combat");
    });

    it('peaceful resolution', () => {
      const state = StandoffResolver.createState(["c1"]);
      const ended = StandoffResolver.endStandoff(state, "peaceful");
      expect(ended.resolution).toBe("peaceful");
    });
  });
});
