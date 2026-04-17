/**
 * STORY-INT-002 — WodCombatManager Routing Integration Tests
 *
 * Real imports: WodCombatManager, CombatResolver, SpellResolver, SpiritCombatResolver
 * Mock only: WodDicePool.roll() (queue), actor.update() (spy), game.wod.actions registry
 */
import { WodCombatManager } from '../../module/combat/wod-combat-manager.js';
import { CombatResolver } from '../../module/combat/domain/combat-resolver.js';
import { SpellResolver } from '../../module/combat/domain/spell-resolver.js';
import { SpiritCombatResolver } from '../../module/combat/domain/spirit-combat-resolver.js';

vi.mock('../../module/settings/wod-settings.js', () => ({
  WodSettings: {
    get swiftMode() { return false; },
    get cinematicDamage() { return false; },
  },
}));

let _rollQueue = [];
global.WodDicePool = {
  roll: vi.fn(async (ctx) => {
    if (_rollQueue.length > 0) return _rollQueue.shift();
    return { successes: 2, ones: 0, botch: false, dice: [] };
  }),
};
function queueRolls(...results) { _rollQueue.push(...results); }
function roll(successes, { botch = false } = {}) {
  return { successes, ones: botch ? 1 : 0, botch, dice: [] };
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
    name: overrides.name ?? "Test Actor",
    system: {
      arete: overrides.arete ?? 0,
      primalUtility: overrides.primalUtility ?? 0,
      paradox: 0,
      essence: overrides.essence ?? 0,
      attributes: { dexterity: 3, stamina: 3, wits: 2, willpower: 5 },
      abilities: { brawl: 2, melee: 1 },
      spheres: overrides.spheres ?? {},
      miscellaneous: { health: { maximum: 7, levels: makeHealthLevels(), derived: { currentPenalty: 0, totalDamage: 0, bashingDamage: 0, lethalDamage: 0, aggravatedDamage: 0, isIncapacitated: false } } },
    },
    items: [],
    effects: [],
    flags: overrides.flags ?? { wodsystem: {} },
    update: vi.fn(async () => {}),
  };
}

function makeRegistry(actions = []) {
  const map = new Map(actions.map(a => [a.id, a]));
  return {
    has: (id) => map.has(id),
    get: (id) => map.get(id),
    getAll: () => [...map.values()],
    size: map.size,
  };
}

const defaultActions = [
  { id: "attack-cqc",    requires: [],                 isAbortReaction: false, pool: 5, difficulty: 6 },
  { id: "attack-ranged", requires: ["canUseRanged"],   isAbortReaction: false, pool: 4, difficulty: 6 },
  { id: "cast-effect",   requires: ["canCastEffects"],  isAbortReaction: false },
  { id: "dodge",         requires: [],                  isAbortReaction: true },
  { id: "spirit-attack", requires: [],                  isAbortReaction: false },
  { id: "pass",          requires: [],                  isAbortReaction: false },
];

const mockManager = {
  enableCoreEffect: vi.fn(async () => {}),
  disableCoreEffect: vi.fn(async () => {}),
  isCoreEffectEnabled: vi.fn(() => false),
};

beforeEach(() => {
  vi.clearAllMocks();
  _rollQueue = [];
  game.wod = {
    actions: makeRegistry(defaultActions),
    effects: {
      getModifiers: vi.fn(() => []),
      getOpponentModifiers: vi.fn(() => []),
    },
    coreEffectsManager: mockManager,
  };
  game.combat = null;
  mockManager.isCoreEffectEnabled.mockReturnValue(false);
});

// ============================================================
// Routing — correct resolver per actionId
// ============================================================

