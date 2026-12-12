import { MultipleActionCalculator } from '../../../module/combat/domain/multiple-action-calculator.js';

function makeSnapshot(attrs = {}, abilities = {}, arete = 0) {
  return {
    system: {
      attributes: { dexterity: 3, stamina: 2, willpower: 5, ...attrs },
      abilities: { melee: 3, brawl: 2, firearms: 1, athletics: 2, ...abilities },
      arete,
    },
  };
}

describe('MultipleActionCalculator', () => {
  describe('Single action', () => {
    it('returns isMultiple: false, allocatedDice = computedPool', () => {
      const result = MultipleActionCalculator.calculate(
        makeSnapshot(),
        [{ actionId: "attack-melee" }],
      );
      expect(result.isMultiple).toBe(false);
      expect(result.actions).toHaveLength(1);
      expect(result.actions[0].computedPool).toBe(6); // Dex 3 + Melee 3
      expect(result.actions[0].allocatedDice).toBe(6);
      expect(result.basePool).toBe(6);
    });
  });

  describe('Two actions — equal split', () => {
    it('basePool = min of pools; split evenly', () => {
      const result = MultipleActionCalculator.calculate(
        makeSnapshot(),
        [{ actionId: "attack-melee" }, { actionId: "attack-ranged" }],
      );
      expect(result.isMultiple).toBe(true);
      expect(result.basePool).toBe(4); // min(Dex3+Melee3=6, Dex3+Firearms1=4)
      expect(result.actions[0].allocatedDice).toBe(2); // 4/2=2
      expect(result.actions[1].allocatedDice).toBe(2);
    });

    it('remainder goes to first action', () => {
      const result = MultipleActionCalculator.calculate(
        makeSnapshot({ dexterity: 3 }, { melee: 2, brawl: 2 }),
        [{ actionId: "attack-melee" }, { actionId: "attack-cqc" }],
      );
      // Both pools = Dex3+Melee2=5, Dex3+Brawl2=5 → basePool=5, split 5/2=2+3
      expect(result.basePool).toBe(5);
      expect(result.actions[0].allocatedDice).toBe(3); // 2 + 1 remainder
      expect(result.actions[1].allocatedDice).toBe(2);
    });
  });

  describe('Three actions — unequal pools', () => {
    it('basePool = min of 3 pools; split evenly with remainder', () => {
      const result = MultipleActionCalculator.calculate(
        makeSnapshot(),
        [
          { actionId: "attack-melee" },  // Dex3+Melee3=6
          { actionId: "attack-ranged" }, // Dex3+Firearms1=4
          { actionId: "dodge" },         // Dex3+Athletics2=5
        ],
      );
      expect(result.basePool).toBe(4); // min(6,4,5)
      expect(result.actions[0].allocatedDice).toBe(2); // 4/3=1 + 1 remainder
      expect(result.actions[1].allocatedDice).toBe(1);
      expect(result.actions[2].allocatedDice).toBe(1);
      // Total = 2+1+1 = 4 = basePool
      const total = result.actions.reduce((s, a) => s + a.allocatedDice, 0);
      expect(total).toBe(result.basePool);
    });
  });

  describe('Full Pool mode (Time Sphere)', () => {
    it('each action uses own computedPool — no split', () => {
      const result = MultipleActionCalculator.calculate(
        makeSnapshot(),
        [{ actionId: "attack-melee" }, { actionId: "attack-ranged" }],
        { fullPoolMultipleActions: true },
      );
      expect(result.fullPool).toBe(true);
      expect(result.isMultiple).toBe(true);
      expect(result.actions[0].allocatedDice).toBe(6); // full Dex3+Melee3
      expect(result.actions[1].allocatedDice).toBe(4); // full Dex3+Firearms1
    });

    it('basePool still computed for reference', () => {
      const result = MultipleActionCalculator.calculate(
        makeSnapshot(),
        [{ actionId: "attack-melee" }, { actionId: "attack-ranged" }],
        { fullPoolMultipleActions: true },
      );
      expect(result.basePool).toBe(4);
    });
  });

  describe('Pool override', () => {
    it('poolOverride bypasses computed pool', () => {
      const result = MultipleActionCalculator.calculate(
        makeSnapshot(),
        [{ actionId: "attack-melee", poolOverride: 10 }, { actionId: "dodge" }],
      );
      expect(result.actions[0].computedPool).toBe(10);
      expect(result.basePool).toBe(5); // min(10, Dex3+Athletics2=5)
    });
  });

  describe('Edge cases', () => {
    it('empty actions array', () => {
      const result = MultipleActionCalculator.calculate(makeSnapshot(), []);
      expect(result.isMultiple).toBe(false);
      expect(result.actions).toHaveLength(0);
    });

    it('cast-effect uses arete for pool', () => {
      const result = MultipleActionCalculator.calculate(
        makeSnapshot({}, {}, 4),
        [{ actionId: "cast-effect" }],
      );
      expect(result.actions[0].computedPool).toBe(4);
    });
  });
});

describe('splitPools — M20 multiple actions (no extra penalty, 1 die minimum)', () => {
  it('lowest pool divided; no −1 per extra action', () => {
    const r = MultipleActionCalculator.splitPools([7, 5]);
    expect(r.basePool).toBe(5);
    expect(r.allocation.reduce((a, b) => a + b, 0)).toBe(5);
    expect(r.impossible).toBe(false);
  });
  it('more actions than dice in the lowest pool: impossible', () => {
    expect(MultipleActionCalculator.splitPools([6, 2, 5]).impossible).toBe(true);
    expect(MultipleActionCalculator.splitPools([6, 3, 5]).impossible).toBe(false);
  });
  it('a custom division with an action at 0 dice is refused', () => {
    const r = MultipleActionCalculator.splitPools([4, 4], [4, 0]);
    expect(r.customValid).toBe(false);
    expect(r.allocation).toEqual([2, 2]);
    expect(MultipleActionCalculator.splitPools([4, 4], [3, 1]).customValid).toBe(true);
  });
  it('actions that roll nothing (pool 0) take no dice and do not set the lowest pool', () => {
    const r = MultipleActionCalculator.splitPools([5, 0]);
    expect(r.basePool).toBe(5);
    expect(r.allocation).toEqual([5, 0]);
    expect(r.impossible).toBe(false);
  });
  it('Time 3 full pool: each keeps its own pool', () => {
    expect(MultipleActionCalculator.splitPools([6, 2, 5], null, { fullPool: true }).allocation).toEqual([6, 2, 5]);
  });
});
