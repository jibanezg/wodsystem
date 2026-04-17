/**
 * STORY-INT-003 — Toxin + Condition Sequencing Integration Tests
 *
 * Real imports: ToxinApplicator, DamageApplicator, CombatConditionApplicator
 * Mock only: WodDicePool.roll() (queue), actor.update() (spy), game.wod.coreEffectsManager
 */
import { ToxinApplicator } from '../../module/combat/domain/toxin-applicator.js';
import { DamageApplicator } from '../../module/combat/domain/damage-applicator.js';
import { CombatConditionApplicator } from '../../module/combat/domain/combat-condition-applicator.js';

let _rollQueue = [];
global.WodDicePool = {
  roll: vi.fn(async (ctx) => {
    if (_rollQueue.length > 0) return _rollQueue.shift();
    return { successes: 0, ones: 0, botch: false, dice: [] };
  }),
};
function queueRolls(...results) { _rollQueue.push(...results); }
function roll(successes, { botch = false } = {}) {
  return { successes, ones: 0, botch, dice: [] };
}

function makeHealthLevels() {
  return [
    { index: 0, name: "Bruised",       penalty: 0,  damageType: null, marked: false },
    { index: 1, name: "Hurt",          penalty: -1, damageType: null, marked: false },
    { index: 2, name: "Injured",       penalty: -1, damageType: null, marked: false },
    { index: 3, name: "Wounded",       penalty: -2, damageType: null, marked: false },
    { index: 4, name: "Mauled",        penalty: -2, damageType: null, marked: false },
    { index: 5, name: "Crippled",      penalty: -5, damageType: null, marked: false },
    { index: 6, name: "Incapacitated", penalty: 0,  damageType: null, marked: false },
  ];
}

function makeActor(overrides = {}) {
  return {
    id: overrides.id ?? "actor-1",
    type: overrides.type ?? "Mortal",
    system: {
      attributes: { stamina: overrides.stamina ?? 3 },
      miscellaneous: {
        health: { maximum: 7, levels: makeHealthLevels(), derived: { currentPenalty: 0, totalDamage: 0, bashingDamage: 0, lethalDamage: 0, aggravatedDamage: 0, isIncapacitated: false } },
      },
    },
    effects: [],
    flags: { wodsystem: {} },
    update: vi.fn(async () => {}),
  };
}

const mockManager = {
  enableCoreEffect: vi.fn(async () => {}),
  disableCoreEffect: vi.fn(async () => {}),
  isCoreEffectEnabled: vi.fn(() => false),
};

beforeEach(() => {
  vi.clearAllMocks();
  _rollQueue = [];
  game.wod.coreEffectsManager = mockManager;
  mockManager.isCoreEffectEnabled.mockReturnValue(false);
});

