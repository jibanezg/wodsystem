/**
 * Combat audit fixes (2026-12-01) — driven through the public entry points
 * (resolveRound / resolveAction) per the Epic 8/9 integration-test standard.
 *
 *  1. Cooldown / once-per-combat maneuvers are enforced (combat memory reaches the snapshot)
 *  2. Effects and wound penalties count once on attacks (were applied twice)
 *     Stamina / Magick Armor effects reach soak only (were dice on every roll)
 *  3. armorInteraction.bypasses (Shiv) removes armor from soak
 *  4. Round Review "Pause" stops before the declaration rolls
 *  5. Aim can be declared and accumulates; a plain "Fire" shot spends it
 */
import { WodCombatManager } from '../../module/combat/wod-combat-manager.js';
import { WodCombatActionRegistry } from '../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../module/combat/actions/register-actions.js';
import { ManeuverRegistry, registerManeuvers } from '../../module/combat/domain/maneuver-registry.js';
import { CombatSnapshot } from '../../module/combat/combat-snapshot.js';
import { CombatMemory } from '../../module/combat/domain/combat-memory.js';
import { SoakCalculator } from '../../module/combat/domain/soak-calculator.js';
import { WodDicePool as RealDicePool } from '../../module/dice/wod-dice-pool.js';
import { EffectRegistry } from '../../module/effects/effect-registry.js';
import { WodActiveEffectProvider } from '../../module/effects/wod-active-effect-provider.js';
import { WoundPenaltyProvider } from '../../module/effects/wound-penalty-provider.js';

vi.mock('../../module/settings/wod-settings.js', () => ({
  WodSettings: {
    get swiftMode() { return false; },
    get cinematicDamage() { return false; },
    get defenseTimeout() { return 30; },
    get reverseDeclarationOrder() { return false; },
  },
}));

const rollCalls = [];
const mockDicePool = {
  roll: vi.fn(async (ctx) => {
    rollCalls.push({ ...ctx });
    return { successes: 1, ones: 0, botch: false, dice: [], finalPool: ctx?.pool ?? 0, finalDifficulty: ctx?.difficulty ?? 6 };
  }),
};
// Every die shows 7: deterministic successes for the real dice pool
class SevensRoll {
  constructor(formula) { this.n = parseInt(formula, 10); }
  async evaluate() { this.dice = [{ results: Array.from({ length: this.n }, () => ({ result: 7 })) }]; return this; }
  get total() { return this.n * 7; }
}

function makeActor(overrides = {}) {
  const _flags = { wodsystem: {} };
  const levels = Array.from({ length: 7 }, (_, i) => ({
    index: i, name: ["Bruised", "Hurt", "Injured", "Wounded", "Mauled", "Crippled", "Incapacitated"][i],
    penalty: [0, -1, -1, -2, -2, -5, 0][i], damageType: null, marked: false,
  }));
  const actor = {
    id: overrides.id ?? "actor-1",
    name: overrides.name ?? "Actor",
    type: "Mortal",
    system: {
      attributes: { strength: 2, dexterity: 3, stamina: 3, wits: 2, perception: overrides.perception ?? 3 },
      abilities: { brawl: 2, melee: 1, firearms: 2, athletics: 1, do: overrides.do ?? 0 },
      spheres: {}, arete: 0, combat: {},
      miscellaneous: {
        health: { maximum: 7, levels, derived: { currentPenalty: overrides.penalty ?? 0, totalDamage: 0, isIncapacitated: false, isDead: false } },
        willpower: { permanent: 5, temporary: 5 },
      },
    },
    items: overrides.items ?? [],
    effects: overrides.effects ?? [],
    update: vi.fn(async () => {}),
    deleteEmbeddedDocuments: vi.fn(async () => {}),
    testUserPermission: vi.fn(() => true),
    getFlag: vi.fn((scope, key) => _flags[scope]?.[key] ?? null),
    setFlag: vi.fn(async (scope, key, value) => { _flags[scope] ??= {}; _flags[scope][key] = value; }),
    unsetFlag: vi.fn(async (scope, key) => { delete _flags[scope]?.[key]; }),
  };
  return actor;
}

const makeCombatant = (actor, init = 10) => ({
  id: `cbt-${actor.id}`, actor, name: actor.name, initiative: init, flags: { wodsystem: {} },
  getFlag: vi.fn(() => null), setFlag: vi.fn(async () => {}), unsetFlag: vi.fn(async () => {}),
});

function makeCombat(combatants, round = 1) {
  const flags = { wodsystem: { actionQueue: [], defenseIntents: [] } };
  const cMap = new Map(combatants.map(c => [c.id, c]));
  return {
    id: "combat-1", round,
    combatants: { get: (id) => cMap.get(id), find: (fn) => combatants.find(fn), forEach: (fn) => combatants.forEach(fn), some: (fn) => combatants.some(fn) },
    getFlag: vi.fn((scope, key) => flags[scope]?.[key] ?? null),
    setFlag: vi.fn(async (scope, key, value) => { flags[scope] ??= {}; flags[scope][key] = value; }),
    unsetFlag: vi.fn(async () => {}),
    system: { swiftMode: false, gmIntercept: false },
  };
}

