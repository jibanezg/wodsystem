/**
 * Code review of Epic 13, group 3 — stories 13-8 (ammunition) and 13-9 (item effects), 2026-12-12.
 * User decisions: (1) every shot counts its rounds in the clip (single 1, burst 3, full auto /
 * strafing the clip), special rounds or not; a launcher's grenade / rocket item is used up, one
 * per round fired; (2) flamethrower 3/A + On Fire (local data); (3) a blast is fire only when it
 * burns AND is aggravated (M20 "fire / napalm"); (4) Tear Gas Rounds cause Gassed (local data).
 * Driven through queueAction / resolveRound / resolveAction.
 */
import { WodCombatManager } from '../../module/combat/wod-combat-manager.js';
import { WodCombatActionRegistry } from '../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../module/combat/actions/register-actions.js';
import { WodDefenseTargetDialog } from '../../module/combat/ui/wod-defense-target-dialog.js';
import { DamageApplicator } from '../../module/combat/domain/damage-applicator.js';
import { CombatConditionApplicator } from '../../module/combat/domain/combat-condition-applicator.js';
import { CombatNarrator } from '../../module/combat/narrator/combat-narrator.js';
import { ManeuverRegistry } from '../../module/combat/domain/maneuver-registry.js';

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
    return { successes: successesFor[ctx.rollType] ?? 1, ones: 0, botch: false, dice: [] };
  }),
};

function makeActor(id, items = [], { effects = [], willpower = 5 } = {}) {
  const flags = { wodsystem: {} };
  const list = items.map(it => {
    const item = { ...structuredClone(it) };
    item.toObject = () => JSON.parse(JSON.stringify({ _id: item.id, name: item.name, type: item.type, system: item.system }));
    item.update = vi.fn(async (data) => {
      for (const [k, v] of Object.entries(data)) item.system[k.replace("system.", "")] = v;
    });
    return item;
  });
  list.get = (iid) => list.find(i => i.id === iid);
  return {
    id, name: id, type: "Mortal", uuid: `Actor.${id}`, ownership: {},
    system: {
      attributes: { strength: 2, dexterity: 3, stamina: 3, wits: 2, perception: 2 },
      abilities: { brawl: 2, melee: 1, firearms: 2, athletics: 1 },
      spheres: {}, arete: 0, combat: {},
      miscellaneous: { health: { levels: [], derived: { currentPenalty: 0, isIncapacitated: false } }, willpower: { permanent: willpower, temporary: 1 } },
    },
    items: list, effects,
    update: vi.fn(async () => {}),
    testUserPermission: () => true,
    getFlag: vi.fn((scope, key) => flags[scope]?.[key] ?? null),
    setFlag: vi.fn(async (scope, key, value) => { flags[scope] ??= {}; flags[scope][key] = value; }),
    unsetFlag: vi.fn(async (scope, key) => { delete flags[scope]?.[key]; }),
  };
}
const makeCombatant = (actor, init, extra = {}) => ({ id: `c-${actor.id}`, actor, name: actor.name, initiative: init, flags: { wodsystem: {} },
  getFlag: () => null, setFlag: async () => {}, unsetFlag: async () => {}, ...extra });
function makeCombat(combatants) {
  const m = new Map(combatants.map(c => [c.id, c]));
  const flags = {};
  return { id: "combat", round: 1, combatants: { get: (id) => m.get(id), find: (fn) => combatants.find(fn), forEach: (fn) => combatants.forEach(fn), some: (fn) => combatants.some(fn) },
    getFlag: (_s, k) => flags[k] ?? null, setFlag: async (_s, k, v) => { flags[k] = v; }, unsetFlag: async (_s, k) => { delete flags[k]; }, system: {} };
}

const gun = (extra = {}) => ({ id: "gun", name: "Rifle", type: "weapon",
  system: { equipped: true, weapon_category: "ranged-gun", damage: "5/L", difficulty: 6, range: "100", rate: 3, clip: "30", ammo: 30,
    auto_capable: true, spare_clips: "2", ...extra } });
const flechettes = { id: "flech", name: "Flechettes", type: "gear", system: { subtype: "ammo", usable_in: [], damage_override: { rating: 7, type: "L" }, armor_reduction: 2, quantity: 1 } };
const launcher = (extra = {}) => ({ id: "m79", name: "M-79", type: "weapon",
  system: { equipped: true, weapon_category: "ranged-military", damage: "6/L", difficulty: 6, range: "400", rate: 1, clip: "1", ammo: 1,
    features: [{ id: "launcher", params: { loads: "grenade", roundName: "Frag", size: 3, power: 12 } }], ...extra } });
const frag = (quantity = 2) => ({ id: "frag", name: "Frag grenade", type: "gear", system: { subtype: "explosive", round_of: "grenade", blast_area: 3, blast_power: 12, damage_type: "L", quantity } });

