/**
 * Code review of Epic 13, group 2 — stories 13-6 (item modes) and 13-7 (features, reload, area
 * attacks), 2026-12-12. User decisions: 1a every area is a burst (no shape / "keeps burning"
 * settings), 2a old AoE resolver deleted, 3a defeated combatants aren't caught by blasts.
 * Driven through queueAction / resolveRound, like the palette and the tracker.
 */
import { WodCombatManager } from '../../module/combat/wod-combat-manager.js';
import { WodCombatActionRegistry } from '../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../module/combat/actions/register-actions.js';
import { WodDefenseTargetDialog } from '../../module/combat/ui/wod-defense-target-dialog.js';
import { DamageApplicator } from '../../module/combat/domain/damage-applicator.js';
import { CombatConditionApplicator } from '../../module/combat/domain/combat-condition-applicator.js';
import { CombatNarrator } from '../../module/combat/narrator/combat-narrator.js';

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

function makeActor(id, items = [], { effects = [], abilities = {} } = {}) {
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
    id, name: id, type: "Mortal",
    system: {
      attributes: { strength: 2, dexterity: 3, stamina: 3, wits: 2, perception: 2 },
      abilities: { brawl: 2, melee: 1, firearms: 2, athletics: 1, archery: 0, ...abilities },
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
const makeCombatant = (actor, init, extra = {}) => ({ id: `c-${actor.id}`, actor, name: actor.name, initiative: init, flags: { wodsystem: {} },
  getFlag: () => null, setFlag: async () => {}, unsetFlag: async () => {}, ...extra });
function makeCombat(combatants) {
  const m = new Map(combatants.map(c => [c.id, c]));
  return { id: "combat", round: 1, combatants: { get: (id) => m.get(id), find: (fn) => combatants.find(fn), forEach: (fn) => combatants.forEach(fn), some: (fn) => combatants.some(fn) },
    getFlag: () => null, setFlag: async () => {}, unsetFlag: async () => {}, system: {} };
}

const gun = (id, extra = {}) => ({ id, name: id, type: "weapon",
  system: { equipped: true, weapon_category: "ranged-gun", damage: "4/L", difficulty: 6, range: "50", rate: 1, clip: "10", ammo: 10, ...extra } });
const launcher = (features = [{ id: "area", params: { size: 3, power: 12 } }], extra = {}) => ({ id: "gl", name: "Launcher", type: "weapon",
  system: { equipped: true, weapon_category: "ranged-military", damage: "6/L", difficulty: 6, range: "400", rate: 1, clip: "6", ammo: 6, features, ...extra } });

let applied, enabled;
beforeEach(() => {
  vi.clearAllMocks();
  rollCalls.length = 0;
  successesFor = { attack: 2, blast: 5, soak: 0 };
  const actions = new WodCombatActionRegistry();
  registerActions(actions);
  enabled = new Set(); // "actorId:status" — a core-effects manager that remembers
  game.wod = { effects: { getModifiers: () => [], getOpponentModifiers: () => [] }, actions, combat: WodCombatManager,
    coreEffectsManager: {
      enableCoreEffect: vi.fn(async (actor, id) => { enabled.add(`${actor.id}:${id}`); }),
      disableCoreEffect: vi.fn(),
      isCoreEffectEnabled: (actor, id) => enabled.has(`${actor.id}:${id}`),
      dropCoreEffectSource: vi.fn(),
    } };
  vi.spyOn(WodDefenseTargetDialog, "prompt").mockResolvedValue({ defend: false });
  applied = [];
  vi.spyOn(DamageApplicator, "apply").mockImplementation(async (actor, n, type) => { applied.push([actor.id, n, type]); return { wasStunned: false }; });
});
afterEach(() => { vi.restoreAllMocks(); delete game.user; });

// shooter far away; target at the centre; ally 5 yd from it (inside a size-3 area = 10 yd); bystander 12 yd
function fight(weapon, { targetInCombat = true, allyExtra = {}, shooterOpts = {}, extraItems = [] } = {}) {
  const shooter = makeActor("shooter", [weapon, ...extraItems].filter(Boolean), shooterOpts);
  const target = makeActor("target");
  const ally = makeActor("ally");
  const bystander = makeActor("bystander");
  const cs = [makeCombatant(shooter, 9), ...(targetInCombat ? [makeCombatant(target, 5)] : []), makeCombatant(ally, 4, allyExtra), makeCombatant(bystander, 3)];
  const combat = makeCombat(cs);
  game.combat = combat;
  const at = { target: 0, ally: 5, bystander: 12 };
  const where = (c) => at[c?.actor?.id] ?? null;
  vi.spyOn(WodCombatManager, "measureYards").mockImplementation((_c, a, b) => {
    if (a?.actor?.id === "shooter" || b?.actor?.id === "shooter") return 30; // in range, outside every blast
    return Math.abs((where(a) ?? 0) - (where(b) ?? 0));
  });
  return { shooter, target, cs, combat, cS: cs[0] };
}
const declareAndResolve = async ({ cS, target, combat }, context = {}, opts = {}) => {
  const decl = await WodCombatManager.queueAction(cS, { actionId: "attack-ranged", target, fireMode: "single", ...context });
  const round = await WodCombatManager.resolveRound(combat, opts);
  return { decl, round };
};

describe("Review fixes — area attacks", () => {
  it("a gas grenade (no blast dice) puts its status on everyone inside the area, and nobody else", async () => {
    const gas = launcher([{ id: "area", params: { size: 3, power: 0 } }, { id: "causesStatus", params: { status: "gassed", duration: 2 } }]);
    const f = fight(gas);
    const { round } = await declareAndResolve(f);
    expect(rollCalls.some(r => r.rollType === "blast")).toBe(false);
    expect(applied).toEqual([]);
    expect([...enabled].sort()).toEqual(["ally:gassed", "target:gassed"]);
    expect(round.resolutions.find(r => r.area).areaVictims.map(v => v.name)).toEqual(["target", "ally"]);
  });

  it("a status's '1 turn per success' follows the blast levels that reached each victim", async () => {
    const frag = launcher([{ id: "area", params: { size: 3, power: 12 } }, { id: "causesStatus", params: { status: "deafened", perSuccess: true } }]);
    const f = fight(frag);
    await declareAndResolve(f);
    const timer = (id) => f.combat.combatants.get(`c-${id}`).actor.getFlag("wodsystem", "itemStatusTimers")[0].untilRound;
    expect(timer("target")).toBe(1 + 5);
    expect(timer("bystander")).toBe(1 + 3); // 12 yd: 2 beyond the area → 3 of the 5
  });

  it("a target who isn't in the combat tracker is still hit by the blast aimed at them (single action)", async () => {
    // The round always targets combatants; resolving one action directly can aim at any actor
    const f = fight(launcher(), { targetInCombat: false });
    await WodCombatManager.resolveAction(f.cS, { actionId: "attack-ranged", target: f.target, fireMode: "single", isAoE: true, fromRound: true });
    expect(applied).toEqual(expect.arrayContaining([["target", 5, "L"], ["ally", 5, "L"]]));
  });

  it("falloff 0: nobody outside the area is hit (not everyone on the map)", async () => {
    const f = fight(launcher([{ id: "area", params: { size: 3, power: 12, falloff: 0 } }]));
    await declareAndResolve(f);
    expect(applied.map(a => a[0]).sort()).toEqual(["ally", "target"]);
  });

  it("decision 3a: a defeated combatant isn't caught, nor offered as where a miss lands", async () => {
    successesFor.attack = 0;
    const f = fight(launcher(), { allyExtra: { defeated: true } });
    let offered = null;
    vi.spyOn(WodCombatManager, "askStrayBlast").mockImplementation(async (cands, aimedAt) => { offered = cands.map(c => c.name); return aimedAt; });
    await declareAndResolve(f);
    expect(offered).not.toContain("ally");
    expect(applied.map(a => a[0])).not.toContain("ally");
  });

  it("the GM's approved damage and soak adjustments count on a blast", async () => {
    game.user = { isGM: true };
    const f = fight(launcher([{ id: "area", params: { size: 3, power: 8 } }], { damage: "8/B" }));
    await declareAndResolve(f, { rollAdjustments: [
      { roll: "damage", side: "self", dice: 2, reason: "GM" },
      { roll: "soak", side: "target", dice: 1, reason: "GM" },
    ] });
    expect(rollCalls.find(r => r.rollType === "blast").pool).toBe(10);
    const soaks = rollCalls.filter(r => r.rollType === "soak").map(r => [r.actor.id, r.pool]);
    expect(soaks).toEqual(expect.arrayContaining([["target", 3 + 1], ["ally", 3]]));
  });

  it("someone else the blast stuns gets Stunned, and the round summary says so", async () => {
    DamageApplicator.apply.mockImplementation(async (actor, n, type) => { applied.push([actor.id, n, type]); return { wasStunned: actor.id === "ally" }; });
    const fromResult = vi.spyOn(CombatConditionApplicator, "applyFromResult");
    const f = fight(launcher());
    const { round } = await declareAndResolve(f);
    expect(fromResult.mock.calls.some(([actor]) => actor.id === "ally")).toBe(true);
    await CombatNarrator.reportRound(round, f.combat);
    const html = ChatMessage.create.mock.calls.map(c => c[0]).find(m => m.flags?.wodsystem?.roundSummary).content;
    expect(html).toContain("ally: Stunned!");
  });

  it("the stray-blast question (DialogV2) leaves out the defeated; closing it lands the blast where it was aimed", async () => {
    const target = { id: "c-t", name: "T", actor: { name: "T" } };
    const down = { id: "c-d", name: "D", actor: { name: "D" }, defeated: true };
    const other = { id: "c-o", name: "O", actor: { name: "O" } };
    let content = "";
    foundry.applications.api.DialogV2 = { wait: vi.fn(async (cfg) => { content = cfg.content; return "c-o"; }) };
    try {
      expect(await WodCombatManager.askStrayBlast([target, down, other], target)).toBe(other);
      expect(content).not.toContain(">D<");
      foundry.applications.api.DialogV2.wait.mockResolvedValue(null);
      expect(await WodCombatManager.askStrayBlast([target, other], target)).toBe(target);
      foundry.applications.api.DialogV2.wait.mockResolvedValue("");
      expect(await WodCombatManager.askStrayBlast([target, other], target)).toBeNull(); // "nowhere near anyone"
    } finally {
      delete foundry.applications.api.DialogV2;
    }
  });
});

describe("Review fixes — weapon choice, reload, ammo", () => {
  it("a weapon unequipped between declaring and resolving: the action fails, the other gun isn't used", async () => {
    const f = fight(gun("pistol"), { extraItems: [gun("rifle", { ammo: 5 })] });
    await WodCombatManager.queueAction(f.cS, { actionId: "attack-ranged", target: f.target, fireMode: "single", weaponKey: "pistol" });
    f.shooter.items.get("pistol").system.equipped = false;
    const round = await WodCombatManager.resolveRound(f.combat);
    expect(rollCalls.some(r => r.rollType === "attack")).toBe(false);
    expect(f.shooter.items.get("rifle").system.ammo).toBe(5);
    expect(JSON.stringify(round.resolutions)).toMatch(/isn't equipped any more/);
  });

  it("reloading gun A doesn't let an empty gun B be declared; gun A can", async () => {
    const f = fight(gun("pistol", { ammo: 0, spare_clips: "2" }), { extraItems: [gun("rifle", { ammo: 0 })] });
    expect((await WodCombatManager.queueAction(f.cS, { actionId: "reload", weaponKey: "pistol" })).error).toBeUndefined();
    const b = await WodCombatManager.queueAction(f.cS, { actionId: "attack-ranged", target: f.target, fireMode: "single", weaponKey: "rifle" });
    expect(b.error).toMatch(/rifle is empty/);
    const a = await WodCombatManager.queueAction(f.cS, { actionId: "attack-ranged", target: f.target, fireMode: "single", weaponKey: "pistol" });
    expect(a.error).toBeUndefined();
  });

  it("a declared reload doesn't let a grappled character shoot", async () => {
    const f = fight(gun("pistol", { ammo: 0, spare_clips: "2" }));
    await WodCombatManager.queueAction(f.cS, { actionId: "reload", weaponKey: "pistol" });
    f.shooter.effects.push({ flags: { wodsystem: { isGrappled: true } } });
    const shot = await WodCombatManager.queueAction(f.cS, { actionId: "attack-ranged", target: f.target, fireMode: "single", weaponKey: "pistol" });
    expect(shot.error).toMatch(/not valid/);
  });

  it("a thrown weapon with no quantity isn't used up; one with a quantity is", async () => {
    const knife = { id: "knife", name: "Throwing knife", type: "weapon",
      system: { equipped: true, weapon_category: "ranged-thrown", damage: "Str+1/L", difficulty: 6, range: "40", clip: "-", features: [{ id: "expends", params: {} }] } };
    let f = fight(knife);
    const { round } = await declareAndResolve(f);
    expect(round.resolutions.find(r => r.error)).toBeUndefined();
    expect(f.shooter.items.get("knife").update).not.toHaveBeenCalled();

    f = fight({ ...knife, system: { ...knife.system, quantity: 1 } });
    await declareAndResolve(f);
    expect(f.shooter.items.get("knife").system.quantity).toBe(0);
  });

  it("a bow left at CLP '-' holds one arrow: it's empty after a shot; a crossbow at '-' reloads for the whole turn", async () => {
    const bow = { id: "bow", name: "Bow", type: "weapon",
      system: { equipped: true, weapon_category: "ranged-bow", damage: "Str+2/L", difficulty: 6, range: "60", clip: "-", spare_clips: "5" } };
    const f = fight(bow);
    await declareAndResolve(f);
    expect(f.shooter.items.get("bow").system.ammo).toBe(0);
    const again = await WodCombatManager.queueAction(f.cS, { actionId: "attack-ranged", target: f.target, fireMode: "single" });
    expect(again.error).toBeTruthy();

    const xbow = fight({ ...bow, id: "xb", name: "Crossbow", system: { ...bow.system, crossbow: true, ammo: 0 } });
    const reload = await WodCombatManager.queueAction(xbow.cS, { actionId: "reload", weaponKey: "xb" });
    expect(reload.fullTurn).toBe(true);
  });

  it("bullet by bullet: SPARE counts loose rounds — none, no reload; some, that many go in", async () => {
    const tube = (spare) => gun("tube", { clip: "5", ammo: 2, spare_clips: spare, features: [{ id: "reload", params: { kind: "bulletByBullet" } }] });
    let f = fight(tube("0"));
    expect((await WodCombatManager.queueAction(f.cS, { actionId: "reload", weaponKey: "tube" })).error).toBeTruthy();
    f = fight(tube("2"));
    await WodCombatManager.queueAction(f.cS, { actionId: "reload", weaponKey: "tube" });
    await WodCombatManager.resolveRound(f.combat);
    expect(f.shooter.items.get("tube").system).toMatchObject({ ammo: 4, spare_clips: 0 });
  });

  it("Archery 3+ quick shot with an explosive arrow uses up the arrow", async () => {
    const bow = { id: "bow", name: "Bow", type: "weapon",
      system: { equipped: true, weapon_category: "ranged-bow", damage: "Str+2/L", difficulty: 6, range: "60", clip: "1", ammo: 0, spare_clips: "3",
        features: [{ id: "area", params: { size: 1, power: 6 } }] } };
    const f = fight(bow, { shooterOpts: { abilities: { archery: 3 } } });
    await declareAndResolve(f);
    expect(rollCalls.some(r => r.rollType === "blast")).toBe(true);
    expect(f.shooter.items.get("bow").system.spare_clips).toBe(2);
  });

  it("a status hit twice in one round keeps the longer time (one timer)", async () => {
    const taser = gun("taser", { features: [
      { id: "causesStatus", params: { status: "immobilized", duration: 1 } },
      { id: "causesStatus", params: { status: "immobilized", duration: 3 } },
    ] });
    const f = fight(taser);
    await declareAndResolve(f);
    const timers = f.target.getFlag("wodsystem", "itemStatusTimers");
    expect(timers).toHaveLength(1);
    expect(timers[0].untilRound).toBe(1 + 3);
  });
});

describe("Review fixes — modes and features (13-6 / 13-7 test gaps)", () => {
  const bolan = { id: "bolan", name: "Bolan", type: "weapon",
    system: { equipped: true, weapon_category: "ranged-military", damage: "7/L", difficulty: 6, range: "150", rate: 3, clip: "50", ammo: 50,
      features: [{ id: "auto", params: {} }],
      profiles: [
        { id: "shotgun", name: "Auto-shotgun", damage: "8/L", range: "50", clip: "20", ammo: 20, auto_capable: true },
        { id: "grenade", name: "Grenade launcher", damage: "6/L", range: "400", rate: "1", clip: "6", ammo: 6, auto_capable: false,
          features: [{ id: "launcher", params: { loads: "grenade", size: 3, power: 12, damageType: "L" } }] },
      ] } };

  it("the Bolan's modes keep their own clips", async () => {
    const f = fight(bolan);
    await declareAndResolve(f, { weaponKey: "bolan:shotgun" });
    const sys = f.shooter.items.get("bolan").system;
    expect(sys.ammo).toBe(50);
    expect(sys.profiles.find(p => p.id === "shotgun").ammo).toBe(19);
    expect(sys.profiles.find(p => p.id === "grenade").ammo).toBe(6);
  });

  it("the Bolan's grenade launcher mode is an area attack", async () => {
    const f = fight(bolan);
    const { decl } = await declareAndResolve(f, { weaponKey: "bolan:grenade" });
    expect(decl.isAoE).toBe(true);
    expect(rollCalls.find(r => r.rollType === "blast")).toMatchObject({ pool: 12 });
    expect(f.shooter.items.get("bolan").system.profiles.find(p => p.id === "grenade").ammo).toBe(5);
  });

  it("full auto on the weapon doesn't pass to its grenade mode (as the AUTO tick doesn't)", async () => {
    const f = fight(bolan);
    const gl = await WodCombatManager.queueAction(f.cS, { actionId: "attack-ranged", target: f.target, fireMode: "autofire", weaponKey: "bolan:grenade" });
    expect(gl.error).toBeTruthy();
    const main = await WodCombatManager.queueAction(f.cS, { actionId: "attack-ranged", target: f.target, fireMode: "autofire", weaponKey: "bolan" });
    expect(main.error).toBeUndefined();
  });

  it("old profile data (profiles stored as an object, blank stats) still fires", async () => {
    const old = { id: "old", name: "Old rifle", type: "weapon",
      system: { equipped: true, weapon_category: "ranged-gun", damage: "5/L", difficulty: 6, range: "100", clip: "5", ammo: 5,
        profiles: { a: { id: "slug", name: "Slug", damage: "", clip: "3", ammo: 3 } } } };
    const f = fight(old);
    await declareAndResolve(f, { weaponKey: "old:slug" });
    expect(rollCalls.find(r => r.rollType === "damage").pool).toBe(5 + 2); // the rifle's 5 + 2 successes
    expect(f.shooter.items.get("old").system.profiles).toEqual([expect.objectContaining({ id: "slug", ammo: 2 })]);
  });

  it("a crossbow mode on a multi-mode item reloads for the whole turn", async () => {
    const gadget = { id: "gadget", name: "Gadget", type: "weapon",
      system: { ...gun("x").system, modes: [{ id: "xb", name: "Crossbow", weapon_category: "ranged-bow", clip: "1", ammo: 0, spare_clips: "4",
        features: [{ id: "reload", params: { kind: "crossbow" } }] }] } };
    const f = fight(gadget);
    const decl = await WodCombatManager.queueAction(f.cS, { actionId: "reload", weaponKey: "gadget:xb" });
    expect(decl.fullTurn).toBe(true);
    await WodCombatManager.resolveRound(f.combat);
    expect(f.shooter.items.get("gadget").system.modes[0]).toMatchObject({ ammo: 1, spare_clips: 3 });
  });

  it("a 'grips' feature makes a weapon two-handed; a 'shield' feature on any item is a shield", async () => {
    const maul = { id: "maul", name: "Maul", type: "weapon",
      system: { equipped: true, weapon_category: "melee-club", damage: "Str+3/B", difficulty: 6, features: [{ id: "grips", params: { twoHanded: true } }] } };
    const buckler = { id: "buckler", name: "Buckler gauntlet", type: "gear", system: { equipped: true, features: [{ id: "shield", params: { rating: 1 } }] } };
    const f = fight(maul, { extraItems: [buckler] });
    const decl = await WodCombatManager.queueAction(f.cS, { actionId: "attack-melee", target: f.target, weaponKey: "maul" });
    expect(decl.error).toMatch(/needs both hands, and Buckler gauntlet/);
  });
});