const effect = (name, changes) => ({ name, disabled: false, changes });
const pistol = { type: "weapon", name: "Pistol", system: { equipped: true, weapon_category: "ranged-pistol", damage: "4/L", difficulty: 6 } };

let actions;
let maneuvers;
beforeEach(() => {
  vi.clearAllMocks();
  rollCalls.length = 0;
  global.WodDicePool = mockDicePool;
  actions = new WodCombatActionRegistry();
  registerActions(actions);
  maneuvers = new ManeuverRegistry();
  registerManeuvers(maneuvers);
  game.wod = {
    effects: { getModifiers: vi.fn(() => []), getOpponentModifiers: vi.fn(() => []) },
    coreEffectsManager: { enableCoreEffect: vi.fn(async () => {}), disableCoreEffect: vi.fn(async () => {}), isCoreEffectEnabled: vi.fn(() => false) },
    actions,
    maneuvers,
    combat: WodCombatManager,
  };
});

describe("1. Cooldowns and once-per-combat maneuvers", () => {
  it("Kiaijutsu (all three modes) is gone for the rest of the combat once used; Typhoon Kick waits 5 rounds", async () => {
    const actor = makeActor({ id: "monk", do: 3 });
    const foe = makeActor({ id: "foe" });
    const combat = makeCombat([makeCombatant(actor), makeCombatant(foe)], 2);
    game.combat = combat;

    const ids = () => maneuvers.getAvailable("attack-cqc", CombatSnapshot.from(actor), { currentRound: combat.round }).map(m => m.id);
    expect(ids()).toEqual(expect.arrayContaining(["kiaijutsu-stamina", "kiaijutsu-terror", "typhoon-kick"]));

    await WodCombatManager.resolveAction(makeCombatant(actor), { actionId: "attack-cqc", target: foe, maneuverId: "kiaijutsu-terror", fromRound: true });
    await WodCombatManager.resolveAction(makeCombatant(actor), { actionId: "attack-cqc", target: foe, maneuverId: "typhoon-kick", fromRound: true });

    combat.round = 6;
    expect(ids().filter(id => id.startsWith("kiaijutsu"))).toEqual([]);
    expect(ids()).not.toContain("typhoon-kick");   // used round 2 → available from round 7
    combat.round = 7;
    expect(ids()).toContain("typhoon-kick");
    expect(ids().filter(id => id.startsWith("kiaijutsu"))).toEqual([]);
  });
});

describe("2. Effects count once; Stamina / Magick Armor reach soak only", () => {
  beforeEach(() => {
    global.WodDicePool = RealDicePool;
    global.Roll = SevensRoll;
    const registry = new EffectRegistry();
    registry.register(new WoundPenaltyProvider());
    registry.register(new WodActiveEffectProvider());
    game.wod.effects = registry;
  });
  afterEach(() => { global.WodDicePool = mockDicePool; });

  it("a +2 dice / +1 diff blessing and a -1 wound apply once to the attack; +3 Stamina does not", async () => {
    const attacker = makeActor({ id: "a", penalty: -1, effects: [effect("Blessing", [
      { key: "system.modifiers.pool", value: 2 },
      { key: "system.modifiers.difficulty", value: 1 },
      { key: "system.modifiers.stamina", value: 3 },
    ])] });
    const target = makeActor({ id: "t", effects: [effect("Stimulated", [{ key: "system.modifiers.stamina", value: 2 }])] });
    const cA = makeCombatant(attacker, 9);
    const combat = makeCombat([cA, makeCombatant(target, 1)]);
    game.combat = combat;

    await WodCombatManager.queueAction(cA, { actionId: "attack-cqc", target });
    const { resolutions } = await WodCombatManager.resolveRound(combat);
    const r = resolutions[0];

    // Dex 3 + Brawl 2 = 5, -1 wound, +2 blessing → 6 dice; diff 6 +1 → 7
    expect(r.attackRoll.finalPool).toBe(6);
    expect(r.attackRoll.finalDifficulty).toBe(7);
    // Target soaks bashing with Stamina 3 + 2 (Stimulated)
    expect(r.soakRoll.finalPool).toBe(5);
  });

  it("Magick Armor is armor: a mortal can soak lethal with it", () => {
    const warded = makeActor({ effects: [effect("Forces Ward", [{ key: "system.modifiers.magickArmor", value: 2 }])] });
    const soak = SoakCalculator.build(CombatSnapshot.from(warded), "L", {});
    expect(soak.canSoak).toBe(true);
    expect(soak.pool).toBe(5); // Stamina 3 + 2
    // …and it never adds dice to other rolls
    expect(new WodActiveEffectProvider().getModifiers(warded, { rollType: "attack" })).toEqual([]);
  });
});

