import { DamageApplicator } from '../../../module/combat/domain/damage-applicator.js';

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

function makeTarget(overrides = {}) {
  const levels = overrides.levels ?? makeHealthLevels();
  return {
    id: "target-1",
    system: {
      miscellaneous: {
        health: {
          maximum: 7,
          levels,
          derived: {
            currentPenalty: 0, totalDamage: 0,
            bashingDamage: 0, lethalDamage: 0, aggravatedDamage: 0,
            isIncapacitated: false,
          },
        },
      },
      essence: overrides.essence ?? 20,
    },
    update: vi.fn(async () => {}),
  };
}

function makePreDamagedTarget(markedCount, damageType = "B") {
  const levels = makeHealthLevels();
  for (let i = 0; i < markedCount && i < levels.length; i++) {
    levels[i].marked = true;
    levels[i].damageType = damageType;
  }
  return makeTarget({ levels });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('DamageApplicator.apply()', () => {
  describe('Basic bashing damage', () => {
    it('marks correct number of health levels', async () => {
      const target = makeTarget();
      const result = await DamageApplicator.apply(target, 3, "B", 3);
      expect(result.damageApplied).toBe(3);
      expect(result.damageType).toBe("B");
      expect(target.update).toHaveBeenCalledTimes(1);
    });

    it('returns 0 damage when netDamage <= 0', async () => {
      const target = makeTarget();
      const result = await DamageApplicator.apply(target, 0, "B", 3);
      expect(result.damageApplied).toBe(0);
      expect(target.update).not.toHaveBeenCalled();
    });
  });

  describe('Overflow rules (R08)', () => {
    it('fills from Bruised upward', async () => {
      const target = makeTarget();
      const result = await DamageApplicator.apply(target, 4, "L", 3);
      const marked = result.newHealthState.levels.filter(l => l.marked);
      expect(marked).toHaveLength(4);
      expect(marked[0].name).toBe("Bruised");
      expect(marked[3].name).toBe("Wounded");
    });

    it('reaching Incapacitated sets wasIncapacitated', async () => {
      const target = makeTarget();
      const result = await DamageApplicator.apply(target, 7, "L", 3);
      expect(result.wasIncapacitated).toBe(true);
    });

    it('lethal overflow at Incapacitated = isDead', async () => {
      const target = makePreDamagedTarget(6, "L"); // all but Incapacitated filled
      const result = await DamageApplicator.apply(target, 2, "L", 3);
      expect(result.isDead).toBe(true);
    });

    it('bashing overflow at Incapacitated converts bashing to lethal', async () => {
      const target = makePreDamagedTarget(6, "B"); // 6 bashing boxes filled
      const result = await DamageApplicator.apply(target, 2, "B", 3);
      // Incapacitated filled (7th box) + 1 overflow → 1 bashing converted to lethal
      const lethalLevels = result.newHealthState.levels.filter(l => l.damageType === "lethal");
      expect(lethalLevels.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('Stun detection (R18)', () => {
    it('wasStunned = true when netDamage >= stamina', async () => {
      const target = makeTarget();
      const result = await DamageApplicator.apply(target, 3, "B", 3);
      expect(result.wasStunned).toBe(true);
    });

    it('wasStunned = false when netDamage < stamina', async () => {
      const target = makeTarget();
      const result = await DamageApplicator.apply(target, 2, "B", 3);
      expect(result.wasStunned).toBe(false);
    });

    it('wasStunned = false when stamina is 0', async () => {
      const target = makeTarget();
      const result = await DamageApplicator.apply(target, 5, "B", 0);
      expect(result.wasStunned).toBe(false);
    });
  });

  describe('KO rules (R39)', () => {
    it('isUnconscious when bashing to Incapacitated + koIntent', async () => {
      const target = makeTarget();
      const result = await DamageApplicator.apply(target, 7, "B", 3, { koIntent: true });
      expect(result.wasIncapacitated).toBe(true);
      expect(result.isUnconscious).toBe(true);
    });

    it('not unconscious without koIntent', async () => {
      const target = makeTarget();
      const result = await DamageApplicator.apply(target, 7, "B", 3, {});
      expect(result.wasIncapacitated).toBe(true);
      expect(result.isUnconscious).toBe(false);
    });

    it('not unconscious for lethal to Incapacitated', async () => {
      const target = makeTarget();
      const result = await DamageApplicator.apply(target, 7, "L", 3, { koIntent: true });
      expect(result.isUnconscious).toBe(false); // KO only for bashing
    });
  });

  describe('Hooks', () => {
    it('emits DAMAGE_APPLIED hook', async () => {
      const target = makeTarget();
      await DamageApplicator.apply(target, 2, "B", 3);
      expect(Hooks.callAll).toHaveBeenCalledWith("wod.combat.damageApplied", expect.any(Object));
    });

    it('emits COMBAT_TRAUMA on incapacitation', async () => {
      const target = makeTarget();
      await DamageApplicator.apply(target, 7, "L", 3);
      const traumaCalls = Hooks.callAll.mock.calls.filter(c => c[0] === "wod.combat.combatTrauma" || c[0]?.includes?.("Trauma"));
      expect(traumaCalls.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('Single batched write', () => {
    it('calls target.update() exactly once per apply', async () => {
      const target = makeTarget();
      await DamageApplicator.apply(target, 5, "B", 3);
      expect(target.update).toHaveBeenCalledTimes(1);
    });
  });
});

describe('DamageApplicator.applyEssence()', () => {
  it('reduces essence by amount', async () => {
    const target = makeTarget({ essence: 20 });
    const result = await DamageApplicator.applyEssence(target, 5);
    expect(result.previous).toBe(20);
    expect(result.current).toBe(15);
    expect(result.clamped).toBe(false);
  });

  it('clamps essence to 0', async () => {
    const target = makeTarget({ essence: 3 });
    const result = await DamageApplicator.applyEssence(target, 10);
    expect(result.current).toBe(0);
    expect(result.clamped).toBe(true);
  });

  it('calls target.update() once', async () => {
    const target = makeTarget({ essence: 10 });
    await DamageApplicator.applyEssence(target, 3);
    expect(target.update).toHaveBeenCalledTimes(1);
  });

  it('reads and writes the Spirit sheet field system.advantages.essence.current', async () => {
    const target = makeTarget();
    target.system.advantages = { essence: { current: 12, maximum: 15 } };
    const result = await DamageApplicator.applyEssence(target, 4);
    expect(result.previous).toBe(12);
    expect(result.current).toBe(8);
    expect(target.update).toHaveBeenCalledWith({ "system.advantages.essence.current": 8 });
  });
});

describe('DamageApplicator with a longer health track (hybrids: extra Mauled levels)', () => {
  const nineLevels = () => ["Bruised", "Hurt", "Injured", "Wounded", "Mauled", "Mauled", "Mauled", "Crippled", "Incapacitated"]
    .map((name, index) => ({ index, name, penalty: 0, damageType: null, marked: false }));

  it('7 damage on 9 levels is not Incapacitated (the last level is)', async () => {
    const target = makeTarget({ levels: nineLevels() });
    const result = await DamageApplicator.apply(target, 7, "L", 3);
    expect(result.wasIncapacitated).toBe(false);
    expect(result.isDead).toBe(false);
  });

  it('9 damage fills the track and Incapacitates; overflow beyond it kills', async () => {
    expect((await DamageApplicator.apply(makeTarget({ levels: nineLevels() }), 9, "L", 3)).wasIncapacitated).toBe(true);
    expect((await DamageApplicator.apply(makeTarget({ levels: nineLevels() }), 10, "L", 3)).isDead).toBe(true);
  });
});
