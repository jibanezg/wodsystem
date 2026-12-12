/**
 * STORY-13.9 — items' statuses, sights, Strength minimum, flat damage and lingering damage,
 * driven through queueAction / resolveRound.
 */
import { WodCombatManager } from '../../module/combat/wod-combat-manager.js';
import { WodCombatActionRegistry } from '../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../module/combat/actions/register-actions.js';
import { WodDefenseTargetDialog } from '../../module/combat/ui/wod-defense-target-dialog.js';
import { DamageApplicator } from '../../module/combat/domain/damage-applicator.js';
import { CombatMemory } from '../../module/combat/domain/combat-memory.js';

vi.mock('../../module/settings/wod-settings.js', () => ({
  WodSettings: {
    get swiftMode() { return false; },
    get cinematicDamage() { return false; },
    get defenseTimeout() { return 30; },
    get reverseDeclarationOrder() { return false; },
  },
}));

const rollCalls = [];
let successesFor = {};
global.WodDicePool = {
  roll: vi.fn(async (ctx) => {
    rollCalls.push({ ...ctx });
    return { successes: successesFor[ctx.rollType] ?? 0, ones: 0, botch: false, dice: [] };
  }),
};

function makeActor(id, items = [], { effects = [], type = "Mortal" } = {}) {
  const flags = { wodsystem: {} };
  const list = items.map(it => {
    const item = { ...it, system: { ...it.system } };
    item.toObject = () => JSON.parse(JSON.stringify({ _id: item.id, name: item.name, type: item.type, system: item.system }));
    item.update = vi.fn(async (data) => {
      for (const [k, v] of Object.entries(data)) item.system[k.replace("system.", "")] = v;
    });
    return item;
  });
  list.get = (iid) => list.find(i => i.id === iid);
  return {
    id, name: id, type,
    system: {
      attributes: { strength: 2, dexterity: 3, stamina: 3, wits: 2, perception: 2 },
      abilities: { brawl: 2, melee: 1, firearms: 2, athletics: 1 },
      spheres: {}, arete: 0, combat: {},
      miscellaneous: { health: { levels: [], derived: { currentPenalty: 0, isIncapacitated: false } }, willpower: { permanent: 5, temporary: 5 } },
    },
    items: list, effects,
    update: vi.fn(async () => {}),
    testUserPermission: () => true,
    getFlag: vi.fn((scope, key) => flags[scope]?.[key] ?? null),
    setFlag: vi.fn(async (scope, key, value) => { flags[scope] ??= {}; flags[scope][key] = value; }),
    unsetFlag: vi.fn(async (scope, key) => { delete flags[scope]?.[key]; }),
  };
}
const makeCombatant = (actor, init) => ({ id: `c-${actor.id}`, actor, name: actor.name, initiative: init, flags: { wodsystem: {} },
  getFlag: () => null, setFlag: async () => {}, unsetFlag: async () => {} });
function makeCombat(combatants) {
  const m = new Map(combatants.map(c => [c.id, c]));
  return { id: "combat", round: 1, combatants: { get: (id) => m.get(id), find: (fn) => combatants.find(fn), forEach: (fn) => combatants.forEach(fn), some: (fn) => combatants.some(fn) },
    getFlag: () => null, setFlag: async () => {}, unsetFlag: async () => {}, system: {} };
}


const weapon = (id, system) => ({ id, name: id, type: "weapon", system: { equipped: true, difficulty: 6, ...system } });
const whip = weapon("whip", { weapon_category: "melee-whip", damage: "Str/L",
  modes: [{ id: "entangle", name: "Entangle", difficulty: 7, features: [{ id: "causesStatus", params: { status: "immobilized", when: "hit" } }] }] });
const bolan = weapon("bolan", { weapon_category: "ranged-military", damage: "7/L", range: "150", clip: "50", ammo: 50, strength_minimum: 3,
  features: [{ id: "sight", params: { difficulty: -1, aimTurns: 1 } }] });