describe("3. Armor bypass (Shiv)", () => {
  it("armor neither adds soak dice nor enables lethal soak when the maneuver bypasses it", () => {
    const armored = makeActor({ items: [{ type: "armor", name: "Vest", system: { equipped: true, rating: 3 } }] });
    const snap = CombatSnapshot.from(armored);
    expect(SoakCalculator.build(snap, "L", {}).pool).toBeGreaterThan(3);
    const bypassed = SoakCalculator.build(snap, "L", { _armorInteraction: { bypasses: true } });
    expect(bypassed.canSoak).toBe(false);
  });
});

describe("4. Round Review — Pause", () => {
  it("the GM's paused values are rolled; Skip removes the action", async () => {
    const a = makeActor({ id: "a" });
    const b = makeActor({ id: "b" });
    const t = makeActor({ id: "t" });
    const cA = makeCombatant(a, 9);
    const cB = makeCombatant(b, 8);
    const combat = makeCombat([cA, cB, makeCombatant(t, 1)]);
    game.combat = combat;

    await WodCombatManager.queueAction(cA, { actionId: "attack-cqc", target: t });
    await WodCombatManager.queueAction(cB, { actionId: "attack-cqc", target: t });
    const [declA, declB] = WodCombatManager.getActionQueue(combat);

    const onPause = vi.fn(async (info) => (info.declaration.id === declA.id ? { pool: 9, difficulty: 4 } : null));
    const { resolutions } = await WodCombatManager.resolveRound(combat, { pauseOn: new Set([declA.id, declB.id]), onPause });

    expect(onPause).toHaveBeenCalledTimes(2);
    const attack = rollCalls.find(c => c.rollType === "attack");
    expect(attack.pool).toBe(9);
    expect(attack.difficulty).toBe(4);
    const skipped = resolutions.find(r => r.declarationId === declB.id);
    expect(skipped.skipped).toBe(true);
    expect(skipped.skipReason).toBe("Skipped by GM");
  });
});

describe("5. Aim", () => {
  it("is offered with a plain Fire shot for ranged attacks", () => {
    const shooter = makeActor({ items: [pistol] });
    const offered = maneuvers.getAvailable("attack-ranged", CombatSnapshot.from(shooter)).map(m => m.id);
    expect(offered).toEqual(expect.arrayContaining(["ranged-fire", "aim"]));
    const fire = maneuvers.compute("ranged-fire", CombatSnapshot.from(shooter));
    expect(fire.isStandardAttack).toBe(true);
    expect(fire.pool).toBe(5); // Dex 3 + Firearms 2
  });

  it("stacks +1 per Aim (max Perception) and the next shot spends it", async () => {
    const shooter = makeActor({ id: "s", perception: 2, items: [pistol] });
    const foe = makeActor({ id: "f" });
    const cS = makeCombatant(shooter);
    game.combat = makeCombat([cS, makeCombatant(foe)]);

    const aim = { actionId: "attack-ranged", target: foe, maneuverId: "aim", isPreparation: true, fromRound: true };
    await WodCombatManager.resolveAction(cS, aim);
    await WodCombatManager.resolveAction(cS, aim);
    await WodCombatManager.resolveAction(cS, aim); // capped at Perception 2
    expect(CombatMemory.get(shooter).accumulators.aiming.bonus).toBe(2);
    expect(rollCalls.filter(c => c.rollType === "attack")).toHaveLength(0); // aiming doesn't roll

    await WodCombatManager.resolveAction(cS, { actionId: "attack-ranged", target: foe, fromRound: true });
    expect(rollCalls.find(c => c.rollType === "attack").pool).toBe(7); // 5 + 2 aim
    expect(CombatMemory.get(shooter).accumulators.aiming).toBeNull();
  });
});

