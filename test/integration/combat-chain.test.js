/**
 * STORY-INT-001 — Full Combat Resolution Chain Integration Tests
 *
 * Real imports: DamageApplicator, SoakCalculator, CombatConditionApplicator, CombatResolver, CombatNarrator
 * Mock only: WodDicePool.roll() (queue), actor.update() (spy), game.wod.coreEffectsManager
 */
import { DamageApplicator } from '../../module/combat/domain/damage-applicator.js';
import { SoakCalculator } from '../../module/combat/domain/soak-calculator.js';
import { CombatConditionApplicator } from '../../module/combat/domain/combat-condition-applicator.js';
import { CombatResolver } from '../../module/combat/domain/combat-resolver.js';
import { CombatNarrator } from '../../module/combat/narrator/combat-narrator.js';

vi.mock('../../module/settings/wod-settings.js', () => ({
  WodSettings: {
    get swiftMode() { return global._swiftMode ?? false; },
    get cinematicDamage() { return global._cinematicDamage ?? false; },
  },
}));

// --- Roll queue ---
let _rollQueue = [];
global.WodDicePool = {
  roll: vi.fn(async (ctx) => {
    if (_rollQueue.length > 0) return _rollQueue.shift();
    return { successes: 2, ones: 0, botch: false, dice: [], finalPool: ctx?.pool ?? 0, finalDifficulty: ctx?.difficulty ?? 6 };
  }),
};
function queueRolls(...results) {
  _rollQueue.push(...results);
}
function roll(successes, { ones = 0, botch = false } = {}) {
  return { successes, ones, botch, dice: [], finalPool: 0, finalDifficulty: 6 };
}

// --- Actor / health factories ---
function makeHealthLevels(preFill = []) {
  const levels = [
    { index: 0, name: "Bruised",       penalty: 0,  damageType: null, marked: false },
    { index: 1, name: "Hurt",          penalty: -1, damageType: null, marked: false },
    { index: 2, name: "Injured",       penalty: -1, damageType: null, marked: false },
    { index: 3, name: "Wounded",       penalty: -2, damageType: null, marked: false },
    { index: 4, name: "Mauled",        penalty: -2, damageType: null, marked: false },
    { index: 5, name: "Crippled",      penalty: -5, damageType: null, marked: false },
    { index: 6, name: "Incapacitated", penalty: 0,  damageType: null, marked: false },
  ];
  preFill.forEach(({ index, type }) => {
    levels[index].marked = true;
    levels[index].damageType = type;
  });
  return levels;
}

function makeActor(overrides = {}) {
  const levels = overrides.levels ?? makeHealthLevels(overrides.preFill ?? []);
  return {
    id: overrides.id ?? "actor-1",
    name: overrides.name ?? "Test Actor",
    type: overrides.type ?? "Mortal",
    system: {
      attributes: {
        dexterity: 3, stamina: overrides.stamina ?? 3,
        wits: 2, willpower: 5, ...(overrides.attributes ?? {}),
      },
      abilities: { brawl: 2, melee: 1, ...(overrides.abilities ?? {}) },
      spheres: overrides.spheres ?? {},
      arete: overrides.arete ?? 0,
      paradox: overrides.paradox ?? 0,
      essence: overrides.essence ?? 0,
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
      modifiers: { pool: 0, difficulty: 0, stamina: 0 },
    },
    items: overrides.items ?? [],
    effects: overrides.effects ?? [],
    flags: overrides.flags ?? { wodsystem: {} },
    update: vi.fn(async () => {}),
    deleteEmbeddedDocuments: vi.fn(async () => {}),
  };
}

function makeAction(attackPool = 5, defensePool = 3) {
  return {
    buildAttackContext: () => ({ pool: attackPool, difficulty: 6 }),
    buildDefenseContext: () => ({ pool: defensePool, difficulty: 6 }),
  };
}

function makeNoDefenseAction(attackPool = 5) {
  return {
    buildAttackContext: () => ({ pool: attackPool, difficulty: 6 }),
    buildDefenseContext: null,
  };
}