describe('WodCombatManager routing', () => {
  it('RT1: attack-cqc routes to CombatResolver.resolve()', async () => {
    const spy = vi.spyOn(CombatResolver, 'resolve');
    const attacker = makeActor({ id: "att" });
    const target = makeActor({ id: "tgt" });

    // attack miss so chain terminates quickly
    queueRolls(roll(0));

    await WodCombatManager.resolveAction(
      { actor: attacker, flags: { wodsystem: {} } },
      { actionId: "attack-cqc", target, pool: 5, difficulty: 6, weaponRating: 0, damageType: "B" }
    );

    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('RT2: cast-effect routes to SpellResolver (not CombatResolver)', async () => {
    const spySpell = vi.spyOn(SpellResolver, 'resolveEffect');
    const spyCombat = vi.spyOn(CombatResolver, 'resolve');

    const caster = makeActor({ id: "caster", type: "Mage", arete: 3 });

    queueRolls(roll(2));

    await WodCombatManager.resolveAction(
      { actor: caster, flags: { wodsystem: {} } },
      {
        actionId: "cast-effect",
        spellMode: "resolveEffect",
        spheres: ["forces"], sphereLevels: { forces: 2 },
        vulgarity: "coincidental", difficulty: 6,
      }
    );

    expect(spySpell).toHaveBeenCalled();
    expect(spyCombat).not.toHaveBeenCalled();
    spySpell.mockRestore();
    spyCombat.mockRestore();
  });

  it('RT3: spirit-attack routes to SpiritCombatResolver', async () => {
    const spy = vi.spyOn(SpiritCombatResolver, 'resolve');
    const attacker = makeActor({ id: "spirit1", type: "Spirit" });
    const target = makeActor({ id: "spirit2", type: "Spirit" });

    queueRolls(roll(2), roll(1));

    await WodCombatManager.resolveAction(
      { actor: attacker, flags: { wodsystem: {} } },
      { actionId: "spirit-attack", target }
    );

    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('RT4: dodge (isAbortReaction) returns defense result without target', async () => {
    const actor = makeActor({ id: "a1" });

    const result = await WodCombatManager.resolveAction(
      { actor, flags: { wodsystem: {} } },
      { actionId: "dodge" }
    );

    expect(result).toBeDefined();
    expect(result.error).toBeUndefined();
    // Defense routing sets defenseType
    expect(result.defenseType).toBe("dodge");
  });

  it('RT5: pass action resolves immediately', async () => {
    const actor = makeActor({ id: "a1" });

    const result = await WodCombatManager.resolveAction(
      { actor, flags: { wodsystem: {} } },
      { actionId: "pass" }
    );

    expect(result.resolved).toBe(true);
    expect(result.actionId).toBe("pass");
    expect(WodDicePool.roll).not.toHaveBeenCalled();
  });

  it('RT6: attack without target returns error', async () => {
    const actor = makeActor({ id: "a1" });

    const result = await WodCombatManager.resolveAction(
      { actor, flags: { wodsystem: {} } },
      { actionId: "attack-cqc" } // no target
    );

    expect(result.error).toContain("target");
  });

  it('RT7: spirit-attack without target returns error', async () => {
    // Spirit actor so spirit-attack passes ActionValidator, then hits "no target" check
    const actor = makeActor({ id: "a1", type: "Spirit", essence: 20 });

    const result = await WodCombatManager.resolveAction(
      { actor, flags: { wodsystem: {} } },
      { actionId: "spirit-attack" } // no target
    );

    expect(result.error).toBeDefined();
  });
});

// ============================================================
// Turn lock — abort reactions bypass, normal actions blocked
// ============================================================

describe('WodCombatManager — turn lock', () => {
  it('RT8: turn-locked combatant cannot use non-abort action', async () => {
    const actor = makeActor({ id: "a1" });
    const target = makeActor({ id: "tgt" });

    const result = await WodCombatManager.resolveAction(
      { actor, flags: { wodsystem: { turnLocked: true } } },
      { actionId: "attack-cqc", target }
    );

    expect(result.error).toContain("locked");
  });

  it('RT9: turn-locked combatant CAN use abort reaction (dodge)', async () => {
    const actor = makeActor({ id: "a1" });

    const result = await WodCombatManager.resolveAction(
      { actor, flags: { wodsystem: { turnLocked: true } } },
      { actionId: "dodge" }
    );

    // Abort reactions bypass turn lock
    expect(result.error).toBeUndefined();
  });
});

// ============================================================
// Valid action set — flows through capability gates
// ============================================================

describe('WodCombatManager — ActionValidator integration', () => {
  it('RT10: Mortal combatant blocked from cast-effect (not in valid actions)', async () => {
    const mortal = makeActor({ id: "m1", type: "Mortal" }); // arete=0 → canCastEffects=false

    const result = await WodCombatManager.resolveAction(
      { actor: mortal, flags: { wodsystem: {} } },
      { actionId: "cast-effect" } // cast-effect requires canCastEffects
    );

    // Should return validation error (not a valid action for this actor)
    expect(result.error).toBeDefined();
    expect(result.error).toContain("cast-effect");
  });
});
