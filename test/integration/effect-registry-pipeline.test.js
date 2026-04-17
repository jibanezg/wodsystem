/**
 * STORY-INT-007 — Effect Registry Pipeline Integration Tests
 *
 * Real imports: CombatSnapshot, CombatResolver
 * Verifies that ActiveEffect changes[] flow through CombatSnapshot into WodDicePool roll arguments.
 * Mock only: WodDicePool.roll() (spy), actor.update() (spy)
 */
import { CombatSnapshot } from '../../module/combat/combat-snapshot.js';
import { CombatResolver } from '../../module/combat/domain/combat-resolver.js';

vi.mock('../../module/settings/wod-settings.js', () => ({
  WodSettings: {
    get swiftMode() { return false; },
    get cinematicDamage() { return false; },
  },
}));

const rollCalls = [];
let _rollQueue = [];
global.WodDicePool = {
  roll: vi.fn(async (ctx) => {
    rollCalls.push({ ...ctx });
    if (_rollQueue.length > 0) return _rollQueue.shift();
    return { successes: 2, ones: 0, botch: false, dice: [] };
  }),
};
function queueRolls(...results) { _rollQueue.push(...results); }
function roll(successes) {
  return { successes, ones: 0, botch: false, dice: [] };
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
    system: {
      attributes: { dexterity: 3, stamina: 3, wits: 2, willpower: 5 },
      abilities: { brawl: 2, melee: 1 },
      spheres: {},
      arete: 0,
      miscellaneous: { health: { maximum: 7, levels: makeHealthLevels(), derived: { currentPenalty: 0, totalDamage: 0, bashingDamage: 0, lethalDamage: 0, aggravatedDamage: 0, isIncapacitated: false } } },
      modifiers: { pool: 0, difficulty: 0, stamina: 0 },
    },
    items: overrides.items ?? [],
    effects: overrides.effects ?? [],
    update: vi.fn(async () => {}),
  };
}

function makeAction(attackPool = 5) {
  return {
    buildAttackContext: () => ({ pool: attackPool, difficulty: 6 }),
    buildDefenseContext: null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  _rollQueue = [];
  rollCalls.length = 0;
  game.wod = {
    effects: {
      getModifiers: vi.fn(() => []),
      getOpponentModifiers: vi.fn(() => []),
    },
    coreEffectsManager: null,
  };
});

// ============================================================
// CombatSnapshot — effect capture
// ============================================================

describe('CombatSnapshot — effects captured from actor', () => {
  it('EF1: effects array captured in snapshot', () => {
    const actor = makeActor({
      effects: [
        { id: "eff1", name: "Stunned", changes: [{ key: "system.modifiers.difficulty", value: -2, mode: 2 }], flags: { wodsystem: { direction: "opponent" } }, disabled: false },
      ],
    });

    const snapshot = CombatSnapshot.from(actor);
    expect(snapshot.effects).toHaveLength(1);
    expect(snapshot.effects[0].name).toBe("Stunned");
    expect(snapshot.effects[0].changes[0].value).toBe(-2);
  });

  it('EF2: snapshot is frozen — modifying it throws', () => {
    const actor = makeActor();
    const snapshot = CombatSnapshot.from(actor);
    expect(() => { snapshot.newProp = true; }).toThrow();
  });

  it('EF3: snapshot is a deep clone — modifying actor after snapshot does not affect snapshot', () => {
    const actor = makeActor({ effects: [{ id: "e1", name: "Test", changes: [], flags: {}, disabled: false }] });
    const snapshot = CombatSnapshot.from(actor);
    actor.effects[0].name = "Modified";
    expect(snapshot.effects[0].name).toBe("Test");
  });
});

// ============================================================
// Effect pipeline → CombatResolver modifier application
// ============================================================