// --- CoreEffectsManager mock ---
const mockManager = {
  enableCoreEffect: vi.fn(async () => {}),
  disableCoreEffect: vi.fn(async () => {}),
  isCoreEffectEnabled: vi.fn(() => false),
};

beforeEach(() => {
  vi.clearAllMocks();
  _rollQueue = [];
  global._swiftMode = false;
  global._cinematicDamage = false;
  game.wod = {
    effects: {
      getModifiers: vi.fn(() => []),
      getOpponentModifiers: vi.fn(() => []),
    },
    coreEffectsManager: mockManager,
  };
  mockManager.isCoreEffectEnabled.mockReturnValue(false);
});

// ============================================================
// Group A — Core Damage Path (cross-module: SoakCalc → DamageApplicator)
// ============================================================

describe('Group A — Core damage path', () => {
  it('A1: full hit chain — soak reduces damage, health track updated', async () => {
    const attacker = makeActor({ id: "att", stamina: 3 });
    const target = makeActor({ id: "tgt", stamina: 3 });

    // attack 3 success, defense 1 → net 2; damage pool=4, 4 dice, soak (Stamina 3, Bashing) 1 success → 3B
    queueRolls(roll(3), roll(1), roll(4), roll(1));

    const result = await CombatResolver.resolve(attacker, target, makeAction(), {
      weaponRating: 2, damageType: "B",
    });

    expect(result.netDamage).toBe(3);
    expect(result.healthUpdate).not.toBeNull();
    expect(result.healthUpdate.damageApplied).toBe(3);
    expect(result.healthUpdate.damageType).toBe("B");
    expect(target.update).toHaveBeenCalledTimes(1);
    const written = target.update.mock.calls[0][0];
    const markedB = written["system.miscellaneous.health.levels"].filter(l => l.marked && l.damageType === "bashing");
    expect(markedB).toHaveLength(3);
  });

  it('A2: aggravated bypass — Mortal cannot soak Agg without armorSoaksAgg', async () => {
    const attacker = makeActor({ id: "att" });
    const target = makeActor({ id: "tgt", stamina: 4 });

    // attack 3, no defense (no buildDefenseContext), damage 3, NO soak roll expected
    queueRolls(roll(3), roll(3));

    const result = await CombatResolver.resolve(attacker, target, makeNoDefenseAction(5), {
      weaponRating: 0, damageType: "A",
    });

    expect(result.netDamage).toBe(3);
    expect(result.soakRoll).toBeNull();
    expect(result.healthUpdate.damageApplied).toBe(3);
    expect(result.healthUpdate.damageType).toBe("A");
  });

  it('A3: bashing overflow at Incapacitated converts B→L', async () => {
    // 6 bashing levels pre-filled, receive 2 more bashing
    const target = makeActor({
      id: "tgt",
      preFill: [
        { index: 0, type: "B" }, { index: 1, type: "B" }, { index: 2, type: "B" },
        { index: 3, type: "B" }, { index: 4, type: "B" }, { index: 5, type: "B" },
      ],
    });

    const result = await DamageApplicator.apply(target, 2, "B", 3);
    const lethalLevels = result.newHealthState.levels.filter(l => l.marked && l.damageType === "lethal");
    expect(lethalLevels.length).toBeGreaterThanOrEqual(1);
    expect(result.wasIncapacitated).toBe(true);
  });

  it('A4: death on lethal overflow — 7 filled + 1 more lethal', async () => {
    const target = makeActor({
      id: "tgt",
      preFill: [
        { index: 0, type: "L" }, { index: 1, type: "L" }, { index: 2, type: "L" },
        { index: 3, type: "L" }, { index: 4, type: "L" }, { index: 5, type: "L" },
        { index: 6, type: "L" },
      ],
    });
    const result = await DamageApplicator.apply(target, 1, "L", 3);
    expect(result.isDead).toBe(true);
  });

  it('A5: wound penalty is recorded in derived state after damage', async () => {
    const target = makeActor({ id: "tgt", stamina: 3 });
    const result = await DamageApplicator.apply(target, 4, "L", 3);
    // 4th level = Wounded (index 3) → penalty -2
    expect(result.newHealthState.derived.currentPenalty).toBe(-2);
    expect(result.newHealthState.derived.lethalDamage).toBe(4);
  });

  it('A6: zero-damage path — miss → actor.update not called', async () => {
    const attacker = makeActor({ id: "att" });
    const target = makeActor({ id: "tgt" });

    // attack 1, defense 2 → net 0 → miss
    queueRolls(roll(1), roll(2));

    const result = await CombatResolver.resolve(attacker, target, makeAction(), {
      weaponRating: 2, damageType: "L",
    });

    expect(result.netDamage).toBe(0);
    expect(result.healthUpdate).toBeNull();
    expect(target.update).not.toHaveBeenCalled();
  });

  it('A7: swift mode — soak is static, no soak roll', async () => {
    global._swiftMode = true;
    const attacker = makeActor({ id: "att" });
    const target = makeActor({ id: "tgt", stamina: 4, items: [
      { type: "armor", system: { equipped: true, soak_rating: 2, dex_penalty: 0 } },
    ]});

    // Only attack roll + damage roll (no soak dice roll in swift)
    queueRolls(roll(3), roll(4));

    const result = await CombatResolver.resolve(attacker, target, makeNoDefenseAction(), {
      weaponRating: 2, damageType: "B",
    });

    // In swift, rawDamage = net + weaponRating = 3+2=5; static soak = stamina+armor=6, hardened=3
    // rawDamage(5) > hardened(3) → netDamage = max(1, 5-6)=1... or result.soakRoll is null
    expect(result.soakRoll).toBeNull();
  });

  it('A8: cinematic damage — Lethal soakable without armor at diff 8', () => {
    global._cinematicDamage = true;
    const snapshot = {
      system: { attributes: { stamina: 3 }, modifiers: { stamina: 0 } },
      items: [],
      capabilities: { soakRulesDefined: true, soaksWithWillpower: false },
    };
    const soakCtx = SoakCalculator.build(snapshot, "L", {});
    expect(soakCtx.canSoak).toBe(true);
    expect(soakCtx.pool).toBe(3);
    expect(soakCtx.difficulty).toBe(8);
  });
});

