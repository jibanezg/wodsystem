/**
 * STORY-INT-002 — End-to-End Combat Flow Tests
 *
 * Tests the REAL path: WodCombatManager.resolveAction() → CombatResolver → DamageApplicator
 * This is the path the UI takes. No makeAction() helpers — uses the actual action registry.
 *
 * Purpose: Find wiring gaps between WodCombatManager, action handlers, CombatResolver,
 * WodDefenseDialog, SoakCalculator, DamageApplicator, and CombatNarrator.
 */
import { WodCombatManager } from '../../module/combat/wod-combat-manager.js';
import { WodCombatActionRegistry } from '../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../module/combat/actions/register-actions.js';
import { CombatResolver } from '../../module/combat/domain/combat-resolver.js';
import { DamageApplicator } from '../../module/combat/domain/damage-applicator.js';
import { SoakCalculator } from '../../module/combat/domain/soak-calculator.js';
import { CombatNarrator } from '../../module/combat/narrator/combat-narrator.js';
import { ActionValidator } from '../../module/combat/domain/action-validator.js';

vi.mock('../../module/settings/wod-settings.js', () => ({
  WodSettings: {
    get swiftMode() { return global._testSwiftMode ?? false; },
    get cinematicDamage() { return global._testCinematicDamage ?? false; },
    get defenseTimeout() { return 30; },
  },
}));

// --- Roll queue (intercepts WodDicePool.roll) ---
let _rollQueue = [];
global.WodDicePool = {
  roll: vi.fn(async (ctx) => {
    if (_rollQueue.length > 0) {
      const next = _rollQueue.shift();
      return { ...next, finalPool: ctx?.pool ?? 0, finalDifficulty: ctx?.difficulty ?? 6 };
    }
    return { successes: 1, ones: 0, botch: false, dice: [{ value: 6, class: "success" }], finalPool: ctx?.pool ?? 0, finalDifficulty: ctx?.difficulty ?? 6 };
  }),
};

function queueRolls(...results) {
  _rollQueue.push(...results);
}
function roll(successes, extras = {}) {
  return {
    successes,
    ones: extras.ones ?? 0,
    botch: extras.botch ?? false,
    dice: Array.from({ length: successes }, () => ({ value: 7, class: "success" })),
  };
}

// --- Actor factory (simulates a real Foundry actor) ---
function makeActor(overrides = {}) {
  const _flags = { wodsystem: {} };
  const levels = [
    { index: 0, name: "Bruised",       penalty: 0,  damageType: null, marked: false },
    { index: 1, name: "Hurt",          penalty: -1, damageType: null, marked: false },
    { index: 2, name: "Injured",       penalty: -1, damageType: null, marked: false },
    { index: 3, name: "Wounded",       penalty: -2, damageType: null, marked: false },
    { index: 4, name: "Mauled",        penalty: -2, damageType: null, marked: false },
    { index: 5, name: "Crippled",      penalty: -5, damageType: null, marked: false },
    { index: 6, name: "Incapacitated", penalty: 0,  damageType: null, marked: false },
  ];
  return {
    id: overrides.id ?? "actor-1",
    name: overrides.name ?? "TestActor",
    type: overrides.type ?? "Mortal",
    system: {
      attributes: {
        strength: overrides.strength ?? 2,
        dexterity: overrides.dexterity ?? 3,
        stamina: overrides.stamina ?? 3,
        wits: 2,
        ...(overrides.attributes ?? {}),
      },
      abilities: {
        brawl: overrides.brawl ?? 2,
        melee: overrides.melee ?? 1,
        firearms: overrides.firearms ?? 0,
        athletics: overrides.athletics ?? 1,
        ...(overrides.abilities ?? {}),
      },
      spheres: overrides.spheres ?? {},
      arete: overrides.arete ?? 0,
      essence: overrides.essence ?? undefined,
      combat: overrides.combat ?? {},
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
        willpower: { permanent: overrides.willpower ?? 5, temporary: overrides.willpower ?? 5 },
      },
      modifiers: { pool: 0, difficulty: 0, stamina: 0 },
    },
    items: overrides.items ?? [],
    effects: overrides.effects ?? [],
    flags: { wodsystem: {} },
    update: vi.fn(async () => {}),
    deleteEmbeddedDocuments: vi.fn(async () => {}),
    testUserPermission: vi.fn(() => true),
    getFlag: vi.fn((scope, key) => _flags[scope]?.[key] ?? null),
    setFlag: vi.fn(async (scope, key, value) => {
      if (!_flags[scope]) _flags[scope] = {};
      _flags[scope][key] = value;
    }),
    unsetFlag: vi.fn(async (scope, key) => {
      if (_flags[scope]) delete _flags[scope][key];
    }),
  };
}

