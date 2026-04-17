import { WOD_HOOKS, WodHooks } from '../../../module/hooks/wod-hooks.js';

describe('WOD_HOOKS', () => {
  it('is a frozen object', () => {
    expect(Object.isFrozen(WOD_HOOKS)).toBe(true);
  });

  it('cannot be modified', () => {
    expect(() => { WOD_HOOKS.NEW_KEY = "test"; }).toThrow();
  });

  it('contains all 31 expected hook names', () => {
    const expectedKeys = [
      'ATTACK_DECLARED', 'DEFENSE_DECLARED', 'ROLL_COMPLETED', 'DAMAGE_APPLIED',
      'ACTION_RESOLVED', 'TURN_STARTED', 'TURN_ENDED', 'COMBAT_STARTED', 'COMBAT_ENDED',
      'EFFECT_APPLIED', 'EFFECT_REMOVED', 'CONDITION_APPLIED', 'CONDITION_REMOVED',
      'PARADOX_ACCUMULATED', 'BACKLASH_TRIGGERED', 'BACKLASH_AVAILABLE', 'PARADOX_DISCHARGED',
      'TOXIN_APPLIED', 'TOXIN_INTERVAL_TICK',
      'SPIRIT_DESTROYED', 'MAGICK_DODGE_OPPORTUNITY',
      'HAZARD_APPLIED', 'COMBAT_TRAUMA', 'PATCH_APPLIED',
      'GENERAL_ACTION_RESOLVED', 'ALL_DECLARED', 'ROUND_RESOLVED', 'COMBAT_NARRATED', 'TURN_TIMER_EXPIRED',
      'ITEM_ACQUIRED', 'ITEM_REMOVED',
    ];
    for (const key of expectedKeys) {
      expect(WOD_HOOKS).toHaveProperty(key);
    }
    expect(Object.keys(WOD_HOOKS)).toHaveLength(32); // +1 ONGOING_EFFECT_TICK (STORY-081)
  });

  it('all values are non-empty strings', () => {
    for (const [key, value] of Object.entries(WOD_HOOKS)) {
      expect(typeof value).toBe('string');
      expect(value.length).toBeGreaterThan(0);
    }
  });

  it('all values start with "wod."', () => {
    for (const value of Object.values(WOD_HOOKS)) {
      expect(value.startsWith('wod.')).toBe(true);
    }
  });

  it('has no duplicate values', () => {
    const values = Object.values(WOD_HOOKS);
    const uniqueValues = new Set(values);
    expect(uniqueValues.size).toBe(values.length);
  });
});

describe('WodHooks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('callSequential', () => {
    it('calls Hooks.callAll with the hook name and data', async () => {
      const data = { actor: 'test', amount: 5 };
      await WodHooks.callSequential(WOD_HOOKS.DAMAGE_APPLIED, data);
      expect(Hooks.callAll).toHaveBeenCalledWith('wod.combat.damageApplied', data);
    });

    it('can be awaited', async () => {
      const result = WodHooks.callSequential(WOD_HOOKS.TURN_STARTED, {});
      expect(result).toBeInstanceOf(Promise);
      await result;
    });
  });

  describe('callParallel', () => {
    it('calls Hooks.callAll with the hook name and data', () => {
      const data = { itemId: 'sword-01' };
      WodHooks.callParallel(WOD_HOOKS.ITEM_ACQUIRED, data);
      expect(Hooks.callAll).toHaveBeenCalledWith('wod.items.acquired', data);
    });

    it('does not return a promise', () => {
      const result = WodHooks.callParallel(WOD_HOOKS.COMBAT_STARTED, {});
      expect(result).toBeUndefined();
    });
  });
});