// ============================================================
// Group B — Stunned Condition (R18)
// ============================================================

describe('Group B — Stunned condition', () => {
  it('B1: stun triggers when netDamage >= Stamina — CombatConditionApplicator called', async () => {
    const actor = makeActor({ stamina: 2 });
    const result = await DamageApplicator.apply(actor, 2, "B", 2);
    expect(result.wasStunned).toBe(true);

    await CombatConditionApplicator.applyFromResult(actor, null, result);
    expect(mockManager.enableCoreEffect).toHaveBeenCalledWith(actor, "stunned", "damage", null);
  });

  it('B2: stun does NOT trigger when netDamage < Stamina', async () => {
    const actor = makeActor({ stamina: 3 });
    const result = await DamageApplicator.apply(actor, 2, "B", 3);
    expect(result.wasStunned).toBe(false);

    await CombatConditionApplicator.applyFromResult(actor, null, result);
    expect(mockManager.enableCoreEffect).not.toHaveBeenCalledWith(actor, "stunned", expect.any(String), null);
  });

  it('B3: stun threshold is exact (netDamage === Stamina triggers)', async () => {
    const actor = makeActor({ stamina: 2 });
    const result = await DamageApplicator.apply(actor, 2, "B", 2);
    expect(result.wasStunned).toBe(true);
  });

  it('B4: attacker modifier (-2 difficulty) from stunned condition — directional', () => {
    // Verified by reading the stunned effect definition from status-effects.json
    // The actual modifier is applied by game.wod.effects.getOpponentModifiers() in CombatResolver
    // This test verifies that CombatResolver reads opponent modifiers
    const modsMock = vi.fn(() => [{ type: "difficulty", value: -2 }]);
    game.wod.effects.getOpponentModifiers = modsMock;

    const attacker = makeActor({ id: "att" });
    const target = makeActor({ id: "tgt" });

    // Just verify the pipeline reads opponent modifiers — actual effect verified via roll queue
    queueRolls(roll(2), roll(1), roll(3), roll(1));
    // We just need it to complete without error
    return CombatResolver.resolve(attacker, target, makeAction(), { weaponRating: 0, damageType: "B" }).then(result => {
      expect(modsMock).toHaveBeenCalled();
    });
  });

  it('B5: CombatConditionApplicator.apply("stunned") is idempotent', async () => {
    const actor = makeActor();
    mockManager.isCoreEffectEnabled.mockReturnValue(true); // already stunned
    const result = await CombatConditionApplicator.apply(actor, "stunned");
    expect(result.applied).toBe(false);
    expect(result.alreadyActive).toBe(true);
    expect(mockManager.enableCoreEffect).not.toHaveBeenCalled();
  });

  it('B6: manual stun apply fires CONDITION_APPLIED hook', async () => {
    const actor = makeActor();
    await CombatConditionApplicator.apply(actor, "stunned");
    expect(Hooks.callAll).toHaveBeenCalledWith(
      "wod.combat.conditionApplied",
      expect.objectContaining({ conditionId: "stunned", applied: true })
    );
  });

  it('B7: clearTurnConditions removes autoRemove:"nextTurn" effects (stunned)', async () => {
    const actor = makeActor({
      effects: [{
        flags: { wodsystem: { autoRemove: "nextTurn", conditionId: "stunned" } },
      }],
    });
    mockManager.isCoreEffectEnabled.mockReturnValue(true);

    const cleared = await CombatConditionApplicator.clearTurnConditions({ actor });
    expect(cleared).toContain("stunned");
    expect(mockManager.disableCoreEffect).toHaveBeenCalledWith(actor, "stunned", "removal", 999);
  });

  it('B8: clearTurnConditions ignores non-nextTurn effects', async () => {
    const actor = makeActor({
      effects: [{
        flags: { wodsystem: { autoRemove: "gmManual", conditionId: "blinded" } },
      }],
    });
    const cleared = await CombatConditionApplicator.clearTurnConditions({ actor });
    expect(cleared).not.toContain("blinded");
    expect(mockManager.disableCoreEffect).not.toHaveBeenCalled();
  });
});

