/**
 * STORY-13.8 — ammunition: the round loaded in each clip, its properties at the shot; launchers
 * fire their loaded round; thrown explosives. Driven through queueAction / resolveRound.
 */
import { WodCombatManager } from '../../module/combat/wod-combat-manager.js';
import { WodCombatActionRegistry } from '../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../module/combat/actions/register-actions.js';
import { WodDefenseTargetDialog } from '../../module/combat/ui/wod-defense-target-dialog.js';
import { DamageApplicator } from '../../module/combat/domain/damage-applicator.js';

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


const pistol = { id: "pistol", name: "Pistol", type: "weapon",
  system: { equipped: true, weapon_category: "ranged-gun", damage: "4/L", difficulty: 6, range: "20", clip: "17", ammo: 17, spare_clips: "3" } };
const shotgun = { id: "shotgun", name: "Shotgun", type: "weapon",
  system: { equipped: true, weapon_category: "ranged-gun", damage: "8/L", difficulty: 6, range: "20", clip: "6", ammo: 6, spare_clips: "3", ammo_tags: ["shotgun"] } };
const m79 = { id: "m79", name: "M-79", type: "weapon",
  system: { equipped: true, weapon_category: "ranged-military", damage: "6/L", difficulty: 6, range: "400", clip: "1", ammo: 1, spare_clips: "4",
    features: [{ id: "launcher", params: { loads: "grenade", roundName: "Fragmentation grenade", size: 3, power: 12, fire: false, damageType: "L" } }] } };
const gear = (id, name, system) => ({ id, name, type: "gear", system: { quantity: 1, equipped: false, ...system } });
const teflon = gear("teflon", "Teflon Bullets", { subtype: "ammo", usable_in: [], armor_reduction: 1, damage_override: { rating: null, type: "L" } });
const rubber = gear("rubber", "Rubber Bullets", { subtype: "ammo", usable_in: [], damage_override: { rating: null, type: "B" } });
const incendiary = gear("incendiary", "Incendiary Rounds", { subtype: "ammo", usable_in: [], damage_override: { rating: 4, type: "A" } });
const flechettes = gear("flechettes", "Flechettes", { subtype: "ammo", usable_in: ["shotgun", "technocratic"], armor_reduction: 2, armor_old_double: true, damage_override: { rating: 7, type: "L" } });
const concussion = gear("concussion", "Concussion Grenade", { subtype: "explosive", round_of: "grenade", blast_area: 3, blast_power: 8, burn: false, damage_type: "B", quantity: 2 });
const throwable = (id, name, system, area) => gear(id, name, { subtype: "explosive", ...system, equipped: true,
  modes: [{ id: "throw", name: "Throw", weapon_category: "ranged-thrown", damage: system.damage_type, difficulty: 6, range: "-", rate: 1, clip: "-",
    features: [{ id: "area", params: area }, { id: "expends", params: {} }] }] });
const frag = throwable("frag", "Fragmentation Grenade", { blast_area: 3, blast_power: 12, damage_type: "L", quantity: 2 }, { size: 3, power: 12 });
const gas = throwable("gas", "Toxic Gas Grenade", { blast_area: 4, blast_power: 0, damage_type: "L", quantity: 1 }, { size: 4, power: 0 });
const armor = (id, rating, extra = {}) => ({ id, name: id, type: "armor", system: { equipped: true, rating, penalty: 0, soaks_lethal: true, ...extra } });

let applied;
beforeEach(() => {
  vi.clearAllMocks();
  rollCalls.length = 0;
  successesFor = { attack: 1, damage: 3, soak: 0, blast: 4 };
  const actions = new WodCombatActionRegistry();
  registerActions(actions);
  game.wod = { effects: { getModifiers: () => [], getOpponentModifiers: () => [] }, actions, combat: WodCombatManager,
    coreEffectsManager: { enableCoreEffect: vi.fn(), disableCoreEffect: vi.fn(), isCoreEffectEnabled: () => false } };
  vi.spyOn(WodDefenseTargetDialog, "prompt").mockResolvedValue({ defend: false });
  // the shooter stands well clear of any blast
  vi.spyOn(WodCombatManager, "measureYards").mockImplementation((c, a, b) => (a?.id === "c-shooter" || b?.id === "c-shooter" ? 30 : 0));
  applied = [];
  vi.spyOn(DamageApplicator, "apply").mockImplementation(async (actor, n, type) => { applied.push([actor.id, n, type]); return { wasStunned: false }; });
});
afterEach(() => vi.restoreAllMocks());

function setup(shooterItems, targetItems = []) {
  const shooter = makeActor("shooter", structuredClone(shooterItems));
  const target = makeActor("target", structuredClone(targetItems));
  const cS = makeCombatant(shooter, 9);
  const cT = makeCombatant(target, 2);
  const combat = makeCombat([cS, cT]);
  game.combat = combat;
  return { shooter, target, cS, cT, combat };
}
async function round(combat, cS, context) {
  const decl = await WodCombatManager.queueAction(cS, context);
  if (decl?.error) return { decl };
  return { decl, result: await WodCombatManager.resolveRound(combat) };
}
// Reload with a round, then (next round) fire at the target
async function loadAndFire(f, ammoId, weaponKey) {
  const r1 = await round(f.combat, f.cS, { actionId: "reload", weaponKey, ammoId });
  expect(r1.decl.error).toBeUndefined();
  rollCalls.length = 0;
  return round(f.combat, f.cS, { actionId: "attack-ranged", target: f.target, weaponKey });
}