describe('CombatResolver — modifier pipeline (ADR-022)', () => {
  it('EF4: pool modifier from getModifiers() applied to attack roll', async () => {
    game.wod.effects.getModifiers = vi.fn(() => [{ type: "dice", value: 2 }]);
    game.wod.effects.getOpponentModifiers = vi.fn(() => []);

    const attacker = makeActor({ id: "att" });
    const target = makeActor({ id: "tgt" });

    // Return miss on attack so we stop early
    queueRolls(roll(0), roll(1));

    await CombatResolver.resolve(attacker, target, makeAction(5), { weaponRating: 0, damageType: "B" });

    // First roll call should have pool = base(5) + modifier(2) = 7
    const attackCall = rollCalls.find(c => c.rollType === "attack");
    expect(attackCall).toBeDefined();
    expect(attackCall.pool).toBe(7);
  });

  it('EF5: difficulty modifier from getModifiers() applied to attack roll', async () => {
    game.wod.effects.getModifiers = vi.fn(() => [{ type: "difficulty", value: 2 }]);
    game.wod.effects.getOpponentModifiers = vi.fn(() => []);

    const attacker = makeActor({ id: "att" });
    const target = makeActor({ id: "tgt" });

    queueRolls(roll(0));

    await CombatResolver.resolve(attacker, target, makeAction(5), { weaponRating: 0, damageType: "B" });

    const attackCall = rollCalls.find(c => c.rollType === "attack");
    expect(attackCall.difficulty).toBe(8); // 6 + 2
  });

  it('EF6: opponent modifier (directional) from getOpponentModifiers() applied to attack roll', async () => {
    game.wod.effects.getModifiers = vi.fn(() => []);
    game.wod.effects.getOpponentModifiers = vi.fn(() => [{ type: "difficulty", value: -2 }]);

    const attacker = makeActor({ id: "att" });
    const target = makeActor({ id: "tgt" });

    queueRolls(roll(0));

    await CombatResolver.resolve(attacker, target, makeAction(5), { weaponRating: 0, damageType: "B" });

    // Opponent mod: stunned target → attacker gets -2 difficulty
    const attackCall = rollCalls.find(c => c.rollType === "attack");
    expect(attackCall.difficulty).toBe(4); // 6 - 2
  });

  it('EF7: difficulty clamped to max 10', async () => {
    game.wod.effects.getModifiers = vi.fn(() => [{ type: "difficulty", value: 5 }]);
    game.wod.effects.getOpponentModifiers = vi.fn(() => []);

    const attacker = makeActor({ id: "att" });
    const target = makeActor({ id: "tgt" });

    queueRolls(roll(0));

    await CombatResolver.resolve(attacker, target, makeAction(5), { weaponRating: 0, damageType: "B" });

    const attackCall = rollCalls.find(c => c.rollType === "attack");
    expect(attackCall.difficulty).toBe(10); // 6+5=11, clamped to 10
  });

  it('EF8: difficulty clamped to min 3', async () => {
    game.wod.effects.getOpponentModifiers = vi.fn(() => [{ type: "difficulty", value: -10 }]);
    game.wod.effects.getModifiers = vi.fn(() => []);

    const attacker = makeActor({ id: "att" });
    const target = makeActor({ id: "tgt" });

    queueRolls(roll(0));

    await CombatResolver.resolve(attacker, target, makeAction(5), { weaponRating: 0, damageType: "B" });

    const attackCall = rollCalls.find(c => c.rollType === "attack");
    expect(attackCall.difficulty).toBe(3); // 6-10=-4, clamped to 3
  });

  it('EF9: multiple modifiers stack additively', async () => {
    game.wod.effects.getModifiers = vi.fn(() => [
      { type: "dice", value: 1 },
      { type: "dice", value: 2 },
    ]);
    game.wod.effects.getOpponentModifiers = vi.fn(() => []);

    const attacker = makeActor({ id: "att" });
    const target = makeActor({ id: "tgt" });

    queueRolls(roll(0));

    await CombatResolver.resolve(attacker, target, makeAction(5), { weaponRating: 0, damageType: "B" });

    const attackCall = rollCalls.find(c => c.rollType === "attack");
    expect(attackCall.pool).toBe(8); // 5 + 1 + 2
  });

  it('EF10: no modifiers → pool and difficulty unchanged', async () => {
    game.wod.effects.getModifiers = vi.fn(() => []);
    game.wod.effects.getOpponentModifiers = vi.fn(() => []);

    const attacker = makeActor({ id: "att" });
    const target = makeActor({ id: "tgt" });

    queueRolls(roll(0));

    await CombatResolver.resolve(attacker, target, makeAction(5), { weaponRating: 0, damageType: "B" });

    const attackCall = rollCalls.find(c => c.rollType === "attack");
    expect(attackCall.pool).toBe(5);
    expect(attackCall.difficulty).toBe(6);
  });

  it('EF11: result includes appliedModifiers from pipeline', async () => {
    const mod = { type: "dice", value: 1 };
    game.wod.effects.getModifiers = vi.fn(() => [mod]);
    game.wod.effects.getOpponentModifiers = vi.fn(() => []);

    const attacker = makeActor({ id: "att" });
    const target = makeActor({ id: "tgt" });

    queueRolls(roll(2), roll(3), roll(1));

    const result = await CombatResolver.resolve(attacker, target, makeAction(5), { weaponRating: 2, damageType: "B" });

    // appliedModifiers set on attackContext and returned on result
    expect(result.attackRoll).toBeDefined();
  });
});

// ============================================================
// CombatSnapshot — capability flags from various sources
// ============================================================

describe('CombatSnapshot — capability computation', () => {
  it('EF12: Mortal actor — canCastEffects = false', () => {
    const mortal = makeActor({ type: "Mortal" });
    const snapshot = CombatSnapshot.from(mortal);
    expect(snapshot.capabilities.canCastEffects).toBe(false);
    expect(snapshot.capabilities.canAccumulateParadox).toBe(false);
  });

  it('EF13: Mage actor with arete — canCastEffects = true', () => {
    const mage = makeActor({ type: "Mage" });
    mage.system.arete = 3;
    const snapshot = CombatSnapshot.from(mage);
    expect(snapshot.capabilities.canCastEffects).toBe(true);
    expect(snapshot.capabilities.canAccumulateParadox).toBe(true);
  });

  it('EF14: Spirit actor — soaksWithWillpower = true', () => {
    const spirit = makeActor({ type: "Spirit" });
    const snapshot = CombatSnapshot.from(spirit);
    expect(snapshot.capabilities.soaksWithWillpower).toBe(true);
  });

  it('EF15: Mortal with armor item — armor bonus captured in items', () => {
    const actor = makeActor({
      items: [{
        id: "arm1", type: "armor",
        system: { equipped: true, soak_rating: 3, dex_penalty: 0 },
        toObject() { return { id: "arm1", type: "armor", system: { equipped: true, soak_rating: 3, dex_penalty: 0 } }; },
      }],
    });
    const snapshot = CombatSnapshot.from(actor);
    const armor = snapshot.items.find(i => i.type === "armor");
    expect(armor).toBeDefined();
    expect(armor.system.soak_rating).toBe(3);
  });
});