describe("R28 Abort to defend (declared action → defense, never the reverse)", () => {
  let promptSpy;
  beforeEach(async () => {
    const { WodDefenseTargetDialog } = await import('../../module/combat/ui/wod-defense-target-dialog.js');
    promptSpy = vi.spyOn(WodDefenseTargetDialog, "prompt");
  });
  afterEach(() => promptSpy.mockRestore());

  async function setup({ fastInit = 9, slowInit = 3 } = {}) {
    const fast = makeActor({ id: "fast", name: "Fast" });
    const slow = makeActor({ id: "slow", name: "Slow" });
    const cFast = makeCombatant(fast, fastInit);
    const cSlow = makeCombatant(slow, slowInit);
    const combat = makeCombat([cFast, cSlow]);
    game.combat = combat;
    return { fast, slow, cFast, cSlow, combat };
  }

  it("slower character attacked first may abort: pays 1 Willpower, dodges, loses their attack", async () => {
    const { fast, slow, cFast, cSlow, combat } = await setup();
    await WodCombatManager.queueAction(cSlow, { actionId: "attack-cqc", target: fast });
    await WodCombatManager.queueAction(cFast, { actionId: "attack-cqc", target: slow });
    promptSpy.mockResolvedValue({ defend: true, spendWillpower: true, rollWillpower: false, defenseActionId: "dodge" });

    const { resolutions } = await WodCombatManager.resolveRound(combat);

    const offer = promptSpy.mock.calls[0][0];
    expect(offer.requiresAbort).toBe(true);
    expect(offer.defenseOptions.map(o => o.id)).toEqual(["dodge", "block"]); // no melee weapon → no parry
    expect(slow.update).toHaveBeenCalledWith({ "system.miscellaneous.willpower.temporary": 4 });
    expect(rollCalls.some(c => c.rollType === "defense" && c.pool === 4)).toBe(true); // Dex 3 + Athletics 1
    const slowAttack = resolutions.find(r => r.combatantId === cSlow.id);
    expect(slowAttack.skipped).toBe(true);
    expect(slowAttack.skipReason).toBe("Aborted to defend");
  });

  it("declining keeps the declared attack and costs nothing", async () => {
    const { fast, slow, cFast, cSlow, combat } = await setup();
    await WodCombatManager.queueAction(cSlow, { actionId: "attack-cqc", target: fast });
    await WodCombatManager.queueAction(cFast, { actionId: "attack-cqc", target: slow });
    promptSpy.mockResolvedValue({ defend: false });

    const { resolutions } = await WodCombatManager.resolveRound(combat);
    expect(slow.update).not.toHaveBeenCalledWith(expect.objectContaining({ "system.miscellaneous.willpower.temporary": expect.any(Number) }));
    expect(resolutions.find(r => r.combatantId === cSlow.id).skipped).toBe(false);
  });

  it("a dodge declared as their action is free — no abort, no Willpower", async () => {
    const { slow, cFast, cSlow, combat } = await setup();
    await WodCombatManager.queueDefense(cSlow, "dodge");
    await WodCombatManager.queueAction(cFast, { actionId: "attack-cqc", target: slow });
    promptSpy.mockResolvedValue({ defend: true, spendWillpower: false, rollWillpower: false });

    await WodCombatManager.resolveRound(combat);
    expect(promptSpy.mock.calls[0][0].requiresAbort).toBe(false);
    expect(slow.update).not.toHaveBeenCalledWith(expect.objectContaining({ "system.miscellaneous.willpower.temporary": expect.any(Number) }));
    expect(rollCalls.some(c => c.rollType === "defense")).toBe(true);
  });

  it("someone who already acted this round cannot abort", async () => {
    const { fast, slow, cFast, cSlow, combat } = await setup({ fastInit: 3, slowInit: 9 });
    await WodCombatManager.queueAction(cSlow, { actionId: "attack-cqc", target: fast }); // acts first (init 9)
    await WodCombatManager.queueAction(cFast, { actionId: "attack-cqc", target: slow });
    promptSpy.mockResolvedValue({ defend: false });
    await WodCombatManager.resolveRound(combat);
    // "Fast" (init 3) hasn't acted when the init-9 attack lands → one offer, to Fast.
    // When Fast's attack lands, the init-9 character has already acted → no offer.
    expect(promptSpy).toHaveBeenCalledTimes(1);
    expect(promptSpy.mock.calls[0][0].defenderName).toBe("Fast");
  });
});

// ── Ranged weapons: range bands, dodge, ammunition, reload; armor ticks ──
function withItems(actor, list) {
  const items = list.map((it, i) => {
    const doc = { id: it.id ?? `item-${i}`, _id: it.id ?? `item-${i}`, type: it.type ?? "weapon", name: it.name ?? "Item", system: { ...it.system } };
    doc.update = vi.fn(async (data) => {
      for (const [k, v] of Object.entries(data)) doc.system[k.replace(/^system\./, "")] = v;
    });
    doc.toObject = () => ({ _id: doc.id, id: doc.id, type: doc.type, name: doc.name, system: { ...doc.system } });
    return doc;
  });
  items.get = (id) => items.find(x => x.id === id);
  actor.items = items;
  return items;
}
const glock = (sys = {}) => ({ id: "glock", name: "Glock", type: "weapon",
  system: { equipped: true, weapon_category: "ranged-gun", damage: "4/L", difficulty: 6, range: "20", rate: 4, clip: "17+1", auto_capable: false, ...sys } });

describe("Ranged attacks: range from token distance, weapon DIF, dodging gunfire", () => {
  let measure;
  beforeEach(() => { measure = vi.spyOn(WodCombatManager, "measureYards"); });
  afterEach(() => measure.mockRestore());

  async function shoot(yards, { weapon = glock(), defense = null, shooterInit = 9 } = {}) {
    const shooter = makeActor({ id: "shooter", name: "Shooter" });
    withItems(shooter, [weapon]);
    const target = makeActor({ id: "target", name: "Target" });
    const cS = makeCombatant(shooter, shooterInit);
    const cT = makeCombatant(target, 1);
    const combat = makeCombat([cS, cT]);
    game.combat = combat;
    measure.mockReturnValue(yards);
    if (defense) await WodCombatManager.queueDefense(cT, defense);
    await WodCombatManager.queueAction(cS, { actionId: "attack-ranged", target, fireMode: "single" });
    const round = await WodCombatManager.resolveRound(combat);
    return { round, shooter, attack: rollCalls.find(c => c.rollType === "attack"), defense: rollCalls.find(c => c.rollType === "defense") };
  }

  it("within the listed range: the weapon's DIF (6); point-blank 4; up to double range 8", async () => {
    expect((await shoot(15)).attack.difficulty).toBe(6);
    rollCalls.length = 0;
    expect((await shoot(1.5)).attack.difficulty).toBe(4);
    rollCalls.length = 0;
    expect((await shoot(35)).attack.difficulty).toBe(8);
  });

  it("a weapon with its own DIF uses it as the base", async () => {
    expect((await shoot(15, { weapon: glock({ difficulty: 5 }) })).attack.difficulty).toBe(5);
  });

  it("beyond double range the shot isn't taken", async () => {
    const { round, attack } = await shoot(45);
    expect(attack).toBeUndefined();
    expect(round.resolutions[0].skipReason).toMatch(/Out of range/);
  });

  it("dodging gunfire at point-blank is difficulty 10; block can't stop bullets", async () => {
    vi.spyOn((await import('../../module/combat/ui/wod-defense-target-dialog.js')).WodDefenseTargetDialog, "prompt")
      .mockResolvedValue({ defend: true });
    expect((await shoot(1, { defense: "dodge" })).defense.difficulty).toBe(10);
    rollCalls.length = 0;
    expect((await shoot(10, { defense: "block" })).defense).toBeUndefined();
    vi.restoreAllMocks();
  });
});