// --- Combatant factory ---
function makeCombatant(actor, overrides = {}) {
  return {
    id: overrides.id ?? `cbt-${actor.id}`,
    actor,
    name: actor.name,
    initiative: overrides.initiative ?? 10,
    flags: { wodsystem: {} },
    getFlag: vi.fn((scope, key) => null),
    setFlag: vi.fn(async () => {}),
    unsetFlag: vi.fn(async () => {}),
  };
}

// --- Setup ---
let registry;

beforeEach(() => {
  vi.clearAllMocks();
  _rollQueue = [];
  global._testSwiftMode = false;
  global._testCinematicDamage = false;

  // Real action registry with all 12 actions
  registry = new WodCombatActionRegistry();
  registerActions(registry);

  game.wod = {
    effects: {
      getModifiers: vi.fn(() => []),
      getOpponentModifiers: vi.fn(() => []),
    },
    coreEffectsManager: {
      enableCoreEffect: vi.fn(async () => {}),
      disableCoreEffect: vi.fn(async () => {}),
      isCoreEffectEnabled: vi.fn(() => false),
    },
    actions: registry,
    combat: WodCombatManager,
  };
});

// ============================================================
// E2E-1: CQC Attack through WodCombatManager
// This tests the ACTUAL path the palette uses
// ============================================================

