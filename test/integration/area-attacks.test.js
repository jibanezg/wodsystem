/**
 * STORY-13.7 — area attacks (M20 explosions), driven through queueAction / resolveRound.
 * User decisions 2026-12-11: automate M20; a miss still goes off where the GM puts it.
 */
import { WodCombatManager } from '../../module/combat/wod-combat-manager.js';
import { WodCombatActionRegistry } from '../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../module/combat/actions/register-actions.js';
import { WodDefenseTargetDialog } from '../../module/combat/ui/wod-defense-target-dialog.js';
import { DamageApplicator } from '../../module/combat/domain/damage-applicator.js';
import { blastSuccessesAt, blastRadiusYards } from '../../module/combat/domain/area-attack.js';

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


const launcher = { id: "gl", name: "Grenade Launcher", type: "weapon",
  system: { equipped: true, weapon_category: "ranged-military", damage: "6/L", difficulty: 6, range: "400", rate: 1, clip: "6", ammo: 6,
    features: [{ id: "area", params: { size: 3, power: 12 } }] } };

let applied;
beforeEach(() => {
  vi.clearAllMocks();
  rollCalls.length = 0;
  successesFor = { attack: 2, blast: 5, soak: 1 };
  const actions = new WodCombatActionRegistry();
  registerActions(actions);
  game.wod = { effects: { getModifiers: () => [], getOpponentModifiers: () => [] }, actions, combat: WodCombatManager,
    coreEffectsManager: { enableCoreEffect: vi.fn(), disableCoreEffect: vi.fn(), isCoreEffectEnabled: () => false } };
  vi.spyOn(WodDefenseTargetDialog, "prompt").mockResolvedValue({ defend: false });
  applied = [];
  vi.spyOn(DamageApplicator, "apply").mockImplementation(async (actor, n, type) => { applied.push([actor.id, n, type]); return { wasStunned: false }; });
});
afterEach(() => vi.restoreAllMocks());

// shooter far away; target at the centre; ally 5 yd from the target (inside 10 yd); bystander 12 yd (2 beyond)
function fight(weapon = launcher) {
  const shooter = makeActor("shooter", [weapon]);
  const target = makeActor("target");
  const ally = makeActor("ally");
  const bystander = makeActor("bystander");
  const cs = [makeCombatant(shooter, 9), makeCombatant(target, 5), makeCombatant(ally, 4), makeCombatant(bystander, 3)];
  const combat = makeCombat(cs);
  game.combat = combat;
  const yards = { "c-target": 0, "c-ally": 5, "c-bystander": 12, "c-shooter": 100 };
  vi.spyOn(WodCombatManager, "measureYards").mockImplementation((c, a, b) => {
    if (a?.id === "c-shooter" || b?.id === "c-shooter") return 100;
    return Math.abs((yards[a?.id] ?? 0) - (yards[b?.id] ?? 0)) || (a?.id === b?.id ? 0 : yards[b?.id]);
  });
  return { shooter, target, cs, combat };
}