describe("Ammunition and Reload", () => {
  beforeEach(() => { vi.spyOn(WodCombatManager, "measureYards").mockReturnValue(10); });
  afterEach(() => vi.restoreAllMocks());

  async function fire(weaponSys, fireMode) {
    const shooter = makeActor({ id: "s" });
    const [gun] = withItems(shooter, [glock(weaponSys)]);
    const target = makeActor({ id: "t" });
    const cS = makeCombatant(shooter, 9);
    const combat = makeCombat([cS, makeCombatant(target, 1)]);
    game.combat = combat;
    const declared = await WodCombatManager.queueAction(cS, { actionId: "attack-ranged", target, fireMode });
    const round = await WodCombatManager.resolveRound(combat);
    return { gun, round, shooter, cS, declared };
  }

  it("a fresh clip counts as full; a shot spends 1, a burst 3, full-auto empties it", async () => {
    expect((await fire({}, "single")).gun.system.ammo).toBe(17);
    expect((await fire({ ammo: 10 }, "burst")).gun.system.ammo).toBe(7);
    expect((await fire({ ammo: 10, auto_capable: true }, "autofire")).gun.system.ammo).toBe(0);
  });

  it("an empty gun can't be declared; full-auto needs half a clip", async () => {
    const shooter = makeActor({ id: "s" });
    withItems(shooter, [glock({ ammo: 0 })]);
    const cS = makeCombatant(shooter, 9);
    const target = makeActor({ id: "t" });
    game.combat = makeCombat([cS, makeCombatant(target, 1)]);
    const declared = await WodCombatManager.queueAction(cS, { actionId: "attack-ranged", target });
    expect(declared.error).toMatch(/not valid/);
    // Refused when declared (same rule the picker greys Full Auto out with)
    const low = await fire({ ammo: 5, auto_capable: true }, "autofire");
    expect(low.declared.error).toMatch(/half a clip/);
    expect(low.round.resolutions).toHaveLength(0);
    expect(low.gun.system.ammo).toBe(5);
  });

  it("Reload refills to CLP and uses a spare clip when spares are tracked", async () => {
    const shooter = makeActor({ id: "s" });
    const [gun] = withItems(shooter, [glock({ ammo: 2, spare_clips: "1" })]);
    const cS = makeCombatant(shooter);
    game.combat = makeCombat([cS]);
    const ok = await WodCombatManager.resolveAction(cS, { actionId: "reload" });
    expect(ok.error).toBeUndefined();
    expect(gun.system.ammo).toBe(18);
    expect(gun.system.spare_clips).toBe(0);
    gun.system.ammo = 3;
    // No spares left: Reload isn't offered at all, and resolving it directly says why
    const { ActionValidator } = await import('../../module/combat/domain/action-validator.js');
    expect(ActionValidator.getValidActions(CombatSnapshot.from(shooter), actions)).not.toContain("reload");
    const none = await WodCombatManager.resolveAction(cS, { actionId: "reload", fromRound: true });
    expect(none.error).toMatch(/reload/i);
  });
});

describe("Armor ticks and Dexterity penalty", () => {
  it("padding ticked off 'soaks lethal' doesn't let a mortal soak lethal; an AGG-ticked piece soaks aggravated", () => {
    const padded = makeActor();
    withItems(padded, [{ type: "armor", name: "Padding", system: { equipped: true, rating: 2, penalty: 0, soaks_lethal: false } }]);
    expect(SoakCalculator.build(CombatSnapshot.from(padded), "L", {}).canSoak).toBe(false);
    expect(SoakCalculator.build(CombatSnapshot.from(padded), "B", {}).pool).toBe(5);

    const warded = makeActor();
    withItems(warded, [{ type: "armor", name: "Warded plating", system: { equipped: true, rating: 3, soaks_aggravated: true } }]);
    const agg = SoakCalculator.build(CombatSnapshot.from(warded), "A", {});
    expect(agg.canSoak).toBe(true);
    expect(agg.pool).toBe(6);
  });

  it("PEN lowers Dexterity in combat unless the armor has the 'no Dexterity penalty' property", () => {
    const vest = makeActor();
    withItems(vest, [{ type: "armor", name: "Flak vest", system: { equipped: true, rating: 4, penalty: -2 } }]);
    expect(CombatSnapshot.from(vest).system.attributes.dexterity).toBe(1);

    const enchanted = makeActor();
    withItems(enchanted, [{ type: "armor", name: "Enchanted mail", system: { equipped: true, rating: 4, penalty: -2, no_dex_penalty: true } }]);
    expect(CombatSnapshot.from(enchanted).system.attributes.dexterity).toBe(3);
  });
});