describe('E2E — WodCombatManager → CombatResolver full chain', () => {

  it('E2E-1: CQC attack — manager routes to CombatResolver, damage applied to target', async () => {
    const attacker = makeActor({ id: "att", name: "Raiden", dexterity: 3, brawl: 2, strength: 3 });
    const target = makeActor({ id: "tgt", name: "Contaminator", stamina: 2 });
    const combatant = makeCombatant(attacker);

    // Attack: 3 successes, Defense: null (no defense wired yet), Damage: 2 successes, Soak: 1 success
    // CQC pool = Dex(3) + Brawl(2) = 5
    // Damage pool = Strength(3) + net(3) = 6 at diff 6
    // Soak pool = Stamina(2) at diff 6 (bashing)
    queueRolls(
      roll(3),  // attack roll
      // defense roll — depends on whether awaitDefense finds a handler
      roll(2),  // damage roll
      roll(1),  // soak roll
    );

    const result = await WodCombatManager.resolveAction(combatant, {
      actionId: "attack-cqc",
      target,
    });

    // If wiring is correct:
    // - result should have attackRoll, damageRoll
    // - netDamage should be > 0
    // - target.update should have been called (health written)
    expect(result).toBeDefined();
    expect(result.error).toBeUndefined();
    expect(result.attackRoll).toBeDefined();
    expect(result.attackRoll.successes).toBe(3);
    expect(result.damageRoll).toBeDefined();
    expect(result.netDamage).toBeGreaterThanOrEqual(0);
    expect(target.update).toHaveBeenCalled();
  });

  it('E2E-2: CQC attack — attack pool uses correct Dex + Brawl values', async () => {
    const attacker = makeActor({ id: "att", dexterity: 4, brawl: 3 });
    const target = makeActor({ id: "tgt", stamina: 2 });
    const combatant = makeCombatant(attacker);

    queueRolls(roll(2), roll(1), roll(0));

    await WodCombatManager.resolveAction(combatant, {
      actionId: "attack-cqc",
      target,
    });

    // Verify the first WodDicePool.roll call used pool = Dex(4) + Brawl(3) = 7
    const firstRollCall = WodDicePool.roll.mock.calls[0]?.[0];
    expect(firstRollCall).toBeDefined();
    expect(firstRollCall.pool).toBe(7);
    expect(firstRollCall.rollType).toBe("attack");
  });

  it('E2E-3: Melee attack — requires weapon, uses Dex + Melee pool', async () => {
    const sword = {
      type: "weapon",
      name: "Longsword",
      system: {
        equipped: true,
        weapon_category: "melee-blade",
        damage_rating: 4,
        damage_type: "L",
      },
    };
    const attacker = makeActor({ id: "att", dexterity: 3, melee: 3, items: [sword] });
    const target = makeActor({ id: "tgt", stamina: 3 });
    const combatant = makeCombatant(attacker);

    queueRolls(roll(3), roll(2), roll(1));

    const result = await WodCombatManager.resolveAction(combatant, {
      actionId: "attack-melee",
      target,
    });

    expect(result).toBeDefined();
    expect(result.error).toBeUndefined();

    // Verify pool = Dex(3) + Melee(3) = 6
    const attackCall = WodDicePool.roll.mock.calls[0]?.[0];
    expect(attackCall.pool).toBe(6);
  });

  it('E2E-4: Miss — attack successes ≤ defense → no damage roll, no health update', async () => {
    const attacker = makeActor({ id: "att" });
    const target = makeActor({ id: "tgt" });
    const combatant = makeCombatant(attacker);

    // Attack: 1 success, (possible defense), miss expected
    queueRolls(roll(0));

    const result = await WodCombatManager.resolveAction(combatant, {
      actionId: "attack-cqc",
      target,
    });

    // 0 attack successes = miss (or botch)
    expect(result).toBeDefined();
    if (!result.botch) {
      expect(result.netDamage).toBe(0);
      expect(target.update).not.toHaveBeenCalled();
    }
  });

  it('E2E-5: Botch — terminates chain, no damage', async () => {
    const attacker = makeActor({ id: "att" });
    const target = makeActor({ id: "tgt" });
    const combatant = makeCombatant(attacker);

    queueRolls(roll(0, { ones: 2, botch: true }));

    const result = await WodCombatManager.resolveAction(combatant, {
      actionId: "attack-cqc",
      target,
    });

    expect(result).toBeDefined();
    expect(result.botch).toBe(true);
    expect(result.netDamage).toBe(0);
    expect(target.update).not.toHaveBeenCalled();
  });

  it('E2E-6: Swift Mode — no damage dice roll, static damage math', async () => {
    global._testSwiftMode = true;
    const attacker = makeActor({ id: "att", dexterity: 3, brawl: 2, strength: 3 });
    const target = makeActor({ id: "tgt", stamina: 3 });
    const combatant = makeCombatant(attacker);

    // Only attack roll needed (no defense dialog, no damage roll, no soak roll in swift)
    queueRolls(roll(3));

    const result = await WodCombatManager.resolveAction(combatant, {
      actionId: "attack-cqc",
      target,
      weaponRating: 0, // CQC uses strength as base
    });

    expect(result).toBeDefined();
    expect(result.error).toBeUndefined();
    // Swift: damageRoll should be null (static damage)
    expect(result.damageRoll).toBeNull();
    // Swift: soakRoll should be null (static soak)
    expect(result.soakRoll).toBeNull();
  });

  it('E2E-7: Defense buttons declare defense preference, not execute action', async () => {
    const defender = makeActor({ id: "def", name: "Defender" });
    const combatant = makeCombatant(defender);

    const result = await WodCombatManager.resolveAction(combatant, {
      actionId: "defense",
      maneuverId: "dodge",
    });

    // Defense should NOT route to CombatResolver
    // It should either set a flag or return a declaration, NOT a full resolution result
    expect(result).toBeDefined();
    expect(result.attackRoll).toBeUndefined(); // no attack happened
    // STORY-095: Defense returns specific maneuver ID as defenseType
    expect(result.defenseType).toBe("dodge");
    expect(result.declared).toBe(true);
  });

  it('E2E-8: Chat narration fires after successful attack', async () => {
    const attacker = makeActor({ id: "att", name: "Raiden" });
    const target = makeActor({ id: "tgt", name: "Contaminator", stamina: 2 });
    const combatant = makeCombatant(attacker);

    queueRolls(roll(3), roll(2), roll(1));

    await WodCombatManager.resolveAction(combatant, {
      actionId: "attack-cqc",
      target,
    });

    // ChatMessage.create should have been called for the narration
    expect(ChatMessage.create).toHaveBeenCalled();
    const content = ChatMessage.create.mock.calls[0]?.[0]?.content ?? "";
    expect(content).toContain("Raiden");
    expect(content).toContain("Contaminator");
  });

  it('E2E-9: Multiple opponent penalty (+difficulty) applied to attack', async () => {
    const attacker = makeActor({ id: "att", dexterity: 3, brawl: 2 });
    const target = makeActor({ id: "tgt", stamina: 2 });
    const combatant = makeCombatant(attacker);

    queueRolls(roll(2), roll(1), roll(0));

    await WodCombatManager.resolveAction(combatant, {
      actionId: "attack-cqc",
      target,
      numOpponents: 3,
    });

    // Attack difficulty should be 6 + (3-1) = 8 — +1 per ADDITIONAL opponent
    const attackCall = WodDicePool.roll.mock.calls[0]?.[0];
    expect(attackCall).toBeDefined();
    expect(attackCall.difficulty).toBe(8);
  });

  it('E2E-10: Soak prevents full damage — Bashing soaked by Stamina', async () => {
    const attacker = makeActor({ id: "att", strength: 2 });
    const target = makeActor({ id: "tgt", stamina: 4 });
    const combatant = makeCombatant(attacker);

    // Attack: 3 success, no defense, damage: 2, soak: 2 → net 0
    queueRolls(roll(3), roll(2), roll(2));

    const result = await WodCombatManager.resolveAction(combatant, {
      actionId: "attack-cqc",
      target,
    });

    expect(result).toBeDefined();
    if (!result.error) {
      expect(result.netDamage).toBe(0);
      expect(target.update).not.toHaveBeenCalled();
    }
  });
});
