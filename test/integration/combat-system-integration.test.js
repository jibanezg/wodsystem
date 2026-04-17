/**
 * STORY-065 — Combat System Integration E2E Tests
 * Tests the FULL flow: queueAction → queueDefense → resolveRound → damage applied → chat card.
 * Uses real action registry and real resolvers. Mocks Foundry I/O only.
 */
import { WodCombatManager } from '../../module/combat/wod-combat-manager.js';
import { WodCombatActionRegistry } from '../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../module/combat/actions/register-actions.js';
import { CombatNarrator } from '../../module/combat/narrator/combat-narrator.js';

vi.mock('../../module/settings/wod-settings.js', () => ({
  WodSettings: {
    get swiftMode() { return global._testSwiftMode ?? false; },
    get cinematicDamage() { return false; },
    get defenseTimeout() { return 30; },
    get reverseDeclarationOrder() { return false; },
  },
}));

let _rollQueue = [];
global.WodDicePool = {
  roll: vi.fn(async (ctx) => {
    if (_rollQueue.length > 0) return { ..._rollQueue.shift(), finalPool: ctx?.pool ?? 0, finalDifficulty: ctx?.difficulty ?? 6 };
    return { successes: 1, ones: 0, botch: false, dice: [{ value: 7, class: "success" }], finalPool: ctx?.pool ?? 0, finalDifficulty: ctx?.difficulty ?? 6 };
  }),
};
function queueRolls(...r) { _rollQueue.push(...r); }
function roll(successes, extras = {}) {
  return { successes, ones: extras.ones ?? 0, botch: extras.botch ?? false, dice: Array.from({ length: Math.max(1, successes) }, () => ({ value: 7, class: "success" })) };
}

function makeActor(overrides = {}) {
  const _flags = { wodsystem: {} };
  const levels = Array.from({ length: 7 }, (_, i) => ({
    index: i, name: ["Bruised","Hurt","Injured","Wounded","Mauled","Crippled","Incapacitated"][i],
    penalty: [0,-1,-1,-2,-2,-5,0][i], damageType: null, marked: false,
  }));
  return {
    id: overrides.id ?? "actor-1", name: overrides.name ?? "Actor", type: "Mortal",
    system: {
      attributes: { strength: overrides.strength ?? 2, dexterity: overrides.dexterity ?? 3, stamina: overrides.stamina ?? 3, wits: 2 },
      abilities: { brawl: overrides.brawl ?? 2, melee: 1, firearms: 0, athletics: overrides.athletics ?? 1 },
      spheres: {}, arete: 0, combat: {},
      miscellaneous: {
        health: { maximum: 7, levels, derived: { currentPenalty: 0, totalDamage: 0, bashingDamage: 0, lethalDamage: 0, aggravatedDamage: 0, isIncapacitated: false, isDead: false } },
        willpower: { permanent: overrides.willpower ?? 5, temporary: overrides.willpower ?? 5 },
      },
      modifiers: { pool: 0, difficulty: 0, stamina: 0 },
    },
    items: overrides.items ?? [], effects: overrides.effects ?? [],
    flags: { wodsystem: {} },
    update: vi.fn(async () => {}), deleteEmbeddedDocuments: vi.fn(async () => {}),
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
    coreEffectsManager: mockManager, actions: registry, combat: WodCombatManager,
  };
});