const pistol = weapon("pistol", { weapon_category: "ranged-gun", damage: "4/L", range: "20", clip: "17", ammo: 17 });
const scope = { id: "scope", name: "Sniper Scope", type: "gear", system: { subtype: "sight", equipped: true, difficulty_mod: -2, aim_turns: 2, first_shot_dice: 2 } };
const spray = weapon("spray", { weapon_category: "ranged-gun", damage: "5/B", range: "20", clip: "5", ammo: 5,
  features: [{ id: "flatDamage", params: {} }, { id: "causesStatus", params: { status: "gassed", when: "hit", perSuccess: true } }] });
const stunner = weapon("stunner", { weapon_category: "ranged-gun", damage: "3/B", range: "10", clip: "5", ammo: 5,
  features: [{ id: "causesStatus", params: { status: "stunned", when: "hit", duration: 1, resistAttribute: "stamina", resistDifficulty: 8 } }] });
const incendiary = { id: "inc", name: "Incendiary Rounds", type: "gear", system: { subtype: "ammo", usable_in: [], quantity: 1,
  damage_override: { rating: 4, type: "A" }, after_hit: { dice: 2, type: "A", turns: 1 } } };

let applied, enabled, cem;
beforeEach(() => {
  vi.clearAllMocks();
  rollCalls.length = 0;
  successesFor = { attack: 2, damage: 2, soak: 0, "resist-status": 0, "lingering-damage": 2 };
  const actions = new WodCombatActionRegistry();
  registerActions(actions);
  enabled = [];
  cem = {
    enableCoreEffect: vi.fn(async (actor, id, source) => enabled.push([actor.id, id, source])),
    disableCoreEffect: vi.fn(), isCoreEffectEnabled: () => false,
    dropCoreEffectSource: vi.fn(async () => {}), checkAndApplyCoreEffects: vi.fn(async () => {}),
  };
  game.wod = { effects: { getModifiers: () => [], getOpponentModifiers: () => [] }, actions, combat: WodCombatManager, coreEffectsManager: cem };
  vi.spyOn(WodDefenseTargetDialog, "prompt").mockResolvedValue({ defend: false });
  vi.spyOn(WodCombatManager, "measureYards").mockReturnValue(10); vi.spyOn(WodCombatManager, "tokensAdjacent").mockReturnValue(false);
  vi.spyOn(WodCombatManager, "isDark").mockReturnValue(false);
  applied = [];
  vi.spyOn(DamageApplicator, "apply").mockImplementation(async (actor, n, type) => { applied.push([actor.id, n, type]); return { wasStunned: false }; });
});
afterEach(() => vi.restoreAllMocks());

function setup(items, { strength = 2 } = {}) {
  const shooter = makeActor("shooter", structuredClone(items));
  shooter.system.attributes.strength = strength;
  shooter.system.abilities.melee = 2;
  const target = makeActor("target");
  const cS = makeCombatant(shooter, 9);
  const combat = makeCombat([cS, makeCombatant(target, 2)]);
  game.combat = combat;
  return { shooter, target, cS, combat };
}
const attack = async (f, actionId, weaponKey) => {
  const decl = await WodCombatManager.queueAction(f.cS, { actionId, target: f.target, weaponKey });
  expect(decl.error).toBeUndefined();
  return WodCombatManager.resolveRound(f.combat);
};
const attackRoll = () => rollCalls.find(r => r.rollType === "attack");