describe("R09 Multiple actions — split pool", () => {
  let promptSpy;
  beforeEach(async () => {
    const { WodDefenseTargetDialog } = await import('../../module/combat/ui/wod-defense-target-dialog.js');
    promptSpy = vi.spyOn(WodDefenseTargetDialog, "prompt").mockResolvedValue({ defend: true });
  });
  afterEach(() => promptSpy.mockRestore());

  // A: Dex 3 + Brawl 2 = 5 to punch, Dex 3 + Athletics 1 = 4 to dodge → base 4
  async function setup() {
    const a = makeActor({ id: "a", name: "A" });
    const b = makeActor({ id: "b", name: "B" });
    const cA = makeCombatant(a, 9);
    const cB = makeCombatant(b, 3);
    const combat = makeCombat([cA, cB]);
    game.combat = combat;
    return { a, b, cA, cB, combat };
  }

  it("attack + dodge: the lowest pool (4) is divided 2 / 2, and each roll uses its share", async () => {
    const { a, b, cA, cB, combat } = await setup();
    await WodCombatManager.queueAction(cA, { actionId: "attack-cqc", target: b });
    await WodCombatManager.queueDefense(cA, "dodge");
    await WodCombatManager.queueAction(cB, { actionId: "attack-cqc", target: a });

    const split = WodCombatManager.computeSplit(combat, a);
    expect(split.basePool).toBe(4);
    expect(split.allocation).toEqual([2, 2]);

    await WodCombatManager.resolveRound(combat);
    const attacks = rollCalls.filter(c => c.rollType === "attack");
    expect(attacks[0].pool).toBe(2);                 // A's punch (acts first)
    expect(attacks[1].pool).toBe(5);                 // B's single action: full pool
    expect(rollCalls.find(c => c.rollType === "defense").pool).toBe(2); // A's dodge share
  });

  it("the player can divide it their way; a division that doesn't add up falls back to even", async () => {
    const { a, b, cA, combat } = await setup();
    await WodCombatManager.queueAction(cA, { actionId: "attack-cqc", target: b });
    await WodCombatManager.queueDefense(cA, "dodge");

    let split = await WodCombatManager.setSplitAllocation(combat, a, [3, 1]);
    expect(split.customValid).toBe(true);
    expect(a.getFlag("wodsystem", "combatDeclarations")[0].allocatedPool).toBe(3);
    expect(WodCombatManager.actorDefenses(a)[0].allocatedPool).toBe(1);

    split = await WodCombatManager.setSplitAllocation(combat, a, [3, 3]);
    expect(split.customValid).toBe(false);
    expect(split.allocation).toEqual([2, 2]);
  });

  it("undeclaring back to one action restores its full pool", async () => {
    const { a, b, cA, combat } = await setup();
    await WodCombatManager.queueAction(cA, { actionId: "attack-cqc", target: b });
    await WodCombatManager.queueDefense(cA, "dodge");
    await WodCombatManager.removeDefenseIntent(combat, cA.id);
    expect(a.getFlag("wodsystem", "combatDeclarations")[0].allocatedPool).toBeNull();
    expect(WodCombatManager.computeSplit(combat, a).isSplit).toBe(false);
  });

  it("Time 3 (full-pool flag): each action keeps its own pool", async () => {
    const { a, b, cA, combat } = await setup();
    cA.getFlag = vi.fn((scope, key) => (key === "fullPoolMultipleActions" ? true : null));
    combat.combatants.find = (fn) => [cA].find(fn);
    await WodCombatManager.queueAction(cA, { actionId: "attack-cqc", target: b });
    await WodCombatManager.queueDefense(cA, "dodge");
    const split = WodCombatManager.computeSplit(combat, a);
    expect(split.isSplit).toBe(false);
    expect(split.allocation).toEqual([5, 4]);
  });
});