let enabled;
beforeEach(() => {
  vi.clearAllMocks();
  rollCalls.length = 0;
  successesFor = { attack: 2, blast: 4, damage: 2, soak: 0 };
  const actions = new WodCombatActionRegistry();
  registerActions(actions);
  const maneuvers = new ManeuverRegistry();
  ManeuverRegistry.registerDefaults?.(maneuvers);
  enabled = new Set();
  game.wod = { effects: { getModifiers: () => [], getOpponentModifiers: () => [] }, actions, combat: WodCombatManager,
    coreEffectsManager: {
      enableCoreEffect: vi.fn(async (actor, id) => { enabled.add(`${actor.id}:${id}`); }),
      disableCoreEffect: vi.fn(),
      isCoreEffectEnabled: (actor, id) => enabled.has(`${actor.id}:${id}`),
      dropCoreEffectSource: vi.fn(async (actor, id) => { enabled.delete(`${actor.id}:${id}`); }),
    } };
  vi.spyOn(WodDefenseTargetDialog, "prompt").mockResolvedValue({ defend: false });
  vi.spyOn(DamageApplicator, "apply").mockImplementation(async () => ({ wasStunned: false }));
});
afterEach(() => { vi.restoreAllMocks(); delete game.users; });

function fight(items, { targets = 1, targetOpts = {} } = {}) {
  const shooter = makeActor("shooter", items);
  const victims = Array.from({ length: targets }, (_, i) => makeActor(`t${i}`, [], targetOpts));
  const cS = makeCombatant(shooter, 9);
  const combat = makeCombat([cS, ...victims.map((v, i) => makeCombatant(v, 5 - i))]);
  game.combat = combat;
  // targets side by side, 1 yd apart; the shooter 20 yd off
  vi.spyOn(WodCombatManager, "measureYards").mockImplementation((_c, a, b) =>
    (a?.actor?.id === "shooter" || b?.actor?.id === "shooter" ? 20 : (a?.id === b?.id ? 0 : 3)));
  return { shooter, victims, cS, combat, target: victims[0] };
}
const shoot = async (f, context = {}) => {
  const decl = await WodCombatManager.queueAction(f.cS, { actionId: "attack-ranged", target: f.target, fireMode: "single", weaponKey: context.weaponKey ?? "gun", ...context });
  const round = await WodCombatManager.resolveRound(f.combat);
  return { decl, round };
};

