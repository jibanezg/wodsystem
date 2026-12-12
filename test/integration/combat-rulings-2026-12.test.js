/**
 * Table rulings of 2026-12-02, driven through resolveRound / queueAction where they touch combat:
 *  - R10 multiple opponents = the Surrounded effect only (attack + defense rolls); no hidden count
 *  - melee weapons: Strength on damage only; a plain Strike always available; +1 untrained
 *  - Drunken Style (R33)
 *  - revolvers: speed-loader = one action, loose rounds = the whole turn
 *  - point-blank: touching tokens, diagonals included
 */
import { WodCombatManager } from '../../module/combat/wod-combat-manager.js';
import { WodCombatActionRegistry } from '../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../module/combat/actions/register-actions.js';
import { ManeuverRegistry, registerManeuvers } from '../../module/combat/domain/maneuver-registry.js';
import { CombatSnapshot } from '../../module/combat/combat-snapshot.js';
import { WodActiveEffectProvider } from '../../module/effects/wod-active-effect-provider.js';
import { AttackMeleeAction } from '../../module/combat/actions/attack-melee-action.js';
import { reload, tokensTouch } from '../../module/combat/domain/ranged-weapon.js';
import { WodDefenseTargetDialog } from '../../module/combat/ui/wod-defense-target-dialog.js';

vi.mock('../../module/settings/wod-settings.js', () => ({
  WodSettings: {
    get swiftMode() { return false; },
    get cinematicDamage() { return false; },
    get defenseTimeout() { return 30; },
    get reverseDeclarationOrder() { return false; },
  },
}));

const rollCalls = [];
global.WodDicePool = {
  roll: vi.fn(async (ctx) => {
    rollCalls.push({ ...ctx });
    return { successes: 1, ones: 0, botch: false, dice: [], finalPool: ctx?.pool ?? 0, finalDifficulty: ctx?.difficulty ?? 6 };
  }),
};

