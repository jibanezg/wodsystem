/**
 * STORY-060 — Action Queue Data Model & Storage
 * Tests queue CRUD operations on WodCombatManager.
 * Uses real ActionValidator and action registry (no makeAction helpers).
 */
import { WodCombatManager } from '../../../module/combat/wod-combat-manager.js';
import { WodCombatActionRegistry } from '../../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../../module/combat/actions/register-actions.js';

// Mock resolvers/narrator (not needed for queue operations)
vi.mock('../../../module/combat/domain/combat-resolver.js', () => ({
  CombatResolver: { resolve: vi.fn(async () => ({})) },
}));
vi.mock('../../../module/combat/domain/spell-resolver.js', () => ({
  SpellResolver: { resolveEffect: vi.fn(async () => ({})) },
}));
vi.mock('../../../module/combat/domain/spirit-combat-resolver.js', () => ({
  SpiritCombatResolver: { resolve: vi.fn(async () => ({})) },
}));
vi.mock('../../../module/combat/narrator/combat-narrator.js', () => ({
  CombatNarrator: { reportResolution: vi.fn(async () => ({})) },
}));
vi.mock('../../../module/combat/domain/combat-condition-applicator.js', () => ({
  CombatConditionApplicator: { applyFromResult: vi.fn(async () => ({})), clearTurnConditions: vi.fn(async () => []) },
}));

// --- Factories ---
function makeActor(overrides = {}) {
  const _flags = { wodsystem: {} };
  return {
    id: overrides.id ?? "actor-1",
    name: overrides.name ?? "TestActor",
    type: "Mortal",
    system: {
      attributes: {
        strength: 2, dexterity: overrides.dexterity ?? 3,
        stamina: 3, wits: 2,
      },
      abilities: {
        brawl: overrides.brawl ?? 2, melee: overrides.melee ?? 1,
        firearms: 0, athletics: overrides.athletics ?? 1,
      },
      spheres: {}, arete: 0, essence: undefined, combat: {},
      miscellaneous: {
        health: {
          maximum: 7,
          levels: Array.from({ length: 7 }, (_, i) => ({ index: i, damageType: null, marked: false, penalty: 0 })),
          derived: { currentPenalty: 0, totalDamage: 0, bashingDamage: 0, lethalDamage: 0, aggravatedDamage: 0, isIncapacitated: false },
        },
        willpower: { permanent: 5, temporary: 5 },
      },
      modifiers: { pool: 0, difficulty: 0, stamina: 0 },
    },
    items: overrides.items ?? [],
    effects: overrides.effects ?? [],
    flags: _flags,
    getFlag: vi.fn((scope, key) => _flags[scope]?.[key] ?? null),
    setFlag: vi.fn(async (scope, key, value) => {
      if (!_flags[scope]) _flags[scope] = {};
      _flags[scope][key] = value;
    }),
    unsetFlag: vi.fn(async (scope, key) => {
      if (_flags[scope]) delete _flags[scope][key];
    }),
    update: vi.fn(async () => {}),
    testUserPermission: vi.fn(() => true),
  };
}

function makeCombatant(actor, overrides = {}) {
  return {
    id: overrides.id ?? `cbt-${actor.id}`,
    actor,
    name: actor.name,
    initiative: overrides.initiative ?? 10,
    flags: { wodsystem: {} },
    getFlag: vi.fn(() => null),
    setFlag: vi.fn(async () => {}),
    unsetFlag: vi.fn(async () => {}),
  };
}

function makeCombat(arg = {}) {
  // Accept either an array of combatants or an object with custom combatants
  let combatantsList = [];
  let customCombatants = null;

  if (Array.isArray(arg)) {
    combatantsList = arg;
  } else if (arg.combatants) {
    customCombatants = arg.combatants;
  }

  if (!customCombatants) {
    const combatantsMap = new Map();
    combatantsList.forEach(c => combatantsMap.set(c.id, c));
    combatantsMap.find = (fn) => combatantsList.find(fn);
    customCombatants = combatantsMap;
  }

  return {
    id: "combat-1",
    round: arg.round ?? 1,
    combatants: customCombatants,
    system: { swiftMode: false, gmIntercept: false },
  };
}

// --- Setup ---
let registry;

beforeEach(() => {
  vi.clearAllMocks();

  registry = new WodCombatActionRegistry();
  registerActions(registry);

  game.wod = {
    effects: { getModifiers: vi.fn(() => []), getOpponentModifiers: vi.fn(() => []) },
    coreEffectsManager: { enableCoreEffect: vi.fn(), disableCoreEffect: vi.fn(), isCoreEffectEnabled: vi.fn(() => false) },
    actions: registry,
    combat: WodCombatManager,
  };
});