describe('ToxinApplicator → DamageApplicator + CombatConditionApplicator sequencing', () => {

  describe('Damage + condition both applied', () => {
    it('T1: basic toxin — resistance fails → DamageApplicator called, drugCondition applied after', async () => {
      const target = makeActor({ stamina: 2 });

      // Resistance roll: 0 successes (full pool used)
      // Damage roll: 2 successes → 2L applied
      queueRolls(roll(0), roll(2));

      const result = await ToxinApplicator.apply(target, {
        name: "Venom Standard",
        rating: 3,
        damageType: "L",
        drugConditionId: "poisoned",
      });

      expect(result.negated).toBe(false);
      expect(result.netDamage).toBe(2);
      expect(result.healthUpdate).not.toBeNull();
      expect(result.healthUpdate.damageApplied).toBe(2);
      expect(target.update).toHaveBeenCalledTimes(1);

      // Condition applied after damage
      expect(result.drugConditionApplied).toBe("poisoned");
      expect(mockManager.enableCoreEffect).toHaveBeenCalledWith(target, "poisoned", "toxin", null);
    });

    it('T2: DamageApplicator called BEFORE CombatConditionApplicator (call order via spies)', async () => {
      const target = makeActor({ stamina: 2 });
      const callOrder = [];
      target.update = vi.fn(async () => { callOrder.push("update"); });
      mockManager.enableCoreEffect = vi.fn(async () => { callOrder.push("enableEffect"); });

      queueRolls(roll(0), roll(2));

      await ToxinApplicator.apply(target, {
        name: "Toxin",
        rating: 2,
        damageType: "B",
        drugConditionId: "stimulated",
      });

      expect(callOrder.indexOf("update")).toBeLessThan(callOrder.indexOf("enableEffect"));
    });
  });

  describe('Zero-damage condition-only path', () => {
    it('T3: sedative — 0 damage, condition still applied', async () => {
      const target = makeActor({ stamina: 3 });

      // Resistance roll: 0 successes; damage pool 0 → no damage roll; 0 net damage
      queueRolls(roll(0)); // resistance only — effectivePool=0 means no damage roll

      const result = await ToxinApplicator.apply(target, {
        name: "Sedative",
        rating: 0, // rating 0 → effectivePool 0 → no damage
        damageType: "B",
        drugConditionId: "unconscious",
      });

      // netDamage = 0 → DamageApplicator NOT called
      expect(result.netDamage).toBe(0);
      expect(result.healthUpdate).toBeNull();
      expect(target.update).not.toHaveBeenCalled();

      // But drugCondition IS applied
      expect(result.drugConditionApplied).toBe("unconscious");
      expect(mockManager.enableCoreEffect).toHaveBeenCalledWith(target, "unconscious", "toxin", null);
    });
  });

  describe('Resistance negation', () => {
    it('T4: 2+ resistance successes — negated, no damage, no condition', async () => {
      const target = makeActor({ stamina: 4 });

      // Resistance roll: 2 successes → negated
      queueRolls(roll(2));

      const result = await ToxinApplicator.apply(target, {
        name: "Weak Poison",
        rating: 2,
        damageType: "B",
        drugConditionId: "poisoned",
      });

      expect(result.negated).toBe(true);
      expect(result.netDamage).toBe(0);
      expect(target.update).not.toHaveBeenCalled();
      expect(mockManager.enableCoreEffect).not.toHaveBeenCalled();
    });

    it('T5: 1 resistance success halves damage pool', async () => {
      const target = makeActor({ stamina: 2 });
      // rating=4, 1 resistance success → effectivePool = floor(4/2) = 2
      queueRolls(roll(1), roll(2)); // resistance=1, damage=2

      const result = await ToxinApplicator.apply(target, {
        name: "Halved Toxin",
        rating: 4,
        damageType: "L",
      });

      expect(result.negated).toBe(false);
      // effectivePool=2, damage roll returned 2 successes
      expect(result.netDamage).toBe(2);
    });
  });

  describe('No condition path', () => {
    it('T6: toxin without drugConditionId — CombatConditionApplicator not called', async () => {
      const target = makeActor({ stamina: 2 });
      queueRolls(roll(0), roll(1));

      const result = await ToxinApplicator.apply(target, {
        name: "Bare Toxin",
        rating: 2,
        damageType: "B",
        // no drugConditionId
      });

      expect(result.drugConditionApplied).toBeUndefined();
      expect(mockManager.enableCoreEffect).not.toHaveBeenCalled();
    });
  });

  describe('Cloud application', () => {
    it('T7: applyCloud processes each token independently', async () => {
      const tokens = [
        { id: "tok1", actor: makeActor({ id: "a1", stamina: 2 }) },
        { id: "tok2", actor: makeActor({ id: "a2", stamina: 2 }) },
      ];

      // Each token: resistance 0, damage 1
      queueRolls(roll(0), roll(1), roll(0), roll(1));

      const results = await ToxinApplicator.applyCloud(tokens, {
        name: "Chlorine Gas",
        rating: 3,
        damageType: "L",
        drugConditionId: "poisoned",
      });

      expect(results).toHaveLength(2);
      expect(results[0].tokenId).toBe("tok1");
      expect(results[1].tokenId).toBe("tok2");
      expect(results.every(r => r.netDamage > 0 || r.negated !== undefined)).toBe(true);
    });

    it('T8: applyCloud skips token with null actor', async () => {
      const tokens = [
        { id: "tok1", actor: null }, // no actor
        { id: "tok2", actor: makeActor({ id: "a2", stamina: 2 }) },
      ];

      queueRolls(roll(0), roll(1));

      const results = await ToxinApplicator.applyCloud(tokens, {
        name: "Gas",
        rating: 2,
        damageType: "B",
      });

      // Only tok2 processed (tok1 skipped)
      expect(results).toHaveLength(1);
      expect(results[0].tokenId).toBe("tok2");
    });
  });

  describe('getDifficulty chart', () => {
    it('T9: rating→difficulty lookup matches A21 chart', () => {
      expect(ToxinApplicator.getDifficulty(1)).toBe(6);
      expect(ToxinApplicator.getDifficulty(2)).toBe(7);
      expect(ToxinApplicator.getDifficulty(3)).toBe(7);
      expect(ToxinApplicator.getDifficulty(4)).toBe(8);
      expect(ToxinApplicator.getDifficulty(5)).toBe(8);
      expect(ToxinApplicator.getDifficulty(6)).toBe(9);
      expect(ToxinApplicator.getDifficulty(7)).toBe(9);
    });
  });
});