describe("Area attacks — M20 explosions (STORY-13.7)", () => {
  it("falloff: full inside the Blast Area (10-ft increments), −1 success per yard beyond", () => {
    expect(blastRadiusYards(3)).toBe(10);
    expect(blastSuccessesAt(5, 0, { size: 3 })).toBe(5);
    expect(blastSuccessesAt(5, 10, { size: 3 })).toBe(5);
    expect(blastSuccessesAt(5, 12, { size: 3 })).toBe(3);
    expect(blastSuccessesAt(5, 30, { size: 3 })).toBe(0);
    expect(blastSuccessesAt(5, null, { size: 3 })).toBe(0);
  });

  it("a hit: one blast roll; everyone in reach takes it; nobody's dodge is used up", async () => {
    const { target, cs, combat } = fight();
    await WodCombatManager.queueDefense(cs[1], "dodge");
    const decl = await WodCombatManager.queueAction(cs[0], { actionId: "attack-ranged", target });
    expect(decl.isAoE).toBe(true);
    const round = await WodCombatManager.resolveRound(combat);
    const blast = rollCalls.filter(r => r.rollType === "blast");
    expect(blast).toHaveLength(1);
    expect(blast[0]).toMatchObject({ pool: 12, difficulty: 6 });
    // 5 successes (lethal: no armor, no soak — R07): target 5, ally 5 (inside), bystander 5−2 = 3; shooter out of reach
    expect(applied).toEqual(expect.arrayContaining([["target", 5, "L"], ["ally", 5, "L"], ["bystander", 3, "L"]]));
    expect(applied.find(a => a[0] === "shooter")).toBeUndefined();
    expect(rollCalls.some(r => r.rollType === "dodge" || r.rollType === "defense")).toBe(false);
    const res = round.resolutions.find(r => r.area);
    expect(res.areaVictims.map(v => v.name)).toEqual(["target", "ally", "bystander"]);
    expect(res.netDamage).toBe(5);
    expect(WodCombatManager.actorDefenses(target)).toHaveLength(0); // round cleared, but it was never consumed mid-round
  });

  it("concussion (bashing): each victim soaks with Stamina", async () => {
    const stun = structuredClone(launcher);
    stun.system.damage = "8/B";
    const { target, cs, combat } = fight(stun);
    await WodCombatManager.queueAction(cs[0], { actionId: "attack-ranged", target });
    await WodCombatManager.resolveRound(combat);
    expect(rollCalls.filter(r => r.rollType === "soak")).toHaveLength(3);
    expect(applied).toEqual(expect.arrayContaining([["target", 4, "B"], ["ally", 4, "B"], ["bystander", 2, "B"]]));
  });

  it("fire: the blast rolls at difficulty 4", async () => {
    const flamer = structuredClone(launcher);
    flamer.system.features = [{ id: "area", params: { size: 1, power: 6, fire: true } }];
    const { target, cs, combat } = fight(flamer);
    await WodCombatManager.queueAction(cs[0], { actionId: "attack-ranged", target });
    await WodCombatManager.resolveRound(combat);
    expect(rollCalls.find(r => r.rollType === "blast").difficulty).toBe(4);
  });

  it("a miss still goes off where the GM puts it", async () => {
    successesFor.attack = 0;
    const { target, cs, combat } = fight();
    const ask = vi.spyOn(WodCombatManager, "askStrayBlast").mockImplementation(async (cands) => cands.find(c => c.id === "c-bystander"));
    await WodCombatManager.queueAction(cs[0], { actionId: "attack-ranged", target });
    const round = await WodCombatManager.resolveRound(combat);
    expect(ask).toHaveBeenCalled();
    const res = round.resolutions.find(r => r.area);
    expect(res).toMatchObject({ stray: true, blastCenter: "bystander" });
    // centred on the bystander (12 yd from the target → target 2 beyond, ally 7 yd → inside)
    expect(applied).toEqual(expect.arrayContaining([["bystander", 5, "L"], ["ally", 5, "L"], ["target", 3, "L"]]));
  });

  it("a miss the GM puts away from everyone: no blast roll, no damage", async () => {
    successesFor.attack = 0;
    const { target, cs, combat } = fight();
    vi.spyOn(WodCombatManager, "askStrayBlast").mockResolvedValue(null);
    await WodCombatManager.queueAction(cs[0], { actionId: "attack-ranged", target });
    await WodCombatManager.resolveRound(combat);
    expect(rollCalls.some(r => r.rollType === "blast")).toBe(false);
    expect(applied).toEqual([]);
  });

  it("the round spends the launcher's round", async () => {
    const { shooter, target, cs, combat } = fight();
    await WodCombatManager.queueAction(cs[0], { actionId: "attack-ranged", target });
    await WodCombatManager.resolveRound(combat);
    expect(shooter.items.get("gl").system.ammo).toBe(5);
  });

  it("a weapon without an area feature is untouched (normal attack + damage roll)", async () => {
    const rifle = { ...structuredClone(launcher), system: { ...structuredClone(launcher.system), features: [] } };
    const { target, cs, combat } = fight(rifle);
    await WodCombatManager.queueAction(cs[0], { actionId: "attack-ranged", target });
    await WodCombatManager.resolveRound(combat);
    expect(rollCalls.some(r => r.rollType === "blast")).toBe(false);
    expect(rollCalls.some(r => r.rollType === "damage")).toBe(true);
  });
});