function makeActor(overrides = {}) {
  const flags = { wodsystem: {} };
  const levels = Array.from({ length: 7 }, (_, i) => ({ index: i, name: `L${i}`, penalty: [0, -1, -1, -2, -2, -5, 0][i], damageType: null, marked: false }));
  return {
    id: overrides.id ?? "actor-1",
    name: overrides.name ?? "Actor",
    type: "Mortal",
    system: {
      attributes: { strength: 2, dexterity: 3, stamina: 3, wits: 2, perception: 3 },
      abilities: { brawl: 2, melee: overrides.melee ?? 1, firearms: 2, athletics: 1 },
      spheres: {}, arete: 0, combat: {},
      miscellaneous: {
        health: { maximum: 7, levels, derived: { currentPenalty: 0, totalDamage: 0, isIncapacitated: false, isDead: false } },
        willpower: { permanent: 5, temporary: 5 },
      },
    },
    items: [],
    effects: [],
    update: vi.fn(async () => {}),
    testUserPermission: vi.fn(() => true),
    getFlag: vi.fn((scope, key) => flags[scope]?.[key] ?? null),
    setFlag: vi.fn(async (scope, key, value) => { flags[scope] ??= {}; flags[scope][key] = value; }),
    unsetFlag: vi.fn(async (scope, key) => { delete flags[scope]?.[key]; }),
  };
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
function withItems(actor, list) {
  const items = list.map((it, i) => {
    const doc = { id: it.id ?? `item-${i}`, _id: it.id ?? `item-${i}`, type: it.type ?? "weapon", name: it.name ?? "Item", system: { ...it.system } };
    doc.update = vi.fn(async (data) => { for (const [k, v] of Object.entries(data)) doc.system[k.replace(/^system\./, "")] = v; });
    doc.toObject = () => ({ _id: doc.id, id: doc.id, type: doc.type, name: doc.name, system: { ...doc.system } });
    return doc;
  });
  items.get = (id) => items.find(x => x.id === id);
  actor.items = items;
  return items;
}

let maneuvers;
beforeEach(() => {
  vi.clearAllMocks();
  rollCalls.length = 0;
  const actions = new WodCombatActionRegistry();
  registerActions(actions);
  maneuvers = new ManeuverRegistry();
  registerManeuvers(maneuvers);
  game.wod = {
    effects: { getModifiers: vi.fn(() => []), getOpponentModifiers: vi.fn(() => []) },
    coreEffectsManager: { enableCoreEffect: vi.fn(async () => {}), disableCoreEffect: vi.fn(async () => {}), isCoreEffectEnabled: vi.fn(() => false) },
    actions, maneuvers, combat: WodCombatManager,
  };
});
afterEach(() => vi.restoreAllMocks());

describe("R10 is Surrounded only; Surrounded hits attack and defense, not soak", () => {
  it("being attacked by two people no longer adds a hidden penalty to your own attack", async () => {
    const a = makeActor({ id: "a", name: "A" }), b = makeActor({ id: "b", name: "B" }), c = makeActor({ id: "c", name: "C" });
    const cA = makeCombatant(a, 9), cB = makeCombatant(b, 5), cC = makeCombatant(c, 3);
    const combat = makeCombat([cA, cB, cC]);
    game.combat = combat;
    await WodCombatManager.queueAction(cA, { actionId: "attack-cqc", target: b });
    await WodCombatManager.queueAction(cB, { actionId: "attack-cqc", target: a });
    await WodCombatManager.queueAction(cC, { actionId: "attack-cqc", target: a });
    await WodCombatManager.resolveRound(combat);
    expect(rollCalls.find(r => r.rollType === "attack").difficulty).toBe(6); // was 7 from the count
  });

  it("the Surrounded effect only touches attack and defense rolls", () => {
    const provider = new WodActiveEffectProvider();
    const subject = { effects: [{ name: "Surrounded", disabled: false,
      flags: { wodsystem: { coreEffectId: "surrounded" } },
      changes: [{ key: "system.modifiers.difficulty", value: 3 }] }] };
    expect(provider.getModifiers(subject, { rollType: "attack" })).toHaveLength(1);
    expect(provider.getModifiers(subject, { rollType: "defense" })).toHaveLength(1);
    expect(provider.getModifiers(subject, { rollType: "soak" })).toHaveLength(0);
    expect(provider.getModifiers(subject, { rollType: "damage" })).toHaveLength(0);
  });
});

describe("Melee weapons", () => {
  const knife = { id: "knife", name: "Knife", type: "weapon",
    system: { equipped: true, weapon_category: "melee-blade", damage: "1/L", difficulty: 4 } };

  it("Strength goes on damage, never on the attack; the weapon's own difficulty is used", () => {
    const fighter = makeActor();
    withItems(fighter, [knife]);
    const ctx = AttackMeleeAction.buildAttackContext(CombatSnapshot.from(fighter), {});
    expect(ctx.pool).toBe(4);       // Dex 3 + Melee 1
    expect(ctx.damageBase).toBe(3); // Strength 2 + knife 1
    expect(ctx.difficulty).toBe(4); // knife
  });

  it("no Melee dots: a plain Strike is still offered, at +1 difficulty", () => {
    const untrained = makeActor({ melee: 0 });
    withItems(untrained, [knife]);
    const snap = CombatSnapshot.from(untrained);
    const offered = maneuvers.getAvailable("attack-melee", snap, { weaponDifficulty: 4 }).map(m => m.id);
    expect(offered).toContain("melee-strike");
    expect(maneuvers.compute("melee-strike", snap, { weaponDifficulty: 4 }).isStandardAttack).toBe(true);
    expect(AttackMeleeAction.buildAttackContext(snap, {}).difficulty).toBe(5); // 4 + 1 untrained
  });
});

describe("Drunken Style (R33)", () => {
  let settingsBackup;
  beforeEach(() => {
    settingsBackup = game.settings;
    game.settings = { get: vi.fn((scope, key) => key === "drunkenStyleEnabled") };
    vi.spyOn(WodDefenseTargetDialog, "prompt").mockResolvedValue({ defend: true });
  });
  afterEach(() => { game.settings = settingsBackup; });

  async function round(fighterInit) {
    const drunk = makeActor({ id: "d", name: "Drunk" });
    drunk.system.secondaryAbilities = { talents: [{ name: "Martial Arts", value: 3, specialties: ["Drunken Style"] }] };
    await drunk.setFlag("wodsystem", "drunkenStance", true);
    const foe = makeActor({ id: "f", name: "Foe" });
    const cD = makeCombatant(drunk, fighterInit), cF = makeCombatant(foe, 5);
    const combat = makeCombat([cD, cF]);
    game.combat = combat;
    await WodCombatManager.queueDefense(cF, "dodge");
    await WodCombatManager.queueAction(cD, { actionId: "attack-cqc", target: foe });
    await WodCombatManager.resolveRound(combat);
    return { attack: rollCalls.find(r => r.rollType === "attack"), defense: rollCalls.find(r => r.rollType === "defense") };
  }

  it("winning initiative: own attack +2, the dodge against it +3", async () => {
    const { attack, defense } = await round(9);
    expect(attack.difficulty).toBe(8);  // 6 + 2
    expect(defense.difficulty).toBe(8); // dodge vs hand-to-hand 5 + 3
  });

  it("losing initiative: no effect", async () => {
    const { attack } = await round(2);
    expect(attack.difficulty).toBe(6);
  });
});

describe("Revolvers", () => {
  const revolver = (sys) => ({ id: "rev", name: "Revolver", type: "weapon",
    system: { equipped: true, weapon_category: "ranged-gun", damage: "4/L", difficulty: 6, range: "12", rate: 3, clip: "6", revolver: true, ammo: 0, ...sys } });

  it("no speed-loader: the reload is the whole turn, nothing else can be declared", async () => {
    const shooter = makeActor({ id: "s" });
    withItems(shooter, [revolver({ spare_clips: "" })]);
    const target = makeActor({ id: "t" });
    const cS = makeCombatant(shooter);
    game.combat = makeCombat([cS, makeCombatant(target)]);
    const decl = await WodCombatManager.queueAction(cS, { actionId: "reload" });
    expect(decl.fullTurn).toBe(true);
    expect((await WodCombatManager.queueAction(cS, { actionId: "attack-cqc", target })).error).toBeTruthy();
    expect((await WodCombatManager.queueDefense(cS, "dodge")).error).toBeTruthy();
  });

  it("a speed-loader makes it one action and is used up", () => {
    expect(reload({ clip: "6", ammo: 0, revolver: true, spare_clips: "2" })).toEqual({ ammo: 6, spare_clips: 1, speedLoader: true, spent_clips: 1 });
    expect(reload({ clip: "6", ammo: 0, revolver: true, spare_clips: "0" })).toEqual({ ammo: 6, fullTurn: true });
  });
});

describe("Aiming and reloading (M20)", () => {
  const pistol = (sys) => ({ id: "gun", name: "Pistol", type: "weapon",
    system: { equipped: true, weapon_category: "ranged-gun", damage: "4/L", difficulty: 6, range: "20", rate: 3, clip: "12", ammo: 4, spare_clips: "2", ...sys } });
  function setup() {
    const shooter = makeActor({ id: "s" });
    withItems(shooter, [pistol()]);
    const target = makeActor({ id: "t" });
    const cS = makeCombatant(shooter, 9);
    const cT = makeCombatant(target, 2);
    const combat = makeCombat([cS, cT]);
    game.combat = combat;
    return { shooter, target, cS, cT, combat };
  }
  const aim = (cS, target) => WodCombatManager.queueAction(cS, {
    actionId: "attack-ranged", target, maneuverId: "aim", maneuverLabel: "Aim", isPreparation: true, fullTurn: true, pool: 0,
  });

  it("aiming is the whole turn: nothing can be declared after it, not even a defense", async () => {
    const { cS, target } = setup();
    const decl = await aim(cS, target);
    expect(decl.fullTurn).toBe(true);
    expect((await WodCombatManager.queueAction(cS, { actionId: "attack-ranged", target })).error).toMatch(/whole turn/);
    expect((await WodCombatManager.queueDefense(cS, "dodge")).error).toMatch(/whole turn/);
  });

  it("aiming can't be added to actions already declared", async () => {
    const { cS, target } = setup();
    await WodCombatManager.queueDefense(cS, "dodge");
    expect((await aim(cS, target)).error).toMatch(/whole turn/);
  });

  it("a clip goes in as one action; the gun still fires that turn at −2 dice", async () => {
    const { cS, cT, target, combat } = setup();
    await WodCombatManager.queueAction(cS, { actionId: "attack-ranged", target });
    await WodCombatManager.queueAction(cT, { actionId: "pass" });
    await WodCombatManager.resolveRound(combat);
    const fullPool = rollCalls.find(r => r.rollType === "attack").pool;

    rollCalls.length = 0;
    await WodCombatManager.clearRoundQueue(combat);
    const r = await WodCombatManager.queueAction(cS, { actionId: "reload" });
    expect(r.quickReload).toBe(true);
    await WodCombatManager.queueAction(cS, { actionId: "attack-ranged", target });
    await WodCombatManager.queueAction(cT, { actionId: "pass" });
    await WodCombatManager.resolveRound(combat);
    expect(rollCalls.find(r => r.rollType === "attack").pool).toBe(fullPool - 2);
  });

  it("the −2 applies only to a shot after the reload, with the same gun", () => {
    const reloadDecl = { id: "r", actionId: "reload", quickReload: true, weaponKey: "gun" };
    const shot = { id: "s", actionId: "attack-ranged", weaponKey: "gun" };
    const other = { id: "o", actionId: "attack-ranged", weaponKey: "other" };
    expect(WodCombatManager.reloadDicePenalty(shot, [reloadDecl, shot])).toBe(2);
    expect(WodCombatManager.reloadDicePenalty(shot, [shot, reloadDecl])).toBe(0);
    expect(WodCombatManager.reloadDicePenalty(other, [reloadDecl, other])).toBe(0);
  });
});

describe("Bows, crossbows and refilling clips (M20)", () => {
  const bow = (sys) => ({ id: "bow", name: "Long Bow", type: "weapon",
    system: { equipped: true, weapon_category: "ranged-bow", damage: "5/L", difficulty: 6, range: "120", rate: 1, clip: "1", ammo: 0, spare_clips: "10", two_handed: true, ...sys } });
  const gun = (sys) => ({ id: "gun", name: "Pistol", type: "weapon",
    system: { equipped: true, weapon_category: "ranged-gun", damage: "4/L", difficulty: 6, range: "20", rate: 3, clip: "12", ammo: 12, spare_clips: "1", spent_clips: 1, ...sys } });
  function setup(item, abilities = {}) {
    const shooter = makeActor({ id: "s" });
    Object.assign(shooter.system.abilities, abilities);
    const items = withItems(shooter, [item]);
    const target = makeActor({ id: "t" });
    const cS = makeCombatant(shooter, 9);
    const cT = makeCombatant(target, 2);
    const combat = makeCombat([cS, cT]);
    game.combat = combat;
    return { shooter, target, cS, cT, combat, weapon: items[0] };
  }

  it("bows roll Dexterity + Archery; without Archery, +2 difficulty", async () => {
    const { cS, cT, target, combat } = setup(bow({ ammo: 1 }), { archery: 2 });
    await WodCombatManager.queueAction(cS, { actionId: "attack-ranged", target });
    await WodCombatManager.queueAction(cT, { actionId: "pass" });
    await WodCombatManager.resolveRound(combat);
    expect(rollCalls.find(r => r.rollType === "attack").pool).toBe(5); // Dex 3 + Archery 2

    rollCalls.length = 0;
    const u = setup(bow({ ammo: 1 }), { archery: 0 });
    await WodCombatManager.queueAction(u.cS, { actionId: "attack-ranged", target: u.target });
    await WodCombatManager.queueAction(u.cT, { actionId: "pass" });
    await WodCombatManager.resolveRound(u.combat);
    expect(rollCalls.find(r => r.rollType === "attack").difficulty).toBe(8);
  });

  it("Archery under 3: nock and draw is one action, no dice lost; the shot follows in the same turn", async () => {
    const { cS, cT, target, combat, weapon } = setup(bow(), { archery: 2 });
    const nock = await WodCombatManager.queueAction(cS, { actionId: "reload" });
    expect(nock.nock).toBe(true);
    expect(nock.quickReload).toBeUndefined();
    await WodCombatManager.queueAction(cS, { actionId: "attack-ranged", target });
    await WodCombatManager.queueAction(cT, { actionId: "pass" });
    await WodCombatManager.resolveRound(combat);
    expect(rollCalls.find(r => r.rollType === "attack").pool).toBe(5);
    expect(weapon.system.spare_clips).toBe(9);
    expect(weapon.system.ammo).toBe(0);
  });

  it("Archery 3+: an un-nocked bow nocks, draws and looses as one action (an arrow from the quiver)", async () => {
    const { cS, cT, target, combat, weapon } = setup(bow(), { archery: 3 });
    const shot = await WodCombatManager.queueAction(cS, { actionId: "attack-ranged", target });
    expect(shot.error).toBeUndefined();
    await WodCombatManager.queueAction(cT, { actionId: "pass" });
    await WodCombatManager.resolveRound(combat);
    expect(rollCalls.some(r => r.rollType === "attack")).toBe(true);
    expect(weapon.system.spare_clips).toBe(9);
  });

  it("a crossbow takes the whole turn to ready, whatever the skill — unless Time 3", async () => {
    const { shooter, cS, target } = setup(bow({ name: "Crossbow", crossbow: true }), { archery: 5 });
    const ready = await WodCombatManager.queueAction(cS, { actionId: "reload" });
    expect(ready.fullTurn).toBe(true);
    expect((await WodCombatManager.queueAction(cS, { actionId: "attack-ranged", target })).error).toMatch(/whole turn/);

    const t = setup(bow({ crossbow: true }), { archery: 0 });
    await t.shooter.setFlag("wodsystem", "fullPoolMultipleActions", true);
    const quick = await WodCombatManager.queueAction(t.cS, { actionId: "reload" });
    expect(quick.fullTurn).toBeUndefined();
    void shooter;
  });

  it("a reload with a tracked spare leaves an empty clip", () => {
    expect(reload({ clip: "12", ammo: 0, spare_clips: "2", weapon_category: "ranged-gun" })).toEqual({ ammo: 12, spare_clips: 1, spent_clips: 1 });
  });

  it("refilling a spent clip: Dex + Firearms, difficulty 6, the whole turn; a success makes it a spare again", async () => {
    const { cS, cT, target, combat, weapon } = setup(gun());
    const refill = await WodCombatManager.queueAction(cS, { actionId: "refill-clip" });
    expect(refill.error).toBeUndefined();
    expect(refill.fullTurn).toBe(true);
    expect((await WodCombatManager.queueAction(cS, { actionId: "attack-ranged", target })).error).toMatch(/whole turn/);
    await WodCombatManager.queueAction(cT, { actionId: "pass" });
    await WodCombatManager.resolveRound(combat);
    const roll = rollCalls.find(r => r.rollType === "refill-clip");
    expect(roll.pool).toBe(5);       // Dex 3 + Firearms 2
    expect(roll.difficulty).toBe(6);
    expect(weapon.system.spare_clips).toBe(2);
    expect(weapon.system.spent_clips).toBe(0);
  });

  it("nothing to refill: refused", async () => {
    const { cS } = setup(gun({ spent_clips: 0 }));
    expect((await WodCombatManager.queueAction(cS, { actionId: "refill-clip" })).error).toBeTruthy();
    const u = setup(gun({ spare_clips: "" }));
    expect((await WodCombatManager.queueAction(u.cS, { actionId: "refill-clip" })).error).toBeTruthy();
  });
});

describe("Point-blank: touching tokens, diagonals included", () => {
  it("side, corner, a gap, a large token, another floor", () => {
    const at = (cx, cy, size = 1) => ({ x: cx * 100, y: cy * 100, w: size * 100, h: size * 100, elevation: 0 });
    expect(tokensTouch(at(0, 0), at(1, 0), 100)).toBe(true);
    expect(tokensTouch(at(0, 0), at(1, 1), 100)).toBe(true);
    expect(tokensTouch(at(0, 0), at(2, 0), 100)).toBe(false);
    expect(tokensTouch(at(0, 0, 2), at(2, 2), 100)).toBe(true);
    expect(tokensTouch(at(0, 0), { ...at(1, 0), elevation: 10 }, 100, 1.5)).toBe(false);
  });
});