describe("Decision 1 — every shot counts its rounds", () => {
  it.each([
    ["single", 30, 29],
    ["burst", 30, 27],
    ["autofire", 30, 0],
    ["autofire", 16, 0],
  ])("%s from %i rounds leaves %i", async (fireMode, loaded, left) => {
    const f = fight([gun({ ammo: loaded })]);
    await shoot(f, { fireMode });
    expect(f.shooter.items.get("gun").system.ammo).toBe(left);
  });

  it("strafing two targets empties the clip once", async () => {
    const f = fight([gun()], { targets: 2 });
    const decl = await WodCombatManager.queueAction(f.cS, { actionId: "attack-ranged", target: f.victims[0], strafeTargets: [f.victims[1]], fireMode: "strafe", weaponKey: "gun" });
    expect(decl.error).toBeUndefined();
    await WodCombatManager.resolveRound(f.combat);
    expect(f.shooter.items.get("gun").system.ammo).toBe(0);
    expect(f.shooter.items.get("gun").update).toHaveBeenCalledTimes(1);
  });

  it("special rounds count down the same way; the ammo item itself isn't used up", async () => {
    const f = fight([gun({ loaded_ammo: "flech" }), flechettes]);
    await shoot(f, { fireMode: "burst" });
    expect(f.shooter.items.get("gun").system.ammo).toBe(27);
    expect(f.shooter.items.get("flech").system.quantity).toBe(1);
  });

  it("a launcher uses one grenade item per round fired; none left, it won't fire", async () => {
    const f = fight([launcher({ loaded_ammo: "frag" }), frag(1)]);
    await shoot(f, { weaponKey: "m79" });
    expect(rollCalls.some(r => r.rollType === "blast")).toBe(true);
    expect(f.shooter.items.get("m79").system.ammo).toBe(0);
    expect(f.shooter.items.get("frag").system.quantity).toBe(0);

    const g = fight([launcher({ loaded_ammo: "frag" }), frag(0)]);
    const { round } = await shoot(g, { weaponKey: "m79" });
    expect(JSON.stringify(round.resolutions)).toMatch(/No Frag grenade left/);
  });

  it("a launcher whose loaded grenade was deleted doesn't fire its standard round", async () => {
    const f = fight([launcher({ loaded_ammo: "gone" })]);
    const { decl, round } = await shoot(f, { weaponKey: "m79" });
    expect(decl.isAoE).toBe(false);
    expect(rollCalls.some(r => r.rollType === "blast")).toBe(false);
    expect(JSON.stringify(round.resolutions)).toMatch(/isn't carried any more/);
  });

  it("a launcher with no blast set (size 0, power 0) is a plain shot, not an area attack", async () => {
    const f = fight([launcher({ features: [{ id: "launcher", params: { loads: "grenade", size: 0, power: 0 } }] })]);
    const { decl } = await shoot(f, { weaponKey: "m79" });
    expect(decl.isAoE).toBe(false);
  });

  it("an explosive round whose blast is an 'Area' feature is an area attack", async () => {
    const shell = { id: "shell", name: "Odd grenade", type: "gear", system: { subtype: "explosive", round_of: "grenade", damage_type: "L", quantity: 2,
      features: [{ id: "area", params: { size: 1, power: 5 } }] } };
    const f = fight([launcher({ loaded_ammo: "shell" }), shell]);
    const { decl } = await shoot(f, { weaponKey: "m79" });
    expect(decl.isAoE).toBe(true);
    expect(rollCalls.find(r => r.rollType === "blast").pool).toBe(5);
  });
});

describe("Reloading with other rounds", () => {
  it("a gun full of special rounds can switch back to standard; the full clip goes back with the spares", async () => {
    const f = fight([gun({ loaded_ammo: "flech", spare_clips: "2", spent_clips: 0 }), flechettes]);
    const decl = await WodCombatManager.queueAction(f.cS, { actionId: "reload", weaponKey: "gun", ammoId: null });
    expect(decl.error).toBeUndefined();
    await WodCombatManager.resolveRound(f.combat);
    expect(f.shooter.items.get("gun").system).toMatchObject({ ammo: 30, loaded_ammo: null, spare_clips: 2, spent_clips: 0 });
  });

  it("loose rounds of another kind: the old ones come out (back to SPARE) before the new go in", async () => {
    const tube = gun({ clip: "5", ammo: 2, spare_clips: "3", features: [{ id: "reload", params: { kind: "bulletByBullet" } }] });
    const f = fight([tube, flechettes]);
    await WodCombatManager.queueAction(f.cS, { actionId: "reload", weaponKey: "gun", ammoId: "flech" });
    await WodCombatManager.resolveRound(f.combat);
    expect(f.shooter.items.get("gun").system).toMatchObject({ ammo: 5, loaded_ammo: "flech", spare_clips: 0 });
  });

  it("special ammo with a blank quantity is offered (not counted)", async () => {
    const f = fight([gun({ ammo: 10 }), { ...flechettes, system: { ...flechettes.system, quantity: "" } }]);
    const decl = await WodCombatManager.queueAction(f.cS, { actionId: "reload", weaponKey: "gun", ammoId: "flech" });
    expect(decl.error).toBeUndefined();
  });

  it("a maneuver shot uses the round loaded by a reload earlier the same turn", async () => {
    const f = fight([gun({ ammo: 0, spare_clips: "2" }), flechettes]);
    await WodCombatManager.queueAction(f.cS, { actionId: "reload", weaponKey: "gun", ammoId: "flech" });
    const decl = await WodCombatManager.queueAction(f.cS, { actionId: "attack-ranged", target: f.target, weaponKey: "gun",
      maneuverId: "called-shot-test", pool: 5, difficulty: 7, weaponRating: 5 + 1, damageType: "L" });
    expect(decl.error).toBeUndefined();
    expect(decl.declaredDamageBase).toBe(5);
    await WodCombatManager.resolveRound(f.combat);
    // the maneuver's +1 kept, the gun's 5 replaced by the Flechettes' 7
    expect(rollCalls.find(r => r.rollType === "damage").pool).toBe(7 + 1 + 2);
  });
});

describe("Item effects", () => {
  const tearGasRounds = { id: "tg", name: "Tear Gas Rounds", type: "gear", system: { subtype: "ammo", usable_in: [], quantity: 1,
    damage_override: { rating: null, type: "B" }, area: { size: 2, sizeUnit: "m", power: 0, falloff: 0 },
    features: [{ id: "causesStatus", params: { status: "gassed", when: "hit", perSuccess: true } }] } };

  it("a round's own status lands (Tear Gas Rounds: Gassed); its 2 m cloud doesn't reach someone 3 yd off", async () => {
    const f = fight([gun({ loaded_ammo: "tg" }), tearGasRounds], { targets: 2 });
    const { decl } = await shoot(f);
    expect(decl.isAoE).toBe(true);
    expect([...enabled]).toEqual(["t0:gassed"]);
  });

  it("a launched gas grenade's status lands on everyone the cloud catches", async () => {
    const gas = { id: "gas", name: "Gas grenade", type: "gear", system: { subtype: "explosive", round_of: "grenade", blast_area: 1, quantity: 1,
      features: [{ id: "causesStatus", params: { status: "gassed", duration: 2 } }] } };
    const f = fight([launcher({ loaded_ammo: "gas" }), gas], { targets: 2 });
    await shoot(f, { weaponKey: "m79" });
    expect([...enabled].sort()).toEqual(["t0:gassed", "t1:gassed"]);
  });

  it("resisting with Willpower rolls the permanent rating", async () => {
    const taser = gun({ features: [{ id: "causesStatus", params: { status: "immobilized", resistAttribute: "willpower", resistDifficulty: 7 } }] });
    successesFor["resist-status"] = 1;
    const f = fight([taser], { targetOpts: { willpower: 6 } });
    const { round } = await shoot(f);
    expect(rollCalls.find(r => r.rollType === "resist-status")).toMatchObject({ pool: 6, difficulty: 7 });
    expect(enabled.has("t0:immobilized")).toBe(false);
    expect(JSON.stringify(round.resolutions)).toMatch(/"resisted":true/);
  });

  it("an attack passing through an unmaterialized spirit brings no status with it", async () => {
    const taser = gun({ features: [{ id: "causesStatus", params: { status: "immobilized" } }] });
    const f = fight([taser], { targetOpts: { effects: [{ flags: { wodsystem: { soaksWithWillpower: true } } }] } });
    await shoot(f);
    expect(enabled.has("t0:immobilized")).toBe(false);
  });

  it("lingering damage that stuns applies Stunned; a defeated character isn't burned further", async () => {
    const incendiary = { id: "inc", name: "Incendiary", type: "gear", system: { subtype: "ammo", usable_in: [], quantity: 1,
      damage_override: { rating: 4, type: "A" }, after_hit: { dice: 2, type: "A", turns: 3 } } };
    DamageApplicator.apply.mockImplementation(async () => ({ wasStunned: true }));
    const fromResult = vi.spyOn(CombatConditionApplicator, "applyFromResult");
    successesFor.lingering = 2;
    const f = fight([gun({ loaded_ammo: "inc" }), incendiary]);
    const { round } = await shoot(f);
    expect(round.tickResults?.some(t => t.actorId === "t0")).toBe(true);
    expect(fromResult.mock.calls.filter(([a]) => a.id === "t0").length).toBeGreaterThanOrEqual(2); // the hit, then the burn
    f.combat.combatants.get("c-t0").defeated = true;
    const before = DamageApplicator.apply.mock.calls.length;
    await WodCombatManager.resolveRound(f.combat);
    expect(DamageApplicator.apply.mock.calls.length).toBe(before);
    expect(f.target.getFlag("wodsystem", "lingeringDamage")).toEqual([]);
  });

  it("players see the end-of-round damage to their own character", async () => {
    const incendiary = { id: "inc", name: "Incendiary", type: "gear", system: { subtype: "ammo", usable_in: [], quantity: 1,
      damage_override: { rating: 4, type: "A" }, after_hit: { dice: 2, type: "A", turns: 1 } } };
    DamageApplicator.apply.mockImplementation(async () => ({ wasStunned: false }));
    const f = fight([gun({ loaded_ammo: "inc" }), incendiary]);
    f.target.ownership = { u1: 3 };
    game.users = { get: (id) => ({ id, isGM: false }), filter: () => [] };
    const { round } = await shoot(f);
    // keep only the end-of-round part: the player sees it even with no other entry about them
    round.resolutions = [];
    await CombatNarrator.reportRound(round, f.combat);
    const toPlayer = ChatMessage.create.mock.calls.map(c => c[0]).find(m => m.whisper?.[0] === "u1");
    expect(toPlayer?.content).toContain("End of round");
  });

  it("the combat ends: timed item statuses come off and lingering damage stops — outsiders too", async () => {
    const taser = gun({ features: [{ id: "causesStatus", params: { status: "immobilized", duration: 5 } }] });
    const f = fight([taser]);
    const outsider = makeActor("bystander");
    // single action at someone outside the tracker
    await WodCombatManager.resolveAction(f.cS, { actionId: "attack-ranged", target: outsider, fireMode: "single", weaponKey: "gun", fromRound: true });
    await shoot(f);
    expect([...enabled].sort()).toEqual(["bystander:immobilized", "t0:immobilized"]);
    globalThis.fromUuidSync = (ref) => (ref === outsider.uuid ? outsider : null);
    try {
      await WodCombatManager.endItemEffects(f.combat);
    } finally {
      delete globalThis.fromUuidSync;
    }
    expect([...enabled]).toEqual([]);
    expect(outsider.getFlag("wodsystem", "itemStatusTimers")).toEqual([]);
  });
});