describe("M20 movement penalty: past half the running distance, −1 die per yard on actions", () => {
  beforeEach(async () => {
    global.WodDicePool = RealDicePool;
    global.Roll = SevensRoll;
    const { MovementPenaltyProvider } = await import('../../module/effects/movement-penalty-provider.js');
    const registry = new EffectRegistry();
    registry.register(new WoundPenaltyProvider());
    registry.register(new MovementPenaltyProvider());
    registry.register(new WodActiveEffectProvider());
    game.wod.effects = registry;
  });
  afterEach(() => { global.WodDicePool = mockDicePool; vi.restoreAllMocks(); });

  // Dex 3 → run 29 yd, half = 14.5 yd. A token that moved `yards` this round:
  const movedToken = (yards) => ({
    movementHistory: [{ x: 0, y: 0 }, { x: 1, y: 0 }],
    measureMovementPath: () => ({ distance: yards * 0.9144 }),
    parent: { grid: { units: "m" } },
  });

  async function round(attackerYards, defenderYards) {
    const a = makeActor({ id: "a", name: "A" });
    const b = makeActor({ id: "b", name: "B" });
    a.token = movedToken(attackerYards);
    b.token = movedToken(defenderYards);
    const cA = makeCombatant(a, 9);
    const cB = makeCombatant(b, 3);
    const combat = makeCombat([cA, cB]);
    combat.started = true;
    game.combat = combat;
    await WodCombatManager.queueDefense(cB, "dodge");
    await WodCombatManager.queueAction(cA, { actionId: "attack-cqc", target: b });
    vi.spyOn((await import('../../module/combat/ui/wod-defense-target-dialog.js')).WodDefenseTargetDialog, "prompt")
      .mockResolvedValue({ defend: true });
    return (await WodCombatManager.resolveRound(combat)).resolutions[0];
  }

  it("moving up to half the running distance costs nothing", async () => {
    const r = await round(14, 0);
    expect(r.attackRoll.finalPool).toBe(5); // Dex 3 + Brawl 2
  });

  it("each yard beyond half costs a die — on the attack and on the dodge", async () => {
    const r = await round(17.5, 16.5);       // 3 yd and 2 yd beyond 14.5
    expect(r.attackRoll.finalPool).toBe(2);  // 5 − 3
    expect(r.defenseRoll.finalPool).toBe(2); // Dex 3 + Athletics 1 = 4 − 2
  });

  it("soak and damage rolls aren't actions — no movement penalty", async () => {
    const r = await round(0, 20);            // defender ran
    expect(r.soakRoll.finalPool).toBe(3);    // Stamina 3, untouched
  });
});

describe("Point-blank is within 2 metres (table ruling)", () => {
  it("2 m counts as point-blank; just past it doesn't", async () => {
    const { rangeBand, metersToYards } = await import('../../module/combat/domain/ranged-weapon.js');
    expect(rangeBand(metersToYards(2), 20)).toBe("point-blank");
    expect(rangeBand(metersToYards(1.5), 20)).toBe("point-blank");
    expect(rangeBand(metersToYards(2.1), 20)).toBe("normal");
  });
});

describe("M20: each dodge / block / parry defends ONE attack", () => {
  let promptSpy;
  beforeEach(async () => {
    const { WodDefenseTargetDialog } = await import('../../module/combat/ui/wod-defense-target-dialog.js');
    promptSpy = vi.spyOn(WodDefenseTargetDialog, "prompt").mockResolvedValue({ defend: true });
  });
  afterEach(() => promptSpy.mockRestore());

  // A (Dex 3 + Athletics 1 = 4 to dodge) is punched by B and by C
  async function setup() {
    const a = makeActor({ id: "a", name: "A" });
    const b = makeActor({ id: "b", name: "B" });
    const c = makeActor({ id: "c", name: "C" });
    const cA = makeCombatant(a, 1);
    const cB = makeCombatant(b, 9);
    const cC = makeCombatant(c, 8);
    const combat = makeCombat([cA, cB, cC]);
    game.combat = combat;
    await WodCombatManager.queueAction(cB, { actionId: "attack-cqc", target: a });
    await WodCombatManager.queueAction(cC, { actionId: "attack-cqc", target: a });
    return { a, b, c, cA, cB, cC, combat };
  }
  const defenseRolls = () => rollCalls.filter(r => r.rollType === "defense");

  it("one dodge declared: it defends the first attack only (full pool); the second is undefended", async () => {
    const { cA, combat } = await setup();
    await WodCombatManager.queueDefense(cA, "dodge");
    await WodCombatManager.resolveRound(combat);
    expect(defenseRolls().map(r => r.pool)).toEqual([4]);
  });

  it("two dodges (multiple actions): one per attack, each with its share of the pool", async () => {
    const { a, cA, combat } = await setup();
    await WodCombatManager.queueDefense(cA, "dodge");
    await WodCombatManager.queueDefense(cA, "dodge");
    expect(WodCombatManager.computeSplit(combat, a).allocation).toEqual([2, 2]);
    await WodCombatManager.resolveRound(combat);
    expect(defenseRolls().map(r => r.pool)).toEqual([2, 2]);
  });

  it("the player's own division applies to each dodge", async () => {
    const { a, cA, combat } = await setup();
    await WodCombatManager.queueDefense(cA, "dodge");
    await WodCombatManager.queueDefense(cA, "dodge");
    await WodCombatManager.setSplitAllocation(combat, a, [3, 1]);
    await WodCombatManager.resolveRound(combat);
    expect(defenseRolls().map(r => r.pool)).toEqual([3, 1]);
  });

  it("a dodge the defender doesn't use on the first attack is kept for the next one", async () => {
    const { cA, combat } = await setup();
    await WodCombatManager.queueDefense(cA, "dodge");
    promptSpy.mockResolvedValueOnce({ defend: false });
    await WodCombatManager.resolveRound(combat);
    expect(promptSpy).toHaveBeenCalledTimes(2);
    expect(defenseRolls().map(r => r.pool)).toEqual([4]);
  });

  it("Desperate Defense: full pool against every attack, −1 die per attack after the first", async () => {
    const { cA, combat } = await setup();
    const decl = await WodCombatManager.queueDefense(cA, "desperate-defense");
    expect(decl.error).toBeUndefined();
    await WodCombatManager.resolveRound(combat);
    const pools = defenseRolls().map(r => r.pool);
    expect(pools).toHaveLength(2);
    expect(pools[1]).toBe(pools[0] - 1);
  });
});