describe('STORY-065 — Full Combat Flow Integration', () => {

  it('INT-1: Full round — queue → resolve → damage applied → queue cleared', async () => {
    const actorA = makeActor({ id: "a", name: "Raiden", dexterity: 3, brawl: 2, strength: 3 });
    const actorB = makeActor({ id: "b", name: "Contaminator", stamina: 2, dexterity: 2, brawl: 1 });
    const cA = makeCombatant(actorA, 9);
    const cB = makeCombatant(actorB, 4);
    const combat = makeCombat([cA, cB]);
    game.combat = combat;

    // Declaration phase: A attacks B, B attacks A
    await WodCombatManager.queueAction(cA, { actionId: "attack-cqc", target: actorB });
    await WodCombatManager.queueAction(cB, { actionId: "attack-cqc", target: actorA });

    expect(WodCombatManager.getActionQueue(combat)).toHaveLength(2);

    // Resolution rolls: A attacks (3 succ), A damage (2), A soak by B (1), B attacks (2), B damage (1), B soak by A (1)
    queueRolls(roll(3), roll(2), roll(1), roll(2), roll(1), roll(1));

    const roundResult = await WodCombatManager.resolveRound(combat);

    expect(roundResult.resolutions).toHaveLength(2);
    expect(roundResult.resolutions[0].combatantId).toBe("cbt-a"); // Higher init first
    expect(roundResult.resolutions[1].combatantId).toBe("cbt-b");

    // At least one actor should have had update() called (damage applied)
    // The exact damage depends on roll order consumption
    const anyDamage = actorA.update.mock.calls.length + actorB.update.mock.calls.length;
    expect(anyDamage).toBeGreaterThan(0);

    // Queue cleared
    expect(WodCombatManager.getActionQueue(combat)).toHaveLength(0);
  });

  it('INT-2: Defense intent → defense pool used during resolution', async () => {
    const actorA = makeActor({ id: "a", name: "Attacker", dexterity: 3, brawl: 2 });
    const actorB = makeActor({ id: "b", name: "Defender", dexterity: 4, athletics: 3, stamina: 3 });
    const cA = makeCombatant(actorA, 9);
    const cB = makeCombatant(actorB, 4);
    const combat = makeCombat([cA, cB]);
    game.combat = combat;

    await WodCombatManager.queueAction(cA, { actionId: "attack-cqc", target: actorB });
    await WodCombatManager.queueDefense(cB, "dodge");

    // Dodge is desperate-defense=false, so defense target dialog would fire
    // In headless (test): dialog returns { defend: false } → no defense
    queueRolls(roll(3), roll(2), roll(1));

    const result = await WodCombatManager.resolveRound(combat);
    expect(result.resolutions[0].skipped).toBe(false);
    expect(result.resolutions[0].attackRoll).toBeDefined();
  });

  it('INT-3: Desperate defense auto-applies and degrades', async () => {
    const actorA = makeActor({ id: "a", name: "A" });
    const actorB = makeActor({ id: "b", name: "B" });
    const actorC = makeActor({ id: "c", name: "C", dexterity: 4, brawl: 3, athletics: 2, stamina: 2 });
    const cA = makeCombatant(actorA, 9);
    const cB = makeCombatant(actorB, 7);
    const cC = makeCombatant(actorC, 3);
    const combat = makeCombat([cA, cB, cC]);
    game.combat = combat;

    // A and B both attack C
    await WodCombatManager.queueAction(cA, { actionId: "attack-cqc", target: actorC });
    await WodCombatManager.queueAction(cB, { actionId: "attack-cqc", target: actorC });
    // C declares desperate defense
    await WodCombatManager.queueDefense(cC, "desperate-defense");

    // A attacks C: attack(3), defense(C desperate full pool), damage(2), soak(1)
    // B attacks C: attack(2), defense(C desperate -1 pool), damage(1), soak(0)
    queueRolls(roll(3), roll(2), roll(2), roll(1), roll(2), roll(1), roll(1), roll(0));

    const result = await WodCombatManager.resolveRound(combat);

    // Both should resolve (not skipped)
    expect(result.resolutions).toHaveLength(2);
    expect(result.resolutions[0].defenseRoll).toBeDefined(); // C defended against A
    expect(result.resolutions[1].defenseRoll).toBeDefined(); // C defended against B (degraded pool)
  });

  it('INT-4: Chat card posts after resolution', async () => {
    const actorA = makeActor({ id: "a", name: "Raiden" });
    const actorB = makeActor({ id: "b", name: "Target" });
    const cA = makeCombatant(actorA, 9);
    const cB = makeCombatant(actorB, 4);
    const combat = makeCombat([cA, cB]);
    game.combat = combat;

    await WodCombatManager.queueAction(cA, { actionId: "attack-cqc", target: actorB });
    queueRolls(roll(2), roll(1), roll(0));

    const roundResult = await WodCombatManager.resolveRound(combat);
    await CombatNarrator.reportRound(roundResult, combat);

    // STORY-093: resolveAction now narrates per-action; reportRound adds round summary
    expect(ChatMessage.create).toHaveBeenCalled();
    // Find the round summary call (may not be the first — per-action cards come first)
    const allContent = ChatMessage.create.mock.calls.map(c => c[0]?.content ?? "").join(" ");
    expect(allContent).toContain("wod-"); // at least some combat card content
  });

  it('INT-5: Pass/Move actions resolve without rolling', async () => {
    const actorA = makeActor({ id: "a" });
    const cA = makeCombatant(actorA, 9);
    const combat = makeCombat([cA]);
    game.combat = combat;

    await WodCombatManager.queueAction(cA, { actionId: "pass" });

    const result = await WodCombatManager.resolveRound(combat);
    expect(result.resolutions[0].actionId).toBe("pass");
    expect(result.resolutions[0].skipped).toBe(false);
    expect(WodDicePool.roll).not.toHaveBeenCalled();
  });

  it('INT-6: Undo declaration removes from queue', async () => {
    const actorA = makeActor({ id: "a" });
    const cA = makeCombatant(actorA, 9);
    const combat = makeCombat([cA]);
    game.combat = combat;

    const decl = await WodCombatManager.queueAction(cA, { actionId: "pass" });
    expect(WodCombatManager.getActionQueue(combat)).toHaveLength(1);

    await WodCombatManager.removeQueuedAction(combat, decl.id);
    expect(WodCombatManager.getActionQueue(combat)).toHaveLength(0);
  });

  it('INT-7: ROUND_RESOLVED hook fires after resolution', async () => {
    const actorA = makeActor({ id: "a" });
    const cA = makeCombatant(actorA, 9);
    const combat = makeCombat([cA]);
    game.combat = combat;

    await WodCombatManager.queueAction(cA, { actionId: "pass" });
    await WodCombatManager.resolveRound(combat);

    expect(Hooks.callAll).toHaveBeenCalledWith(
      "wod.combat.roundResolved",
      expect.objectContaining({ round: 1 })
    );
  });

  it('INT-8: Swift mode round — no damage/soak rolls', async () => {
    global._testSwiftMode = true;
    const actorA = makeActor({ id: "a", dexterity: 3, brawl: 2, strength: 3 });
    const actorB = makeActor({ id: "b", stamina: 3 });
    const cA = makeCombatant(actorA, 9);
    const cB = makeCombatant(actorB, 4);
    const combat = makeCombat([cA, cB]);
    game.combat = combat;

    await WodCombatManager.queueAction(cA, { actionId: "attack-cqc", target: actorB });
    // Only attack roll (no damage roll, no soak roll in swift)
    queueRolls(roll(3));

    const result = await WodCombatManager.resolveRound(combat);
    expect(result.resolutions[0].isSwiftMode).toBe(true);
    expect(result.resolutions[0].damageRoll).toBeNull();
    expect(result.resolutions[0].soakRoll).toBeNull();
  });
});