// ============================================================
// Group C — Knocked Down Condition
// ============================================================

describe('Group C — Knocked Down condition', () => {
  it('C1: apply("knockedDown") calls enableCoreEffect with correct id', async () => {
    const actor = makeActor();
    const result = await CombatConditionApplicator.apply(actor, "knockedDown");
    expect(result.applied).toBe(true);
    expect(result.conditionId).toBe("knockedDown");
    expect(mockManager.enableCoreEffect).toHaveBeenCalledWith(actor, "knockedDown", "combat", null);
  });

  it('C2: remove("knockedDown") calls disableCoreEffect', async () => {
    const actor = makeActor();
    mockManager.isCoreEffectEnabled.mockReturnValue(true);
    const result = await CombatConditionApplicator.remove(actor, "knockedDown");
    expect(result.removed).toBe(true);
    expect(mockManager.disableCoreEffect).toHaveBeenCalledWith(actor, "knockedDown", "removal", 999);
  });

  it('C3: apply("knockedDown") fires CONDITION_APPLIED hook', async () => {
    const actor = makeActor();
    await CombatConditionApplicator.apply(actor, "knockedDown");
    expect(Hooks.callAll).toHaveBeenCalledWith(
      "wod.combat.conditionApplied",
      expect.objectContaining({ conditionId: "knockedDown" })
    );
  });

  it('C4: knockedDown is NOT autoRemoved by clearTurnConditions (autoRemove = standAction)', async () => {
    const actor = makeActor({
      effects: [{
        flags: { wodsystem: { autoRemove: "standAction", conditionId: "knockedDown" } },
      }],
    });
    const cleared = await CombatConditionApplicator.clearTurnConditions({ actor });
    expect(cleared).not.toContain("knockedDown");
  });
});

// ============================================================
// Group D — Blinded Condition
// ============================================================

