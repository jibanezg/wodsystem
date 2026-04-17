/**
 * STORY-062 — Round Resolution Engine E2E Tests
 * Tests resolveRound() with real resolvers, real action registry.
 * Verifies: initiative order, condition cascade, desperate defense, abort WP.
 */
import { WodCombatManager } from '../../module/combat/wod-combat-manager.js';
import { WodCombatActionRegistry } from '../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../module/combat/actions/register-actions.js';
import { CombatResolver } from '../../module/combat/domain/combat-resolver.js';
import { DamageApplicator } from '../../module/combat/domain/damage-applicator.js';

vi.mock('../../module/settings/wod-settings.js', () => ({
  WodSettings: {
    get swiftMode() { return global._testSwiftMode ?? false; },
    get cinematicDamage() { return false; },
    get defenseTimeout() { return 30; },
    get reverseDeclarationOrder() { return false; },
  },
}));

// Roll queue
let _rollQueue = [];
global.WodDicePool = {
  roll: vi.fn(async (ctx) => {
    if (_rollQueue.length > 0) return { ..._rollQueue.shift(), finalPool: ctx?.pool ?? 0, finalDifficulty: ctx?.difficulty ?? 6 };
    return { successes: 1, ones: 0, botch: false, dice: [{ value: 7, class: "success" }], finalPool: ctx?.pool ?? 0, finalDifficulty: ctx?.difficulty ?? 6 };
  }),
};
function queueRolls(...r) { _rollQueue.push(...r); }
function roll(successes, extras = {}) {
  return { successes, ones: extras.ones ?? 0, botch: extras.botch ?? false, dice: [] };
}

