import { WodDicePool } from '../../../module/dice/wod-dice-pool.js';

/**
 * Helper: override global.Roll to return specific die results for deterministic testing.
 * @param {number[]} dieValues - Array of d10 results to return
 */
function mockRollResults(dieValues) {
  global.Roll = class MockRoll {
    constructor(formula) { this.formula = formula; }
    async evaluate() {
      this.dice = [{ results: dieValues.map(v => ({ result: v })) }];
      this._total = dieValues.reduce((a, b) => a + b, 0);
      return this;
    }
    get total() { return this._total; }
  };
}

afterEach(() => {
  // Restore default Roll mock
  global.Roll = class Roll {
    constructor(formula) { this.formula = formula; }
    async evaluate() {
      this.dice = [{ results: [] }];
      this._total = 0;
      return this;
    }
    get total() { return this._total; }
  };
  vi.restoreAllMocks();
});

describe('WodDicePool — Static API', () => {

  describe('basic rolling', () => {
    it('returns a RollResult with expected shape', async () => {
      mockRollResults([5, 7, 3]);
      const result = await WodDicePool.roll({ pool: 3, difficulty: 6 });
      expect(result).toHaveProperty('successes');
      expect(result).toHaveProperty('ones');
      expect(result).toHaveProperty('botch');
      expect(result).toHaveProperty('dice');
      expect(result).toHaveProperty('modifiers');
      expect(result).toHaveProperty('finalPool');
      expect(result).toHaveProperty('finalDifficulty');
    });

    it('counts successes correctly (dice >= difficulty)', async () => {
      mockRollResults([6, 7, 8, 3, 2]);
      const result = await WodDicePool.roll({ pool: 5, difficulty: 6 });
      expect(result.successes).toBe(3); // 6, 7, 8 succeed
    });

    it('counts 1s and subtracts from successes', async () => {
      mockRollResults([8, 1, 7]);
      const result = await WodDicePool.roll({ pool: 3, difficulty: 6 });
      expect(result.successes).toBe(1); // 8+7=2 successes, -1 from the 1 = 1
      expect(result.ones).toBe(1);
    });

    it('clamps successes to minimum 0', async () => {
      mockRollResults([1, 1, 3]);
      const result = await WodDicePool.roll({ pool: 3, difficulty: 6 });
      expect(result.successes).toBe(0); // -2 from 1s, clamped to 0
    });
  });

  describe('botch detection', () => {
    it('detects botch: no successes + at least one 1', async () => {
      mockRollResults([1, 3, 4]);
      const result = await WodDicePool.roll({ pool: 3, difficulty: 6 });
      expect(result.botch).toBe(true);
    });

    it('no botch when there are successes even with 1s', async () => {
      mockRollResults([1, 8, 4]);
      const result = await WodDicePool.roll({ pool: 3, difficulty: 6 });
      expect(result.botch).toBe(false);
    });

    it('no botch when no 1s (just failure)', async () => {
      mockRollResults([2, 3, 4]);
      const result = await WodDicePool.roll({ pool: 3, difficulty: 6 });
      expect(result.botch).toBe(false);
      expect(result.successes).toBe(0);
    });
  });

  describe('specialty (10s count as 2)', () => {
    it('10 counts as 2 successes with specialty', async () => {
      mockRollResults([10, 3, 5]);
      const result = await WodDicePool.roll({ pool: 3, difficulty: 6, specialty: true });
      expect(result.successes).toBe(2); // 10 = 2 successes
    });

    it('10 counts as 1 success without specialty', async () => {
      mockRollResults([10, 3, 5]);
      const result = await WodDicePool.roll({ pool: 3, difficulty: 6, specialty: false });
      expect(result.successes).toBe(1);
    });
  });

  describe('difficulty clamping', () => {
    it('clamps difficulty minimum to 2', async () => {
      mockRollResults([2, 5]);
      const result = await WodDicePool.roll({ pool: 2, difficulty: 1 });
      expect(result.finalDifficulty).toBe(2);
    });

    it('clamps difficulty maximum to 10', async () => {
      mockRollResults([10, 5]);
      const result = await WodDicePool.roll({ pool: 2, difficulty: 12 });
      expect(result.finalDifficulty).toBe(10);
    });
  });

  describe('pool clamping', () => {
    it('clamps pool minimum to 1', async () => {
      mockRollResults([5]);
      const result = await WodDicePool.roll({ pool: 0, difficulty: 6 });
      expect(result.finalPool).toBe(1);
    });
  });

  describe('EffectRegistry modifier integration', () => {
    it('applies dice modifiers from EffectRegistry', async () => {
      // Register a provider that adds +2 dice
      game.wod = { effects: { getModifiers: () => [{ source: "Test", label: "Test", value: 2, type: "dice" }] } };
      const actor = new Actor({ name: "Test" });
      mockRollResults([6, 7, 8, 3, 4]); // 5 dice after +2 to base 3

      const result = await WodDicePool.roll({ actor, pool: 3, difficulty: 6 });
      expect(result.finalPool).toBe(5); // 3 base + 2 from modifier
      expect(result.modifiers).toHaveLength(1);
      expect(result.modifiers[0].source).toBe("Test");
    });

    it('applies difficulty modifiers from EffectRegistry', async () => {
      game.wod = { effects: { getModifiers: () => [{ source: "Blinded", label: "Blinded", value: 2, type: "difficulty" }] } };
      const actor = new Actor({ name: "Test" });
      mockRollResults([7, 5, 3]);

      const result = await WodDicePool.roll({ actor, pool: 3, difficulty: 6 });
      expect(result.finalDifficulty).toBe(8); // 6 base + 2 from modifier
    });

    it('works with no actor (no EffectRegistry lookup)', async () => {
      mockRollResults([8, 3]);
      const result = await WodDicePool.roll({ pool: 2, difficulty: 6 });
      expect(result.successes).toBe(1);
      expect(result.modifiers).toHaveLength(0);
    });

    it('combines registry modifiers with extraModifiers', async () => {
      game.wod = { effects: { getModifiers: () => [{ source: "Wound", label: "Wound", value: -1, type: "dice" }] } };
      const actor = new Actor({ name: "Test" });
      const extraMods = [{ source: "Flanked", label: "Flanked", value: -1, type: "difficulty" }];
      mockRollResults([7, 3]);

      const result = await WodDicePool.roll({ actor, pool: 3, difficulty: 6, extraModifiers: extraMods });
      expect(result.finalPool).toBe(2); // 3 - 1 wound
      expect(result.finalDifficulty).toBe(5); // 6 - 1 flanked
      expect(result.modifiers).toHaveLength(2);
    });
  });
});

describe('WodDicePool — Legacy Instance API', () => {
  it('still works with constructor + instance roll', async () => {
    mockRollResults([8, 1, 6]);
    const pool = new WodDicePool(3, 6);
    const result = await pool.roll();
    expect(result.successes).toBe(1); // 8+6=2, -1 from 1 = 1
    expect(result.isBotch).toBe(false);
    expect(result.isSuccess).toBe(true);
  });

  it('applies legacy poolBonus modifier', async () => {
    mockRollResults([8, 7, 6, 3]);
    const pool = new WodDicePool(3, 6, { modifiers: [{ value: 1, type: "poolBonus" }] });
    const result = await pool.roll();
    expect(result.finalPool).toBe(4); // 3 + 1
  });
});