describe("Causes status effects (STORY-13.9)", () => {
  it("a whip's Entangle: +1 difficulty, and the target is Immobilized on a hit", async () => {
    const f = setup([whip]);
    const round = await attack(f, "attack-melee", "whip:entangle");
    expect(attackRoll().difficulty).toBe(7);
    expect(enabled).toContainEqual(["target", "immobilized", expect.stringMatching(/^item-immobilized/)]);
    expect(round.resolutions[0].itemEffects).toEqual([expect.objectContaining({ name: "target", status: "immobilized", applied: true })]);
  });

  it("a miss causes nothing", async () => {
    successesFor.attack = 0;
    const f = setup([whip]);
    await attack(f, "attack-melee", "whip:entangle");
    expect(enabled).toEqual([]);
  });

  it("resisted with a success on the resistance roll; otherwise on, for its turns, then off", async () => {
    successesFor["resist-status"] = 1;
    let f = setup([stunner]);
    let round = await attack(f, "attack-ranged", "stunner");
    expect(rollCalls.find(r => r.rollType === "resist-status")).toMatchObject({ pool: 3, difficulty: 8 });
    expect(enabled.find(e => e[1] === "stunned")).toBeUndefined();
    expect(round.resolutions[0].itemEffects[0]).toMatchObject({ resisted: true });

    successesFor["resist-status"] = 0;
    f = setup([stunner]);
    await attack(f, "attack-ranged", "stunner");
    expect(enabled).toContainEqual(["target", "stunned", "item-stunned-1"]);
    expect(f.target.getFlag("wodsystem", "itemStatusTimers")).toEqual([{ effectId: "stunned", sourceId: "item-stunned-1", untilRound: 2 }]);
    // Next round's end: time's up (the round's own end-of-round step runs the timers)
    f.combat.round = 2;
    await WodCombatManager.resolveRound(f.combat);
    expect(cem.dropCoreEffectSource).toHaveBeenCalledWith(f.target, "stunned", "item-stunned-1");
    expect(f.target.getFlag("wodsystem", "itemStatusTimers")).toEqual([]);
  });

  it("tear gas / spray: the weapon's damage only (no successes added), Gassed for 1 turn per success", async () => {
    successesFor.attack = 3;
    const f = setup([spray]);
    const round = await attack(f, "attack-ranged", "spray");
    expect(rollCalls.find(r => r.rollType === "damage").pool).toBe(5);
    expect(round.resolutions[0].itemEffects[0]).toMatchObject({ status: "gassed", turns: 3 });
  });
});

describe("Strength minimum and sights (STORY-13.9)", () => {
  it("Strength 2 with the Bolan (Strength 3): +1 difficulty; Strength 3: none", async () => {
    let f = setup([bolan], { strength: 2 });
    let round = await attack(f, "attack-ranged", "bolan");
    expect(attackRoll().difficulty).toBe(7);
    expect(round.resolutions[0].modifiers).toContainEqual(expect.objectContaining({ type: "difficulty", value: 1 }));
    rollCalls.length = 0;
    f = setup([bolan], { strength: 3 });
    await attack(f, "attack-ranged", "bolan");
    expect(attackRoll().difficulty).toBe(6);
  });

  it("a laser sight: −1 difficulty on a shot aimed for a turn; nothing unaimed", async () => {
    let f = setup([bolan], { strength: 3 });
    await CombatMemory.set(f.shooter, "accumulators", { aiming: { bonus: 1 } });
    await attack(f, "attack-ranged", "bolan");
    expect(attackRoll()).toMatchObject({ difficulty: 5, pool: 3 + 2 + 1 });
    rollCalls.length = 0;
    f = setup([bolan], { strength: 3 });
    await attack(f, "attack-ranged", "bolan");
    expect(attackRoll().difficulty).toBe(6);
  });

  it("a mounted scope: −2 and +2 dice once aimed its 2 turns", async () => {
    const f = setup([pistol, scope]);
    await CombatMemory.set(f.shooter, "accumulators", { aiming: { bonus: 2 } });
    await attack(f, "attack-ranged", "pistol");
    expect(attackRoll()).toMatchObject({ difficulty: 4, pool: 3 + 2 + 2 + 2 });
  });
});

describe("Lingering damage from the round (STORY-13.9)", () => {
  it("Incendiary: 2 dice aggravated at the end of the round, then done", async () => {
    const f = setup([{ ...pistol, system: { ...pistol.system, loaded_ammo: "inc" } }, incendiary]);
    const round = await attack(f, "attack-ranged", "pistol");
    expect(rollCalls.find(r => r.rollType === "lingering-damage")).toMatchObject({ pool: 2, difficulty: 6 });
    expect(applied).toContainEqual(["target", 2, "A"]);
    expect(round.tickResults).toContainEqual(expect.objectContaining({ actorName: "target", effectName: "Incendiary Rounds", damage: 2 }));
    expect(f.target.getFlag("wodsystem", "lingeringDamage")).toEqual([]);
  });
});
