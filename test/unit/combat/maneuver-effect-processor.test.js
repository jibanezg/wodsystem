import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ManeuverEffectProcessor } from '../../../module/combat/domain/maneuver-effect-processor.js';
import { CombatConditionApplicator } from '../../../module/combat/domain/combat-condition-applicator.js';

function makeActor(overrides = {}) {
  return {
    id: overrides.id ?? "actor-1",
    name: overrides.name ?? "Test",
    uuid: `Actor.${overrides.id ?? "actor-1"}`,
    system: {
      attributes: { strength: 3, dexterity: 3, stamina: 3, ...overrides.attributes },
      abilities: { brawl: 2 },
      health: { derived: { currentPenalty: 0 } },
    },
    effects: overrides.effects ?? [],
  };
}

function makeResult(overrides = {}) {
  return {
    netSuccesses: 2,
    netDamage: 1,
    damageApplied: 1,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(CombatConditionApplicator, 'apply').mockResolvedValue({ applied: true });
  global.WodDicePool = {
    roll: vi.fn(async () => ({ successes: 0 })),
  };
});

describe('ManeuverEffectProcessor — process()', () => {
  it('returns empty effects for null/undefined config', async () => {
    const effects = await ManeuverEffectProcessor.process(null, makeResult(), makeActor(), makeActor());
    expect(effects.secondaryRollResult).toBeNull();
    expect(effects.selfEffectApplied).toBeNull();
  });

  it('no-op for maneuver with no Tier 3 fields', async () => {
    const config = { maneuverId: "punch" };
    const effects = await ManeuverEffectProcessor.process(config, makeResult(), makeActor(), makeActor());
    expect(effects.secondaryRollResult).toBeNull();
    expect(effects.selfEffectApplied).toBeNull();
    expect(CombatConditionApplicator.apply).not.toHaveBeenCalled();
  });
});

describe('ManeuverEffectProcessor — secondaryRoll', () => {
  const nerveStikeRoll = {
    roller: "defender", pool: "stamina", difficulty: 8, onFail: "stunned", threshold: 3,
  };

  it('triggers when net successes >= threshold', async () => {
    global.WodDicePool.roll.mockResolvedValue({ successes: 0 }); // target fails
    const config = { secondaryRoll: nerveStikeRoll };
    const result = makeResult({ netSuccesses: 4 });
    const target = makeActor({ attributes: { stamina: 3 } });

    const effects = await ManeuverEffectProcessor.process(config, result, makeActor(), target);

    expect(effects.secondaryRollResult).not.toBeNull();
    expect(effects.secondaryRollResult.rolled).toBe(true);
    expect(effects.secondaryRollResult.failed).toBe(true);
    expect(effects.secondaryRollResult.conditionApplied).toBe("stunned");
    expect(CombatConditionApplicator.apply).toHaveBeenCalledWith(target, "stunned");
  });

  it('skips when net successes < threshold', async () => {
    const config = { secondaryRoll: nerveStikeRoll };
    const result = makeResult({ netSuccesses: 2 }); // below threshold of 3

    const effects = await ManeuverEffectProcessor.process(config, result, makeActor(), makeActor());

    expect(effects.secondaryRollResult).toBeNull();
    expect(global.WodDicePool.roll).not.toHaveBeenCalled();
  });

  it('triggers without threshold (Pistol Whip)', async () => {
    global.WodDicePool.roll.mockResolvedValue({ successes: 0 });
    const config = { secondaryRoll: { roller: "defender", pool: "stamina", difficulty: 8, onFail: "stunned" } };
    const target = makeActor({ attributes: { stamina: 2 } });

    const effects = await ManeuverEffectProcessor.process(config, makeResult(), makeActor(), target);

    expect(effects.secondaryRollResult.rolled).toBe(true);
    expect(effects.secondaryRollResult.failed).toBe(true);
    expect(CombatConditionApplicator.apply).toHaveBeenCalledWith(target, "stunned");
  });

  it('no condition when target succeeds', async () => {
    global.WodDicePool.roll.mockResolvedValue({ successes: 2 }); // target passes
    const config = { secondaryRoll: { roller: "defender", pool: "stamina", difficulty: 8, onFail: "stunned" } };
    const target = makeActor({ attributes: { stamina: 4 } });

    const effects = await ManeuverEffectProcessor.process(config, makeResult(), makeActor(), target);

    expect(effects.secondaryRollResult.rolled).toBe(true);
    expect(effects.secondaryRollResult.failed).toBe(false);
    expect(effects.secondaryRollResult.conditionApplied).toBeNull();
    expect(CombatConditionApplicator.apply).not.toHaveBeenCalled();
  });
});

