/**
 * Epic 9 — Combat Flow Integration Tests
 * Verifies that resolveRound() delegates to resolveAction() and
 * all Epic 8 features work through the production path.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { WodCombatManager } from '../../module/combat/wod-combat-manager.js';
import { WodCombatActionRegistry } from '../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../module/combat/actions/register-actions.js';
import { ManeuverRegistry, registerManeuvers } from '../../module/combat/domain/maneuver-registry.js';
import { CombatMemory } from '../../module/combat/domain/combat-memory.js';
import { CombatTrace } from '../../module/combat/combat-trace.js';

function makeActor(opts = {}) {
  return {
    id: opts.id ?? "a1",
    name: opts.name ?? "TestActor",
    uuid: `Actor.${opts.id ?? "a1"}`,
    system: {
      attributes: { dexterity: 3, strength: 3, stamina: 2, ...opts.attributes },
      abilities: { brawl: 3, melee: 2, athletics: 2, firearms: 2, ...opts.abilities },
      health: { derived: { currentPenalty: 0, isIncapacitated: false, isDead: false } },
      miscellaneous: { health: { derived: { currentPenalty: 0, isIncapacitated: false, isDead: false } } },
      arete: opts.arete ?? 0,
    },
    items: opts.items ?? [],
    effects: opts.effects ?? [],
    capabilities: { aretePool: opts.arete ?? 0, canCountermagick: false, ...opts.capabilities },
    getFlag: vi.fn((ns, key) => null),
    setFlag: vi.fn(async () => {}),
    unsetFlag: vi.fn(async () => {}),
    update: vi.fn(async () => {}),
  };
}

function makeCombatant(actor, init = 10) {
  return {
    id: `comb-${actor.id}`,
    actor,
    initiative: init,
    defeated: false,
    flags: {},
    getFlag: vi.fn(() => null),
    setFlag: vi.fn(async () => {}),
    unsetFlag: vi.fn(async () => {}),
  };
}

function makeCombat(combatants) {
  const map = new Map();
  combatants.forEach(c => map.set(c.id, c));
  return {
    round: 1,
    turn: 0,
    started: true,
    combatants: map,
    system: {},
  };
}

function roll(successes) {
  return { successes, pool: 5, difficulty: 6, rawResults: [], botch: false };
}

let rollQueue = [];
function queueRolls(...rolls) {
  rollQueue = [...rolls];
}

beforeEach(() => {
  vi.clearAllMocks();
  CombatTrace.clear();
  rollQueue = [];

  global.WodDicePool = {
    roll: vi.fn(async () => rollQueue.shift() ?? roll(0)),
  };

  const registry = new WodCombatActionRegistry();
  registerActions(registry);
  const maneuvers = new ManeuverRegistry();
  registerManeuvers(maneuvers);

  game.wod = {
    actions: registry,
    maneuvers,
    combat: WodCombatManager,
    trace: CombatTrace,
    coreEffectsManager: {
      enableCoreEffect: vi.fn(async () => {}),
      disableCoreEffect: vi.fn(async () => {}),
    },
    statusEffectManager: { getEffectTemplate: vi.fn(() => null) },
  };
  game.combat = null;
});

describe('Epic 9 — resolveRound delegates to resolveAction', () => {

  it('resolveRound produces trace entries from resolveAction path', async () => {
    const actorA = makeActor({ id: "a", name: "Attacker" });
    const actorB = makeActor({ id: "b", name: "Target" });
    const cA = makeCombatant(actorA, 10);
    const cB = makeCombatant(actorB, 5);
    const combat = makeCombat([cA, cB]);
    game.combat = combat;

    // Queue an action declaration on actor A's flags
    const decl = {
      id: "decl-1", combatantId: cA.id, actorId: actorA.id,
      actionId: "attack-cqc", targetCombatantId: cB.id, targetActorId: actorB.id,
      pool: 6, difficulty: 6, weaponRating: 0, damageType: "B", attackType: "melee",
      attackerName: "Attacker", position: "normal", numOpponents: 1, fireMode: "single",
      actionIndex: 0, declaredActionCount: 1, initiative: 10, declaredInRound: 1,
      maneuverId: "punch",
    };
    actorA.getFlag = vi.fn((ns, key) => key === "combatDeclarations" ? [decl] : null);

    queueRolls(roll(2), roll(1), roll(0)); // attack, defense(skip), damage, soak
    const result = await WodCombatManager.resolveRound(combat);

    expect(result.resolutions).toHaveLength(1);
    expect(result.resolutions[0].skipped).toBe(false);

    // Trace should have entries from resolveAction (not just resolveRound)
    const traces = CombatTrace.entries;
    expect(traces.some(t => t.evt === "action-declared")).toBe(true);
    expect(traces.some(t => t.evt === "resolved" || t.evt === "round-action-start")).toBe(true);
  });

  it('maneuverId flows through declaration → resolveAction', async () => {
    const actorA = makeActor({ id: "a", name: "Grappler" });
    const actorB = makeActor({ id: "b", name: "Target" });
    const cA = makeCombatant(actorA, 10);
    const cB = makeCombatant(actorB, 5);
    const combat = makeCombat([cA, cB]);
    game.combat = combat;

    const decl = {
      id: "decl-1", combatantId: cA.id, actorId: actorA.id,
      actionId: "attack-cqc", targetCombatantId: cB.id, targetActorId: actorB.id,
      pool: 6, difficulty: 6, weaponRating: 0, damageType: "B", attackType: "melee",
      attackerName: "Grappler", position: "normal", numOpponents: 1, fireMode: "single",
      actionIndex: 0, declaredActionCount: 1, initiative: 10, declaredInRound: 1,
      maneuverId: "grapple",
      appliesEffect: "grappled",
      appliesEffectToSelf: "grappling",
    };
    actorA.getFlag = vi.fn((ns, key) => key === "combatDeclarations" ? [decl] : null);

    queueRolls(roll(2), roll(1)); // attack succeeds with 2, damage
    const result = await WodCombatManager.resolveRound(combat);

    // Grapple should apply effects via resolveAction's step 5b
    expect(result.resolutions[0].netSuccesses).toBeGreaterThan(0);
    expect(game.wod.coreEffectsManager.enableCoreEffect).toHaveBeenCalledWith(
      actorB, "grappled", "combat"
    );
    expect(game.wod.coreEffectsManager.enableCoreEffect).toHaveBeenCalledWith(
      actorA, "grappling", "combat"
    );
  });

  it('CombatMemory records lastAction during round resolution', async () => {
    const actorA = makeActor({ id: "a", name: "Fighter" });
    const actorB = makeActor({ id: "b", name: "Target" });
    const cA = makeCombatant(actorA, 10);
    const cB = makeCombatant(actorB, 5);
    const combat = makeCombat([cA, cB]);
    game.combat = combat;

    const decl = {
      id: "decl-1", combatantId: cA.id, actorId: actorA.id,
      actionId: "attack-cqc", targetCombatantId: cB.id, targetActorId: actorB.id,
      pool: 6, difficulty: 6, weaponRating: 0, damageType: "B", attackType: "melee",
      attackerName: "Fighter", position: "normal", numOpponents: 1, fireMode: "single",
      actionIndex: 0, declaredActionCount: 1, initiative: 10, declaredInRound: 1,
      maneuverId: "punch",
    };
    actorA.getFlag = vi.fn((ns, key) => key === "combatDeclarations" ? [decl] : null);

    queueRolls(roll(1), roll(0));
    await WodCombatManager.resolveRound(combat);

    // CombatMemory.set should have been called (via resolveAction step 5d)
    // Verify it was called with combatMemory key specifically
    const setFlagCalls = actorA.setFlag.mock.calls;
    const memoryCall = setFlagCalls.find(c => c[0] === "wodsystem" && c[1] === "combatMemory");
    expect(memoryCall).toBeDefined();
  });

  it('skips incapacitated combatants without delegating to resolveAction', async () => {
    const actorA = makeActor({ id: "a", name: "Dead" });
    actorA.system.health.derived.isIncapacitated = true;
    actorA.system.miscellaneous.health.derived.isIncapacitated = true;
    const cA = makeCombatant(actorA, 10);
    const combat = makeCombat([cA]);
    game.combat = combat;

    const decl = {
      id: "decl-1", combatantId: cA.id, actorId: actorA.id,
      actionId: "attack-cqc", pool: 6, difficulty: 6, attackerName: "Dead",
      initiative: 10, declaredInRound: 1,
    };
    actorA.getFlag = vi.fn((ns, key) => key === "combatDeclarations" ? [decl] : null);

    const result = await WodCombatManager.resolveRound(combat);

    expect(result.resolutions[0].skipped).toBe(true);
    expect(result.resolutions[0].skipReason).toContain("Incapacitated");
    // WodDicePool should NOT have been called
    expect(global.WodDicePool.roll).not.toHaveBeenCalled();
  });
});