// ============================================================
// Queue Action CRUD
// ============================================================

describe('STORY-060 — Action Queue', () => {

  describe('queueAction()', () => {
    it('stores an ActionDeclaration on combat flags', async () => {
      const actor = makeActor({ id: "att", dexterity: 3, brawl: 2 });
      const target = makeActor({ id: "tgt" });
      const combatant = makeCombatant(actor, { initiative: 9 });
      const targetCombatant = makeCombatant(target, { id: "cbt-tgt" });

      const combat = makeCombat({
        combatants: { find: (fn) => fn(targetCombatant) ? targetCombatant : null },
      });
      game.combat = combat;

      const decl = await WodCombatManager.queueAction(combatant, {
        actionId: "attack-cqc",
        target,
      });

      expect(decl.error).toBeUndefined();
      expect(decl.id).toBeDefined();
      expect(decl.combatantId).toBe(combatant.id);
      expect(decl.actorId).toBe("att");
      expect(decl.actionId).toBe("attack-cqc");
      expect(decl.targetActorId).toBe("tgt");
      expect(decl.pool).toBe(5); // Dex 3 + Brawl 2
      expect(decl.difficulty).toBe(6);
      expect(decl.initiative).toBe(9);

      // Verify stored on actor flags
      expect(actor.setFlag).toHaveBeenCalledWith("wodsystem", "combatDeclarations", expect.any(Array));
      const storedDecls = actor.getFlag("wodsystem", "combatDeclarations");
      expect(storedDecls).toHaveLength(1);
      expect(storedDecls[0].id).toBe(decl.id);
    });

    it('computes correct pool for melee attack with weapon', async () => {
      const sword = {
        type: "weapon", name: "Sword",
        system: { equipped: true, weapon_category: "melee-blade", damage_rating: 4, damage_type: "L" },
      };
      const actor = makeActor({ id: "att", dexterity: 4, melee: 3, items: [sword] });
      const combatant = makeCombatant(actor);
      const combat = makeCombat({ combatants: { find: () => null } });
      game.combat = combat;

      const decl = await WodCombatManager.queueAction(combatant, {
        actionId: "attack-melee",
        target: makeActor({ id: "tgt" }),
      });

      expect(decl.pool).toBe(7); // Dex 4 + Melee 3
      expect(decl.weaponRating).toBe(6); // Strength 2 + sword 4 (damage only, not the attack pool)
      expect(decl.damageType).toBe("L");
    });

    it('stores multiple declarations in order', async () => {
      const actor1 = makeActor({ id: "att1" });
      const actor2 = makeActor({ id: "att2" });
      const c1 = makeCombatant(actor1, { initiative: 9 });
      const c2 = makeCombatant(actor2, { initiative: 5 });
      const combat = makeCombat([c1, c2]);
      game.combat = combat;

      await WodCombatManager.queueAction(c1, {
        actionId: "attack-cqc", target: makeActor({ id: "tgt" }),
      });
      await WodCombatManager.queueAction(c2, {
        actionId: "attack-cqc", target: makeActor({ id: "tgt" }),
      });

      const queue = WodCombatManager.getActionQueue(combat);
      expect(queue).toHaveLength(2);
    });

    it('rejects invalid actions', async () => {
      const actor = makeActor({ id: "att", effects: [{ flags: { wodsystem: { blocksActions: true } } }] });
      const combatant = makeCombatant(actor);
      const combat = makeCombat({ combatants: { find: () => null } });
      game.combat = combat;

      const result = await WodCombatManager.queueAction(combatant, {
        actionId: "attack-cqc", target: makeActor({ id: "tgt" }),
      });

      expect(result.error).toBeDefined();
      expect(result.error).toContain("not valid");
    });

    it('records split action index and allocated pool', async () => {
      const actor = makeActor({ id: "att" });
      const combatant = makeCombatant(actor);
      const combat = makeCombat({ combatants: { find: () => null } });
      game.combat = combat;

      const decl = await WodCombatManager.queueAction(combatant, {
        actionId: "attack-cqc",
        target: makeActor({ id: "tgt" }),
        actionIndex: 1,
        declaredActionCount: 2,
        allocatedPool: 3,
      });

      expect(decl.actionIndex).toBe(1);
      expect(decl.declaredActionCount).toBe(2);
      expect(decl.allocatedPool).toBe(3);
    });
  });

  describe('queueDefense()', () => {
    it('stores a DefenseDeclaration on combat flags', async () => {
      const actor = makeActor({ id: "def", dexterity: 3, athletics: 2 });
      const combatant = makeCombatant(actor);
      const combat = makeCombat();
      game.combat = combat;

      const decl = await WodCombatManager.queueDefense(combatant, "dodge");

      expect(decl.error).toBeUndefined();
      expect(decl.id).toBeDefined();
      expect(decl.combatantId).toBe(combatant.id);
      expect(decl.actorId).toBe("def");
      expect(decl.defenseActionId).toBe("dodge");
      expect(decl.pool).toBe(5); // Dex 3 + Athletics 2
      expect(decl.difficulty).toBe(6);
      expect(decl.isDesperateDefense).toBe(false);
    });

    it('computes parry pool correctly', async () => {
      const sword = { type: "weapon", name: "Sword", system: { equipped: true, weapon_category: "melee-blade", damage_rating: 3, damage_type: "L" } };
      const actor = makeActor({ id: "def", dexterity: 4, melee: 3, items: [sword] });
      const combatant = makeCombatant(actor);
      game.combat = makeCombat();

      const decl = await WodCombatManager.queueDefense(combatant, "parry");
      expect(decl.pool).toBe(7); // Dex 4 + Melee 3
    });

    it('marks desperate defense correctly', async () => {
      const actor = makeActor({ id: "def", dexterity: 3, athletics: 2, brawl: 3 });
      const combatant = makeCombatant(actor);
      game.combat = makeCombat();

      const decl = await WodCombatManager.queueDefense(combatant, "desperate-defense");
      expect(decl.isDesperateDefense).toBe(true);
      expect(decl.pool).toBe(6); // Dex 3 + max(Athletics 2, Brawl 3) = 6
    });

    it('a second defense is added, not replaced (M20: one defense per attack)', async () => {
      const actor = makeActor({ id: "def", dexterity: 3, athletics: 2, brawl: 2 });
      const combatant = makeCombatant(actor);
      const combat = makeCombat([combatant]);
      game.combat = combat;

      await WodCombatManager.queueDefense(combatant, "dodge");
      await WodCombatManager.queueDefense(combatant, "block");

      const intents = WodCombatManager.getDefenseIntents(combat);
      expect(intents.map(i => i.defenseActionId)).toEqual(["dodge", "block"]);
      // Two defenses = two actions: the pool is split between them
      expect(intents.every(i => typeof i.allocatedPool === "number")).toBe(true);
    });

    it('Desperate Defense replaces other defenses, and nothing can be added after it', async () => {
      const actor = makeActor({ id: "def", dexterity: 3, athletics: 2, brawl: 2 });
      const combatant = makeCombatant(actor);
      const combat = makeCombat([combatant]);
      game.combat = combat;

      await WodCombatManager.queueDefense(combatant, "dodge");
      await WodCombatManager.queueDefense(combatant, "desperate-defense");
      expect(WodCombatManager.getDefenseIntents(combat).map(i => i.defenseActionId)).toEqual(["desperate-defense"]);
      const again = await WodCombatManager.queueDefense(combatant, "dodge");
      expect(again.error).toMatch(/whole turn/);
    });

    it('rejects invalid defense actions', async () => {
      const actor = makeActor({ id: "def", effects: [{ flags: { wodsystem: { blocksDefense: true } } }] });
      const combatant = makeCombatant(actor);
      game.combat = makeCombat();

      const result = await WodCombatManager.queueDefense(combatant, "dodge");
      expect(result.error).toBeDefined();
    });

    it('stores the base pool - the wound penalty is applied once, when the defense is rolled', async () => {
      const levels = Array.from({ length: 7 }, (_, i) => ({
        index: i, damageType: i < 4 ? "L" : null, marked: i < 4, penalty: [0, -1, -1, -2, -2, -5, 0][i],
      }));
      const actor = makeActor({ id: "def", dexterity: 3, athletics: 2 });
      actor.system.miscellaneous.health.levels = levels;
      actor.system.miscellaneous.health.derived.currentPenalty = -2;

      const combatant = makeCombatant(actor);
      game.combat = makeCombat();

      const decl = await WodCombatManager.queueDefense(combatant, "dodge");
      expect(decl.pool).toBe(5); // 3 + 2; WoundPenaltyProvider takes the 2 off at roll time
    });
  });

  describe('getActionQueue()', () => {
    it('returns empty array when no queue exists', () => {
      const actor = makeActor({ id: "a" });
      const c = makeCombatant(actor);
      const combat = makeCombat([c]);
      expect(WodCombatManager.getActionQueue(combat)).toEqual([]);
    });

    it('returns collected declarations from all combatant actors', async () => {
      const actor1 = makeActor({ id: "a1" });
      const actor2 = makeActor({ id: "a2" });
      const c1 = makeCombatant(actor1);
      const c2 = makeCombatant(actor2);
      const combat = makeCombat([c1, c2]);
      game.combat = combat;

      await WodCombatManager.queueAction(c1, { actionId: "attack-cqc", target: makeActor({ id: "tgt" }) });
      await WodCombatManager.queueAction(c2, { actionId: "attack-cqc", target: makeActor({ id: "tgt" }) });

      const queue = WodCombatManager.getActionQueue(combat);
      expect(queue).toHaveLength(2);
    });
  });

  describe('removeQueuedAction()', () => {
    it('removes a declaration by ID', async () => {
      const actor = makeActor({ id: "att" });
      const combatant = makeCombatant(actor);
      const combat = makeCombat([combatant]);
      game.combat = combat;

      const decl = await WodCombatManager.queueAction(combatant, {
        actionId: "attack-cqc", target: makeActor({ id: "tgt" }),
      });

      await WodCombatManager.removeQueuedAction(combat, decl.id);

      const queue = WodCombatManager.getActionQueue(combat);
      expect(queue).toHaveLength(0);
    });

    it('leaves other declarations intact', async () => {
      const actor1 = makeActor({ id: "att1" });
      const actor2 = makeActor({ id: "att2" });
      const c1 = makeCombatant(actor1);
      const c2 = makeCombatant(actor2);
      const combat = makeCombat([c1, c2]);
      game.combat = combat;

      const decl1 = await WodCombatManager.queueAction(c1, {
        actionId: "attack-cqc", target: makeActor({ id: "tgt" }),
      });
      await WodCombatManager.queueAction(c2, {
        actionId: "attack-cqc", target: makeActor({ id: "tgt" }),
      });

      await WodCombatManager.removeQueuedAction(combat, decl1.id);

      const queue = WodCombatManager.getActionQueue(combat);
      expect(queue).toHaveLength(1);
      expect(queue[0].actorId).toBe("att2");
    });
  });

  describe('removeDefenseIntent()', () => {
    it('removes defense intent by combatant ID', async () => {
      const actor = makeActor({ id: "def" });
      const combatant = makeCombatant(actor);
      const combat = makeCombat([combatant]);
      game.combat = combat;

      await WodCombatManager.queueDefense(combatant, "dodge");
      await WodCombatManager.removeDefenseIntent(combat, combatant.id);

      const intents = WodCombatManager.getDefenseIntents(combat);
      expect(intents).toHaveLength(0);
    });
  });

  describe('clearRoundQueue()', () => {
    it('empties both action queue and defense intents', async () => {
      const actor = makeActor({ id: "att" });
      const combatant = makeCombatant(actor);
      const combat = makeCombat([combatant]);
      game.combat = combat;

      await WodCombatManager.queueAction(combatant, {
        actionId: "attack-cqc", target: makeActor({ id: "tgt" }),
      });
      await WodCombatManager.queueDefense(combatant, "dodge");

      await WodCombatManager.clearRoundQueue(combat);

      expect(WodCombatManager.getActionQueue(combat)).toHaveLength(0);
      expect(WodCombatManager.getDefenseIntents(combat)).toHaveLength(0);
    });
  });

  describe('emits hooks', () => {
    it('emits ATTACK_DECLARED on queueAction', async () => {
      const actor = makeActor({ id: "att" });
      const combatant = makeCombatant(actor);
      game.combat = makeCombat([combatant]);

      await WodCombatManager.queueAction(combatant, {
        actionId: "attack-cqc", target: makeActor({ id: "tgt" }),
      });

      expect(Hooks.callAll).toHaveBeenCalledWith(
        "wod.combat.attackDeclared",
        expect.objectContaining({ combatant, declaration: expect.any(Object) })
      );
    });

    it('emits DEFENSE_DECLARED on queueDefense', async () => {
      const actor = makeActor({ id: "def" });
      const combatant = makeCombatant(actor);
      game.combat = makeCombat();

      await WodCombatManager.queueDefense(combatant, "dodge");

      expect(Hooks.callAll).toHaveBeenCalledWith(
        "wod.combat.defenseDeclared",
        expect.objectContaining({ combatant, declaration: expect.any(Object) })
      );
    });
  });
});
