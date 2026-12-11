/**
 * Weapon choice, weapon profiles, strafing and effect-granted soak (2026-12-02).
 * Driven through queueAction / resolveRound, the same calls the palette makes.
 */
import { WodCombatManager } from '../../module/combat/wod-combat-manager.js';
import { WodCombatActionRegistry } from '../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../module/combat/actions/register-actions.js';
import { WodDefenseTargetDialog } from '../../module/combat/ui/wod-defense-target-dialog.js';
import { catalogEntryToItemData } from '../../module/items/equipment-catalog.js';

vi.mock('../../module/settings/wod-settings.js', () => ({
  WodSettings: {
    get swiftMode() { return false; },
    get cinematicDamage() { return false; },
    get defenseTimeout() { return 30; },
    get reverseDeclarationOrder() { return false; },
  },
}));

const rollCalls = [];
let attackSuccesses = 1;
global.WodDicePool = {
  roll: vi.fn(async (ctx) => {
    rollCalls.push({ ...ctx });
    return { successes: ctx.rollType === "attack" ? attackSuccesses : 1, ones: 0, botch: false, dice: [] };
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
  system: { equipped: true, weapon_category: "ranged-gun", damage: "4/L", difficulty: 6, range: "20", clip: "17", ammo: 17 } };
const bolan = { id: "bolan", name: "Bolan Mk.13", type: "weapon",
  system: { equipped: true, weapon_category: "ranged-military", damage: "7/L", difficulty: 6, range: "150", rate: 3, clip: "50", ammo: 50, auto_capable: true,
    profiles: [{ id: "gl", name: "Grenade", damage: "12/L", clip: "4", ammo: 2, spare_clips: "1", auto_capable: false }] } };

beforeEach(() => {
  vi.clearAllMocks();
  rollCalls.length = 0;
  attackSuccesses = 1;
  const actions = new WodCombatActionRegistry();
  registerActions(actions);
  game.wod = { effects: { getModifiers: () => [], getOpponentModifiers: () => [] }, actions, combat: WodCombatManager,
    coreEffectsManager: { enableCoreEffect: vi.fn(), disableCoreEffect: vi.fn(), isCoreEffectEnabled: () => false } };
  vi.spyOn(WodDefenseTargetDialog, "prompt").mockResolvedValue({ defend: false });
  vi.spyOn(WodCombatManager, "measureYards").mockReturnValue(10);
});
afterEach(() => vi.restoreAllMocks());

async function shoot(shooterItems, context, targets = 1) {
  const shooter = makeActor("shooter", shooterItems);
  const victims = Array.from({ length: targets }, (_, i) => makeActor(`v${i}`));
  const cS = makeCombatant(shooter, 9);
  const combat = makeCombat([cS, ...victims.map((v, i) => makeCombatant(v, 2 - i))]);
  game.combat = combat;
  const decl = await WodCombatManager.queueAction(cS, { actionId: "attack-ranged", target: victims[0], ...context });
  const round = await WodCombatManager.resolveRound(combat);
  return { shooter, victims, decl, round };
}

describe("Choosing the weapon", () => {
  it("the chosen gun fires: its damage, its ammo", async () => {
    const { shooter } = await shoot([pistol, bolan], { fireMode: "single", weaponKey: "bolan" });
    const damage = rollCalls.find(r => r.rollType === "damage");
    expect(damage.pool).toBe(7 + 1); // Bolan 7 + 1 net success
    expect(shooter.items.get("bolan").update).toHaveBeenCalledWith({ "system.ammo": 49 });
    expect(shooter.items.get("pistol").update).not.toHaveBeenCalled();
  });

  it("no choice: the first equipped ranged weapon, as before", async () => {
    await shoot([pistol, bolan], { fireMode: "single" });
    expect(rollCalls.find(r => r.rollType === "damage").pool).toBe(4 + 1);
  });

  it("a profile fires with its own stats and spends its own clip", async () => {
    const { shooter, decl } = await shoot([bolan], { fireMode: "single", weaponKey: "bolan:gl" });
    expect(decl.weaponName).toBe("Bolan Mk.13 — Grenade");
    expect(rollCalls.find(r => r.rollType === "damage").pool).toBe(12 + 1);
    const item = shooter.items.get("bolan");
    const upd = item.update.mock.calls[0][0];
    expect(upd["system.profiles"].find(p => p.id === "gl").ammo).toBe(1);
    expect(item.system.ammo).toBe(50); // the main clip is untouched
  });

  it("reloading a profile fills its clip and uses its spare", async () => {
    const shooter = makeActor("shooter", [bolan]);
    const cS = makeCombatant(shooter, 9);
    const combat = makeCombat([cS]);
    game.combat = combat;
    const decl = await WodCombatManager.queueAction(cS, { actionId: "reload", weaponKey: "bolan:gl" });
    expect(decl.error).toBeUndefined();
    await WodCombatManager.resolveRound(combat);
    const gl = shooter.items.get("bolan").system.profiles.find(p => p.id === "gl");
    expect(gl.ammo).toBe(4);
    expect(gl.spare_clips).toBe(0);
  });

  it("reloading a full weapon is refused when declared", async () => {
    const shooter = makeActor("shooter", [bolan]);
    const cS = makeCombatant(shooter, 9);
    game.combat = makeCombat([cS]);
    const res = await WodCombatManager.queueAction(cS, { actionId: "reload", weaponKey: "bolan" });
    expect(res.error).toMatch(/already full/);
  });
});

describe("Strafing (M20): one full-auto roll, successes split between the targets", () => {
  it("rolls once, splits 5 successes 3/2, empties the clip once", async () => {
    attackSuccesses = 5;
    const shooter = makeActor("shooter", [bolan]);
    const v0 = makeActor("v0"), v1 = makeActor("v1");
    const cS = makeCombatant(shooter, 9);
    const combat = makeCombat([cS, makeCombatant(v0, 2), makeCombatant(v1, 1)]);
    game.combat = combat;
    const decl = await WodCombatManager.queueAction(cS, { actionId: "attack-ranged", target: v0, strafeTargets: [v1], fireMode: "strafe", weaponKey: "bolan" });
    expect(decl.strafeTargets.map(t => t.actorId)).toEqual(["v0", "v1"]);
    expect(decl.pool).toBe(3 + 2 + 10);           // Dex + Firearms + 10 (full auto)
    const round = await WodCombatManager.resolveRound(combat);

    expect(rollCalls.filter(r => r.rollType === "attack")).toHaveLength(1);
    expect(round.resolutions.map(r => r.strafe?.share)).toEqual([3, 2]);
    expect(rollCalls.filter(r => r.rollType === "damage").map(r => r.pool)).toEqual([7 + 3, 7 + 2]);
    const item = shooter.items.get("bolan");
    expect(item.update).toHaveBeenCalledTimes(1);
    expect(item.update).toHaveBeenCalledWith({ "system.ammo": 0 });
  });

  it("needs two or more targets", async () => {
    const shooter = makeActor("shooter", [bolan]);
    const v0 = makeActor("v0");
    const cS = makeCombatant(shooter, 9);
    game.combat = makeCombat([cS, makeCombatant(v0, 2)]);
    const res = await WodCombatManager.queueAction(cS, { actionId: "attack-ranged", target: v0, fireMode: "strafe", weaponKey: "bolan" });
    expect(res.error).toBeTruthy();
  });
});

describe("Soak granted by an effect (Effect Manager rows)", () => {
  async function shotAt(victimEffects) {
    const shooter = makeActor("shooter", [pistol]);
    const victim = makeActor("victim", [], { effects: victimEffects });
    const cS = makeCombatant(shooter, 9);
    const combat = makeCombat([cS, makeCombatant(victim, 2)]);
    game.combat = combat;
    await WodCombatManager.queueAction(cS, { actionId: "attack-ranged", target: victim, fireMode: "single" });
    await WodCombatManager.resolveRound(combat);
    return rollCalls.find(r => r.rollType === "soak");
  }

  it("no armor, no effect: lethal can't be soaked", async () => {
    expect(await shotAt([])).toBeUndefined();
  });

  it("'Soaks lethal' row: Stamina soaks the bullet", async () => {
    const soak = await shotAt([{ disabled: false, changes: [{ key: "system.behaviors.soaksLethal", value: 1 }], flags: {} }]);
    expect(soak.pool).toBe(3);
  });

  it("'Armor (soak dice)' row: armor dice + Stamina soak lethal", async () => {
    const soak = await shotAt([{ disabled: false, changes: [{ key: "system.modifiers.magickArmor", value: 2 }], flags: {} }]);
    expect(soak.pool).toBe(3 + 2);
  });

  it("'Apocalyptic Form' condition (as applied from status-effects.json): a demon soaks lethal with Stamina", async () => {
    const form = { disabled: false, flags: { wodsystem: { conditionId: "apocalypticForm", soaksLethal: true, coreEffectId: "apocalypticForm" } },
      changes: [{ key: "system.behaviors.soaksLethal", mode: 2, value: true, direction: "self" }] };
    expect((await shotAt([form])).pool).toBe(3);
  });

  it("a disabled effect grants nothing", async () => {
    expect(await shotAt([{ disabled: true, changes: [{ key: "system.behaviors.soaksLethal", value: 1 }], flags: {} }])).toBeUndefined();
  });
});

describe("A weapon added from the catalog is ready to fight with", () => {
  it("Bolan from the catalog: equip it, pick the auto-shotgun, fire full auto — its own stats and clip", async () => {
    const entry = { id: "technocracy-bolan", name: "Bolan Mk.13 Weapons System", group: "Technocracy",
      system: { weapon_category: "ranged-military", damage: "7/L", difficulty: 6, range: "150", rate: 3, clip: "50", auto_capable: true, concealment: "N",
        profiles: [{ id: "shotgun", name: "Auto-shotgun", damage: "8/L", range: "50", rate: "3", clip: "20", auto_capable: true }] } };
    const data = catalogEntryToItemData(entry);
    const item = { id: "bolan", ...data, system: { ...data.system, equipped: true } };
    const { shooter, decl } = await shoot([item], { fireMode: "autofire", weaponKey: "bolan:shotgun" });
    expect(decl.error).toBeUndefined();
    expect(decl.pool).toBe(3 + 2 + 10);
    expect(rollCalls.find(r => r.rollType === "damage").pool).toBe(8 + 1);
    const upd = shooter.items.get("bolan").update.mock.calls[0][0];
    expect(upd["system.profiles"].find(p => p.id === "shotgun").ammo).toBe(0); // its 20 emptied
    expect(shooter.items.get("bolan").system.ammo).toBeNull();                  // SMG clip untouched (still full)
  });
});