describe('ManeuverEffectProcessor — selfEffect', () => {
  it('applies when: "allDamageSoaked" and netDamage is 0 (Head Butt)', async () => {
    const config = { selfEffect: { condition: "stunned", when: "allDamageSoaked", duration: "1-turn" } };
    const result = makeResult({ netDamage: 0 }); // all damage soaked
    const attacker = makeActor({ id: "att" });

    const effects = await ManeuverEffectProcessor.process(config, result, attacker, makeActor());

    expect(effects.selfEffectApplied).not.toBeNull();
    expect(effects.selfEffectApplied.conditionApplied).toBe("stunned");
    expect(CombatConditionApplicator.apply).toHaveBeenCalledWith(attacker, "stunned", expect.objectContaining({ duration: "1-turn" }));
  });

  it('does NOT apply when: "allDamageSoaked" and damage got through', async () => {
    const config = { selfEffect: { condition: "stunned", when: "allDamageSoaked", duration: "1-turn" } };
    const result = makeResult({ netDamage: 2 }); // damage got through

    const effects = await ManeuverEffectProcessor.process(config, result, makeActor(), makeActor());

    expect(effects.selfEffectApplied).toBeNull();
    expect(CombatConditionApplicator.apply).not.toHaveBeenCalled();
  });

  it('applies when: "always" regardless of result (Great Blow)', async () => {
    const config = { selfEffect: { condition: "vulnerability", when: "always", duration: "until-end-of-turn", modifier: -1 } };
    const attacker = makeActor({ id: "att" });

    const effects = await ManeuverEffectProcessor.process(config, makeResult(), attacker, makeActor());

    expect(effects.selfEffectApplied.conditionApplied).toBe("vulnerability");
    expect(CombatConditionApplicator.apply).toHaveBeenCalledWith(attacker, "vulnerability", expect.any(Object));
  });
});

describe('ManeuverEffectProcessor — modifySoakContext()', () => {
  it('bypasses: true removes armor dice', () => {
    const config = { armorInteraction: { bypasses: true } };
    const soak = { armorDice: 3, armorRating: 3 };

    const result = ManeuverEffectProcessor.modifySoakContext(config, soak);

    expect(result.armorDice).toBe(0);
    expect(result.maneuverUseless).toBe(false);
  });

  it('uselessAbove: 3 flags maneuver as useless when armor >= 3', () => {
    const config = { armorInteraction: { bypasses: false, uselessAbove: 3 } };
    const soak = { armorDice: 3, armorRating: 3 };

    const result = ManeuverEffectProcessor.modifySoakContext(config, soak);

    expect(result.maneuverUseless).toBe(true);
  });

  it('uselessAbove: 3 does NOT flag when armor < 3', () => {
    const config = { armorInteraction: { bypasses: false, uselessAbove: 3 } };
    const soak = { armorDice: 2, armorRating: 2 };

    const result = ManeuverEffectProcessor.modifySoakContext(config, soak);

    expect(result.maneuverUseless).toBe(false);
  });

  it('no armorInteraction returns unmodified context', () => {
    const soak = { armorDice: 3, armorRating: 3 };
    const result = ManeuverEffectProcessor.modifySoakContext({}, soak);
    expect(result.armorDice).toBe(3);
    expect(result.maneuverUseless).toBe(false);
  });
});

describe('ManeuverEffectProcessor — modifyDamagePool()', () => {
  it('damageUsesTargetStat: substitutes target attribute for damage', () => {
    const config = { damageUsesTargetStat: "strength" };
    const targetSnap = { system: { attributes: { strength: 5 } } };

    const result = ManeuverEffectProcessor.modifyDamagePool(config, 3, 0, targetSnap);

    expect(result.damagePool).toBe(5); // Target Str, not attacker's 3
  });

  it('addsSuccessesToDamage: adds net successes to pool', () => {
    const config = { addsSuccessesToDamage: true };

    const result = ManeuverEffectProcessor.modifyDamagePool(config, 6, 3, {});

    expect(result.damagePool).toBe(9); // 6 + 3 successes
  });

  it('both damageUsesTargetStat AND addsSuccessesToDamage', () => {
    const config = { damageUsesTargetStat: "strength", addsSuccessesToDamage: true };
    const targetSnap = { system: { attributes: { strength: 4 } } };

    const result = ManeuverEffectProcessor.modifyDamagePool(config, 3, 2, targetSnap);

    expect(result.damagePool).toBe(6); // Target Str 4 + 2 successes
  });

  it('no modifiers returns original pool', () => {
    const result = ManeuverEffectProcessor.modifyDamagePool({}, 5, 3, {});
    expect(result.damagePool).toBe(5);
  });

  it('null config returns original pool', () => {
    const result = ManeuverEffectProcessor.modifyDamagePool(null, 5, 3, {});
    expect(result.damagePool).toBe(5);
  });
});