describe("Ammunition (STORY-13.8)", () => {
  it("reload records the round in the clip; a full gun swaps its clip for the new round", async () => {
    const f = setup([pistol, teflon]);
    await loadAndFire(f, "teflon", "pistol");
    expect(f.shooter.items.get("pistol").system.loaded_ammo).toBe("teflon");
    expect(f.shooter.items.get("pistol").system.ammo).toBe(16); // full clip in (17), one fired
  });

  it("Rubber: the gun's damage, bashing", async () => {
    const f = setup([pistol, rubber]);
    await loadAndFire(f, "rubber", "pistol");
    expect(rollCalls.find(r => r.rollType === "damage").pool).toBe(4 + 1);
    expect(applied[0]).toEqual(["target", 3, "B"]);
  });

  it("Incendiary: 4/A replaces the gun's damage", async () => {
    const f = setup([shotgun, incendiary]);
    await loadAndFire(f, "incendiary", "shotgun");
    expect(rollCalls.find(r => r.rollType === "damage").pool).toBe(4 + 1);
    expect(applied[0][2]).toBe("A");
  });

  it("Teflon: the target's armor counts 1 less in the soak", async () => {
    const f = setup([pistol, teflon], [armor("kevlar", 3)]);
    await loadAndFire(f, "teflon", "pistol");
    expect(rollCalls.find(r => r.rollType === "soak").pool).toBe(3 + 2); // Stamina 3 + kevlar 3 − 1
  });

  it("Flechettes: modern armor −2; old-style thick armor counts double", async () => {
    let f = setup([shotgun, flechettes], [armor("kevlar", 3)]);
    await loadAndFire(f, "flechettes", "shotgun");
    expect(rollCalls.find(r => r.rollType === "soak").pool).toBe(3 + 1);
    expect(rollCalls.find(r => r.rollType === "damage").pool).toBe(7 + 1);
    rollCalls.length = 0;
    f = setup([shotgun, flechettes], [armor("chainmail", 4, { old_style: true })]);
    await loadAndFire(f, "flechettes", "shotgun");
    expect(rollCalls.find(r => r.rollType === "soak").pool).toBe(3 + 8);
  });

  it("ammo the gun can't take is refused (Flechettes in a pistol)", async () => {
    const f = setup([pistol, flechettes]);
    f.shooter.items.get("pistol").system.ammo = 3;
    const { decl } = await round(f.combat, f.cS, { actionId: "reload", weaponKey: "pistol", ammoId: "flechettes" });
    expect(decl.error).toMatch(/can't load/);
  });

  it("standard reload: no round recorded, the gun's own damage", async () => {
    const f = setup([pistol, rubber]);
    f.shooter.items.get("pistol").system.ammo = 3;
    await loadAndFire(f, null, "pistol");
    expect(f.shooter.items.get("pistol").system.loaded_ammo).toBeNull();
    expect(applied[0][2]).toBe("L");
  });
});

describe("Launchers fire their loaded round (STORY-13.8)", () => {
  it("nothing special loaded: the standard round (Fragmentation, 12 dice)", async () => {
    const f = setup([m79]);
    await round(f.combat, f.cS, { actionId: "attack-ranged", target: f.target, weaponKey: "m79" });
    const blast = rollCalls.find(r => r.rollType === "blast");
    expect(blast).toMatchObject({ pool: 12, difficulty: 6 });
    expect(applied[0]).toEqual(["target", 4, "L"]);
    expect(f.shooter.items.get("m79").system.ammo).toBe(0);
  });

  it("loaded with a Concussion grenade: its blast (8 dice, bashing)", async () => {
    const f = setup([m79, concussion]);
    await loadAndFire(f, "concussion", "m79");
    expect(rollCalls.find(r => r.rollType === "blast").pool).toBe(8);
    expect(applied.find(a => a[0] === "target")[2]).toBe("B");
  });

  it("bullets aren't launcher rounds", async () => {
    const f = setup([m79, teflon]);
    f.shooter.items.get("m79").system.ammo = 0;
    const { decl } = await round(f.combat, f.cS, { actionId: "reload", weaponKey: "m79", ammoId: "teflon" });
    expect(decl.error).toMatch(/can't load/);
  });
});

describe("Thrown explosives (STORY-13.8)", () => {
  it("a grenade is thrown as an area attack (Dexterity + Athletics) and used up", async () => {
    const f = setup([frag]);
    await round(f.combat, f.cS, { actionId: "attack-ranged", target: f.target, weaponKey: "frag:throw" });
    expect(rollCalls.find(r => r.rollType === "attack").pool).toBe(3 + 1);
    expect(rollCalls.find(r => r.rollType === "blast").pool).toBe(12);
    expect(f.shooter.items.get("frag").system.quantity).toBe(1);
  });

  it("none left: no throw", async () => {
    const f = setup([{ ...frag, system: { ...frag.system, quantity: 0 } }]);
    const { result } = await round(f.combat, f.cS, { actionId: "attack-ranged", target: f.target, weaponKey: "frag:throw" });
    expect(result.resolutions[0].skipped).toBe(true);
    expect(result.resolutions[0].skipReason).toMatch(/No Fragmentation Grenade left/);
  });

  it("a gas grenade goes off with no blast roll (its toxin is 13-9)", async () => {
    const f = setup([gas]);
    const { result } = await round(f.combat, f.cS, { actionId: "attack-ranged", target: f.target, weaponKey: "gas:throw" });
    expect(rollCalls.some(r => r.rollType === "blast")).toBe(false);
    expect(applied).toEqual([]);
    expect(result.resolutions[0]).toMatchObject({ area: true, blastCenter: "target" });
  });
});