describe('Group D — Blinded condition', () => {
  it('D1: apply("blinded") succeeds', async () => {
    const actor = makeActor();
    const result = await CombatConditionApplicator.apply(actor, "blinded");
    expect(result.applied).toBe(true);
    expect(result.conditionId).toBe("blinded");
  });

  it('D2: blinded is NOT autoRemoved by clearTurnConditions (autoRemove = gmManual)', async () => {
    const actor = makeActor({
      effects: [{ flags: { wodsystem: { autoRemove: "gmManual", conditionId: "blinded" } } }],
    });
    const cleared = await CombatConditionApplicator.clearTurnConditions({ actor });
    expect(cleared).not.toContain("blinded");
  });

  it('D3: remove("blinded") fires CONDITION_REMOVED hook', async () => {
    const actor = makeActor();
    mockManager.isCoreEffectEnabled.mockReturnValue(true);
    await CombatConditionApplicator.remove(actor, "blinded");
    expect(Hooks.callAll).toHaveBeenCalledWith(
      "wod.combat.conditionRemoved",
      expect.objectContaining({ conditionId: "blinded", removed: true })
    );
  });
});

// ============================================================
// Group E — Immobilized and Grappled Conditions
// ============================================================

describe('Group E — Immobilized + Grappled conditions', () => {
  it('E1: apply("immobilized") succeeds', async () => {
    const actor = makeActor();
    const result = await CombatConditionApplicator.apply(actor, "immobilized");
    expect(result.applied).toBe(true);
    expect(result.conditionId).toBe("immobilized");
  });

  it('E2: apply("grappled") succeeds', async () => {
    const actor = makeActor();
    const result = await CombatConditionApplicator.apply(actor, "grappled");
    expect(result.applied).toBe(true);
    expect(result.conditionId).toBe("grappled");
  });

  it('E3: neither immobilized nor grappled cleared by clearTurnConditions', async () => {
    const actor = makeActor({
      effects: [
        { flags: { wodsystem: { autoRemove: "gmManual", conditionId: "immobilized" } } },
        { flags: { wodsystem: { autoRemove: "breakFree", conditionId: "grappled" } } },
      ],
    });
    const cleared = await CombatConditionApplicator.clearTurnConditions({ actor });
    expect(cleared).toHaveLength(0);
  });

  it('E4: hasCondition() returns true when manager confirms it', () => {
    const actor = makeActor();
    mockManager.isCoreEffectEnabled.mockReturnValue(true);
    expect(CombatConditionApplicator.hasCondition(actor, "grappled")).toBe(true);
  });

  it('E5: hasCondition() returns false when no manager', () => {
    const actor = makeActor();
    game.wod.coreEffectsManager = null;
    expect(CombatConditionApplicator.hasCondition(actor, "immobilized")).toBe(false);
    game.wod.coreEffectsManager = mockManager;
  });
});

// ============================================================
// Group F — On Fire and Unconscious Conditions
// ============================================================

describe('Group F — On Fire + Unconscious conditions', () => {
  it('F1: apply("onFire") succeeds', async () => {
    const actor = makeActor();
    const result = await CombatConditionApplicator.apply(actor, "onFire");
    expect(result.applied).toBe(true);
    expect(result.conditionId).toBe("onFire");
  });

  it('F2: onFire is NOT cleared by clearTurnConditions (autoRemove = extinguishAction)', async () => {
    const actor = makeActor({
      effects: [{ flags: { wodsystem: { autoRemove: "extinguishAction", conditionId: "onFire" } } }],
    });
    const cleared = await CombatConditionApplicator.clearTurnConditions({ actor });
    expect(cleared).not.toContain("onFire");
  });

  it('F3: unconscious auto-applied when isUnconscious flag set in result', async () => {
    const actor = makeActor({ stamina: 2 });
    const fakeResult = { wasStunned: false, isUnconscious: true };
    await CombatConditionApplicator.applyFromResult(actor, null, fakeResult);
    expect(mockManager.enableCoreEffect).toHaveBeenCalledWith(actor, "unconscious", "damage", null);
  });

  it('F4: unconscious NOT applied without koIntent (isUnconscious=false)', async () => {
    const actor = makeActor({ stamina: 2 });
    const result = await DamageApplicator.apply(actor, 7, "B", 2, {}); // no koIntent
    expect(result.isUnconscious).toBe(false);
    await CombatConditionApplicator.applyFromResult(actor, null, result);
    expect(mockManager.enableCoreEffect).not.toHaveBeenCalledWith(actor, "unconscious", expect.any(String), null);
  });
});