// Actor factory
function makeActor(overrides = {}) {
  const _flags = { wodsystem: {} };
  const levels = Array.from({ length: 7 }, (_, i) => ({
    index: i, name: ["Bruised","Hurt","Injured","Wounded","Mauled","Crippled","Incapacitated"][i],
    penalty: [0,-1,-1,-2,-2,-5,0][i], damageType: null, marked: false,
  }));
  return {
    id: overrides.id ?? "actor-1",
    name: overrides.name ?? "Actor",
    type: overrides.type ?? "Mortal",
    system: {
      attributes: { strength: 2, dexterity: overrides.dexterity ?? 3, stamina: overrides.stamina ?? 3, wits: 2 },
      abilities: { brawl: overrides.brawl ?? 2, melee: 1, firearms: 0, athletics: overrides.athletics ?? 1 },
      spheres: {}, arete: 0, combat: {},
      miscellaneous: {
        health: { maximum: 7, levels, derived: { currentPenalty: 0, totalDamage: 0, bashingDamage: 0, lethalDamage: 0, aggravatedDamage: 0, isIncapacitated: false, isDead: false } },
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

function makeCombatant(actor, init = 10) {
  return { id: `cbt-${actor.id}`, actor, name: actor.name, initiative: init, flags: { wodsystem: {} }, getFlag: vi.fn(() => null), setFlag: vi.fn(async () => {}), unsetFlag: vi.fn(async () => {}) };
}

function makeCombat(combatants, round = 1) {
  const flags = { wodsystem: { actionQueue: [], defenseIntents: [] } };
  const cMap = new Map();
  combatants.forEach(c => cMap.set(c.id, c));
  return {
    id: "combat-1", round,
    combatants: { get: (id) => cMap.get(id), find: (fn) => combatants.find(fn), forEach: (fn) => combatants.forEach(fn), some: (fn) => combatants.some(fn) },
    getFlag: vi.fn((scope, key) => flags[scope]?.[key] ?? null),
    setFlag: vi.fn(async (scope, key, value) => { if (!flags[scope]) flags[scope] = {}; flags[scope][key] = value; }),
    unsetFlag: vi.fn(async () => {}),
    system: { swiftMode: false, gmIntercept: false },
  };
}

let registry;
const mockManager = { enableCoreEffect: vi.fn(async () => {}), disableCoreEffect: vi.fn(async () => {}), isCoreEffectEnabled: vi.fn(() => false) };

beforeEach(() => {
  vi.clearAllMocks();
  _rollQueue = [];
  global._testSwiftMode = false;
  registry = new WodCombatActionRegistry();
  registerActions(registry);
  game.wod = {
    effects: { getModifiers: vi.fn(() => []), getOpponentModifiers: vi.fn(() => []) },
    coreEffectsManager: mockManager,
    actions: registry,
    combat: WodCombatManager,
  };
});

describe('STORY-062 — resolveRound()', () => {

  it('resolves actions in initiative order (highest first)', async () => {
    const actorA = makeActor({ id: "a", name: "A", dexterity: 3, brawl: 2 });
    const actorB = makeActor({ id: "b", name: "B", dexterity: 3, brawl: 2 });
    const actorC = makeActor({ id: "c", name: "C", stamina: 2 });
    const cA = makeCombatant(actorA, 9);
    const cB = makeCombatant(actorB, 5);
    const cC = makeCombatant(actorC, 3);
    const combat = makeCombat([cA, cB, cC]);
    game.combat = combat;

    // Queue: A attacks C (init 9), B attacks C (init 5)
    await WodCombatManager.queueAction(cA, { actionId: "attack-cqc", target: actorC });
    await WodCombatManager.queueAction(cB, { actionId: "attack-cqc", target: actorC });

    // A's attack: 3 success, damage 2, soak 1. B's attack: 2 success, damage 1, soak 0
    queueRolls(roll(3), roll(2), roll(1), roll(2), roll(1), roll(0));

    const result = await WodCombatManager.resolveRound(combat);

    expect(result.resolutions).toHaveLength(2);
    expect(result.resolutions[0].combatantId).toBe("cbt-a"); // Higher init first
    expect(result.resolutions[1].combatantId).toBe("cbt-b");
  });

  it('skips incapacitated combatant actions', async () => {
    const actorA = makeActor({ id: "a", name: "A" });
    // Actor B is incapacitated
    const actorB = makeActor({ id: "b", name: "B" });
    actorB.system.miscellaneous.health.derived.isIncapacitated = true;
    const cA = makeCombatant(actorA, 9);
    const cB = makeCombatant(actorB, 5);
    const combat = makeCombat([cA, cB]);
    game.combat = combat;

    await WodCombatManager.queueAction(cB, { actionId: "attack-cqc", target: actorA });

    // No rolls needed — B should be skipped
    const result = await WodCombatManager.resolveRound(combat);

    expect(result.resolutions).toHaveLength(1);
    expect(result.resolutions[0].skipped).toBe(true);
    expect(result.resolutions[0].skipReason).toContain("Incapacitated");
  });

  it('skips actions when conditions block them (generic flag check)', async () => {
    const actorA = makeActor({ id: "a", name: "A",
      effects: [{ flags: { wodsystem: { blocksActions: true } } }],
    });
    const actorB = makeActor({ id: "b", name: "B" });
    const cA = makeCombatant(actorA, 9);
    const cB = makeCombatant(actorB, 5);
    const combat = makeCombat([cA, cB]);
    game.combat = combat;

    // A has blocksActions — can't even queue normally, but let's force it into actor flags
    const decl = { id: "d1", combatantId: "cbt-a", actorId: "a", actionId: "attack-cqc",
      targetCombatantId: "cbt-b", targetActorId: "b", pool: 5, difficulty: 6,
      weaponRating: 0, damageType: "B", attackType: "melee", attackerName: "A",
      position: "normal", numOpponents: 1, fireMode: "single",
      actionIndex: 0, declaredActionCount: 1, allocatedPool: null,
      initiative: 9, declaredInRound: 1 };
    await actorA.setFlag("wodsystem", "combatDeclarations", [decl]);

    const result = await WodCombatManager.resolveRound(combat);
    expect(result.resolutions[0].skipped).toBe(true);
    expect(result.resolutions[0].skipReason).toContain("not valid");
  });

  it('clears queue after resolution', async () => {
    const actorA = makeActor({ id: "a" });
    const actorB = makeActor({ id: "b" });
    const cA = makeCombatant(actorA, 9);
    const cB = makeCombatant(actorB, 5);
    const combat = makeCombat([cA, cB]);
    game.combat = combat;

    await WodCombatManager.queueAction(cA, { actionId: "pass" });
    await WodCombatManager.resolveRound(combat);

    expect(WodCombatManager.getActionQueue(combat)).toHaveLength(0);
    expect(WodCombatManager.getDefenseIntents(combat)).toHaveLength(0);
  });

  it('handles pass/move actions without rolling', async () => {
    const actor = makeActor({ id: "a" });
    const c = makeCombatant(actor, 9);
    const combat = makeCombat([c]);
    game.combat = combat;

    await WodCombatManager.queueAction(c, { actionId: "pass" });
    const result = await WodCombatManager.resolveRound(combat);

    expect(result.resolutions[0].skipped).toBe(false);
    expect(result.resolutions[0].actionId).toBe("pass");
    expect(result.resolutions[0].attackRoll).toBeNull();
    expect(WodDicePool.roll).not.toHaveBeenCalled();
  });

  it('applies GM adjustments to pool and difficulty', async () => {
    const actorA = makeActor({ id: "a", dexterity: 3, brawl: 2 });
    const actorB = makeActor({ id: "b", stamina: 3 });
    const cA = makeCombatant(actorA, 9);
    const cB = makeCombatant(actorB, 5);
    const combat = makeCombat([cA, cB]);
    game.combat = combat;

    const decl = await WodCombatManager.queueAction(cA, { actionId: "attack-cqc", target: actorB });

    queueRolls(roll(2), roll(1), roll(0));

    const adjustments = new Map();
    adjustments.set(decl.id, { pool: 10, difficulty: 4 });

    const result = await WodCombatManager.resolveRound(combat, { adjustments });

    // Verify the attack roll used adjusted values
    const attackCall = WodDicePool.roll.mock.calls[0]?.[0];
    expect(attackCall.pool).toBe(10);
    expect(attackCall.difficulty).toBe(4);
  });

  it('emits ROUND_RESOLVED hook', async () => {
    const actor = makeActor({ id: "a" });
    const c = makeCombatant(actor, 9);
    const combat = makeCombat([c]);
    game.combat = combat;

    await WodCombatManager.queueAction(c, { actionId: "pass" });
    await WodCombatManager.resolveRound(combat);

    expect(Hooks.callAll).toHaveBeenCalledWith(
      "wod.combat.roundResolved",
      expect.objectContaining({ round: 1, resolutions: expect.any(Array) })
    );
  });
});