describe("R09 validation: the lowest pool must cover 1 die per action", () => {
  // A: Dex 3 + Brawl 2 = 5 to punch, Dex 3 + Athletics 1 = 4 to dodge
  async function setup() {
    const a = makeActor({ id: "a", name: "A" });
    const b = makeActor({ id: "b", name: "B" });
    const cA = makeCombatant(a, 9);
    const cB = makeCombatant(b, 3);
    const combat = makeCombat([cA, cB]);
    game.combat = combat;
    return { a, b, cA, cB, combat };
  }

  it("4 actions fit a lowest pool of 4; a 5th is refused", async () => {
    const { a, b, cA, combat } = await setup();
    for (let i = 0; i < 4; i++) {
      const r = i % 2 ? await WodCombatManager.queueDefense(cA, "dodge") : await WodCombatManager.queueAction(cA, { actionId: "attack-cqc", target: b });
      expect(r.error).toBeUndefined();
    }
    expect(WodCombatManager.computeSplit(combat, a).allocation).toEqual([1, 1, 1, 1]);
    const fifth = await WodCombatManager.queueAction(cA, { actionId: "attack-cqc", target: b });
    expect(fifth.error).toMatch(/lowest pool is 4/);
    expect(WodCombatManager.validateDeclaredActions(combat, a, 4)).toBeNull();
  });

  it("Time 3 (full pool) is not limited", async () => {
    const { a, b, cA } = await setup();
    await a.setFlag("wodsystem", "fullPoolMultipleActions", true);
    for (let i = 0; i < 5; i++) {
      const r = await WodCombatManager.queueAction(cA, { actionId: "attack-cqc", target: b });
      expect(r.error).toBeUndefined();
    }
  });

  it("end of declaration: the actions declared must match the number chosen", async () => {
    const { a, b, cA, combat } = await setup();
    await WodCombatManager.queueAction(cA, { actionId: "attack-cqc", target: b });
    expect(WodCombatManager.validateDeclaredActions(combat, a, 3)).toMatch(/chose 3 actions but declared 1/);
    await WodCombatManager.queueDefense(cA, "dodge");
    expect(WodCombatManager.validateDeclaredActions(combat, a, 3)).toMatch(/declared 2/);
    await WodCombatManager.queueDefense(cA, "dodge");
    expect(WodCombatManager.validateDeclaredActions(combat, a, 3)).toBeNull();
    expect(WodCombatManager.validateDeclaredActions(combat, a, 2)).toMatch(/1 fewer/);
  });

  it("the chosen division is what's rolled", async () => {
    const { a, b, cA, cB, combat } = await setup();
    await WodCombatManager.queueAction(cA, { actionId: "attack-cqc", target: b });
    await WodCombatManager.queueAction(cA, { actionId: "attack-cqc", target: b });
    await WodCombatManager.setSplitAllocation(combat, a, [3, 2]);
    await WodCombatManager.queueAction(cB, { actionId: "pass" });
    await WodCombatManager.resolveRound(combat);
    expect(rollCalls.filter(c => c.rollType === "attack").map(c => c.pool)).toEqual([3, 2]);
  });
});

describe("Round chain: a character who only defends has declared", () => {
  it("declarationStatus counts defenses; the review opens once everyone has declared", async () => {
    const a = makeActor({ id: "a", name: "A" });
    const b = makeActor({ id: "b", name: "B" });
    const cA = makeCombatant(a, 9);
    const cB = makeCombatant(b, 3);
    const combat = makeCombat([cA, cB]);
    game.combat = combat;

    await WodCombatManager.queueAction(cA, { actionId: "attack-cqc", target: b });
    expect(WodCombatManager.declarationStatus(combat)).toMatchObject({ declared: 1, active: 2, allDeclared: false });
    await WodCombatManager.queueDefense(cB, "dodge");
    expect(WodCombatManager.declarationStatus(combat)).toMatchObject({ declared: 2, allDeclared: true });

    // End Turn's auto-pass for a defense-only character doesn't cost them an action slot
    const pass = await WodCombatManager.queueAction(cB, { actionId: "pass" });
    expect(pass.error).toBeUndefined();
    expect(WodCombatManager.validateDeclaredActions(combat, b, 1)).toBeNull();
  });
});