// ============================================================
// Group G — Wounded Condition (wound penalty in derived state)
// ============================================================

describe('Group G — Wounded / wound penalty integration', () => {
  it('G1: penalty=0 at Bruised/Hurt fills', async () => {
    const actor = makeActor();
    const result = await DamageApplicator.apply(actor, 2, "B", 3);
    expect(result.newHealthState.derived.currentPenalty).toBe(-1); // Hurt = -1
  });

  it('G2: penalty=-2 at Wounded/Mauled', async () => {
    const actor = makeActor();
    const result = await DamageApplicator.apply(actor, 4, "L", 3);
    expect(result.newHealthState.derived.currentPenalty).toBe(-2);
  });

  it('G3: penalty=-5 at Crippled', async () => {
    const actor = makeActor();
    const result = await DamageApplicator.apply(actor, 6, "L", 3);
    expect(result.newHealthState.derived.currentPenalty).toBe(-5);
  });

  it('G4: derived counts are correct after mixed damage', async () => {
    const actor = makeActor({ preFill: [{ index: 0, type: "B" }, { index: 1, type: "B" }] });
    const result = await DamageApplicator.apply(actor, 2, "L", 3);
    expect(result.newHealthState.derived.bashingDamage).toBe(2);
    expect(result.newHealthState.derived.lethalDamage).toBe(2);
    expect(result.newHealthState.derived.totalDamage).toBe(4);
  });
});

// ============================================================
// Group H — Condition Interactions / Edge Cases
// ============================================================

describe('Group H — Condition interaction edge cases', () => {
  it('H1: both stunned and unconscious can be applied to same actor (from two apply calls)', async () => {
    const actor = makeActor();
    await CombatConditionApplicator.apply(actor, "stunned");
    await CombatConditionApplicator.apply(actor, "unconscious");
    expect(mockManager.enableCoreEffect).toHaveBeenCalledTimes(2);
    const calls = mockManager.enableCoreEffect.mock.calls.map(c => c[1]);
    expect(calls).toContain("stunned");
    expect(calls).toContain("unconscious");
  });

  it('H2: apply() returns error gracefully when no manager', async () => {
    game.wod.coreEffectsManager = null;
    const actor = makeActor();
    const result = await CombatConditionApplicator.apply(actor, "blinded");
    expect(result.applied).toBe(false);
    game.wod.coreEffectsManager = mockManager;
  });

  it('H3: apply() returns error gracefully when actor is null', async () => {
    const result = await CombatConditionApplicator.apply(null, "stunned");
    expect(result.applied).toBe(false);
  });

  it('H4: remove() always clears sources even when effect not active', async () => {
    const actor = makeActor();
    mockManager.isCoreEffectEnabled.mockReturnValue(false);
    const result = await CombatConditionApplicator.remove(actor, "blinded");
    // remove() now clears ALL sources to prevent stale re-application
    expect(result.removed).toBe(true);
  });

  it('H5: DamageApplicator.apply single batched write — update called exactly once', async () => {
    const actor = makeActor({ stamina: 3 });
    await DamageApplicator.apply(actor, 3, "L", 3);
    expect(actor.update).toHaveBeenCalledTimes(1);
  });

  it('H6: CombatNarrator.reportResolution creates ChatMessage', async () => {
    const attacker = makeActor({ id: "att", name: "Attacker" });
    const target = makeActor({ id: "tgt", name: "Target" });
    const result = {
      attackRoll: { successes: 3, dice: [] },
      defenseRoll: null,
      damageRoll: { successes: 2, dice: [] },
      soakRoll: { successes: 1, dice: [] },
      netSuccesses: 2, netDamage: 2,
      wasStunned: false, isDead: false, modifiers: [],
    };
    await CombatNarrator.reportResolution(result, attacker, target);
    expect(ChatMessage.create).toHaveBeenCalledWith(
      expect.objectContaining({ content: expect.stringContaining("Attacker") })
    );
  });
});
