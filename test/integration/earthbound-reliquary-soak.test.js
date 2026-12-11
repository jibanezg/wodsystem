/**
 * Earthbound reliquary soak (table ruling 2026-12-03), through queueAction / resolveRound:
 *   improvised — roll temporary Willpower (+ effect armor; worn armor never counts)
 *   perfect    — permanent Willpower off the damage, no roll, down to 0
 *   location   — only mass damage (area weapons, or the GM's "Mass dmg" mark) harms it
 *   Apocalyptic Form condition — the normal rules (Stamina + armor)
 */
import { WodCombatManager } from '../../module/combat/wod-combat-manager.js';
import { WodCombatActionRegistry } from '../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../module/combat/actions/register-actions.js';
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


const vest = { id: "vest", name: "Kevlar", type: "armor", system: { equipped: true, soak_rating: 3, armor_type: "light" } };
const formEffect = { disabled: false, flags: { wodsystem: { conditionId: "apocalypticForm", coreEffectId: "apocalypticForm", soaksLethal: true } },
  changes: [{ key: "system.behaviors.soaksLethal", mode: 2, value: true, direction: "self" }] };
const loreArmor = { disabled: false, flags: {}, changes: [{ key: "system.modifiers.magickArmor", value: 2 }] };

async function shootEarthbound(reliquary, { effects = [], items = [vest], options = {}, temporary = 4, permanent = 7 } = {}) {
  attackSuccesses = 4; // no defense → 4 net successes: pistol 4 + 4 = 8 damage dice
  const shooter = makeActor("shooter", [pistol]);
  const eb = makeActor("eb", items, { effects, type: "Earthbound" });
  eb.system.reliquary = reliquary;
  eb.system.miscellaneous.willpower = { temporary, permanent };
  const cS = makeCombatant(shooter, 9);
  const combat = makeCombat([cS, makeCombatant(eb, 2)]);
  game.combat = combat;
  const decl = await WodCombatManager.queueAction(cS, { actionId: "attack-ranged", target: eb, fireMode: "single" });
  const round = await WodCombatManager.resolveRound(combat, typeof options === "function" ? options(decl) : options);
  return { round, res: round.resolutions[0], soak: rollCalls.find(r => r.rollType === "soak") };
}

describe("Earthbound reliquary soak", () => {
  beforeEach(() => {
    // damage roll: as many successes as dice (makes the arithmetic visible); others: 1
    global.WodDicePool.roll.mockImplementation(async (ctx) => {
      rollCalls.push({ ...ctx });
      const s = ctx.rollType === "attack" ? attackSuccesses : ctx.rollType === "damage" ? ctx.pool : 1;
      return { successes: s, ones: 0, botch: false, dice: [] };
    });
  });

  it("improvised: rolls temporary Willpower + effect armor; the kevlar doesn't count", async () => {
    const { soak } = await shootEarthbound("improvised", { effects: [loreArmor] });
    expect(soak.pool).toBe(4 + 2);
    expect(soak.difficulty).toBe(6);
  });

  it("perfect: permanent Willpower comes off the damage, no soak roll", async () => {
    const { soak, res } = await shootEarthbound("perfect");
    expect(soak).toBeUndefined();
    expect(res.netDamage).toBe(8 - 7);              // pistol 4 + 4 successes = 8 damage
    expect(res.soakNote).toMatch(/permanent Willpower 7/);
  });

  it("perfect: never below 0", async () => {
    const { res } = await shootEarthbound("perfect", { permanent: 10 });
    expect(res.netDamage).toBe(0);
  });

  it("location: a gun does nothing", async () => {
    const { res, soak } = await shootEarthbound("location");
    expect(res.netDamage).toBe(0);
    expect(soak).toBeUndefined();
    expect(res.soakNote).toMatch(/only mass damage/);
  });

  it("location: the GM's 'Mass dmg' mark lets it through (no soak)", async () => {
    const { res } = await shootEarthbound("location", { options: (decl) => ({ massDamage: new Set([decl.id]) }) });
    expect(res.netDamage).toBe(8);
  });

  it("in apocalyptic form: Stamina + armor, as normal (whatever the reliquary)", async () => {
    const { soak } = await shootEarthbound("location", { effects: [formEffect] });
    expect(soak.pool).toBe(3 + 3);                  // Stamina 3 + kevlar 3 vs lethal
  });

  it("no reliquary chosen: Stamina soaks lethal, as before", async () => {
    const { soak } = await shootEarthbound("", { items: [] });
    expect(soak.pool).toBe(3);
  });

  async function grappleEarthbound(reliquary) {
    attackSuccesses = 3;
    const attacker = makeActor("brawler");
    const eb = makeActor("eb", [], { type: "Earthbound" });
    eb.system.reliquary = reliquary;
    const cA = makeCombatant(attacker, 9);
    const combat = makeCombat([cA, makeCombatant(eb, 2)]);
    game.combat = combat;
    const decl = await WodCombatManager.queueAction(cA, {
      actionId: "attack-cqc", target: eb, maneuverId: "grapple", maneuverLabel: "Grapple",
      pool: 4, difficulty: 6, weaponRating: 0, damageType: "B",
      appliesEffect: "grappled", appliesEffectToSelf: "grappling",
    });
    expect(decl.error).toBeUndefined();
    await WodCombatManager.resolveRound(combat);
    return { attacker, eb, enable: game.wod.coreEffectsManager.enableCoreEffect };
  }

  it("location: a hit applies no maneuver effects (can't grapple a sarcophagus)", async () => {
    const { eb, attacker, enable } = await grappleEarthbound("location");
    expect(enable).not.toHaveBeenCalledWith(eb, "grappled", "combat");
    expect(enable).not.toHaveBeenCalledWith(attacker, "grappling", "combat");
  });

  it("other reliquaries: maneuver effects apply as usual", async () => {
    const { eb, attacker, enable } = await grappleEarthbound("improvised");
    expect(enable).toHaveBeenCalledWith(eb, "grappled", "combat");
    expect(enable).toHaveBeenCalledWith(attacker, "grappling", "combat");
  });

  it("Apocalyptic Form applied from the status-effect library (sourceTemplateId only) switches to Stamina + armor", async () => {
    const fromLibrary = { disabled: false, flags: { wodsystem: { sourceTemplateId: "apocalypticForm", createdBy: "storyteller", soaksLethal: true } },
      changes: [{ key: "system.behaviors.soaksLethal", mode: 2, value: true, direction: "self" }] };
    const { soak } = await shootEarthbound("improvised", { effects: [fromLibrary] });
    expect(soak.pool).toBe(3 + 3);                  // Stamina 3 + kevlar 3, not temporary Willpower
  });

  async function spiritHitsEarthbound(reliquary) {
    attackSuccesses = 3;
    const spirit = makeActor("spirit", [], { type: "Spirit" });
    spirit.system.attributes.rage = 4;
    spirit.system.miscellaneous.willpower = { permanent: 5, temporary: 5 };
    const eb = makeActor("eb", [], { type: "Earthbound" });
    eb.system.reliquary = reliquary;
    eb.system.miscellaneous.willpower = { temporary: 2, permanent: 6 };
    const cS = makeCombatant(spirit, 9);
    const combat = makeCombat([cS, makeCombatant(eb, 2)]);
    game.combat = combat;
    await WodCombatManager.queueAction(cS, { actionId: "attack-cqc", target: eb });
    const round = await WodCombatManager.resolveRound(combat);
    return { res: round.resolutions[0], soak: rollCalls.find(r => r.rollType === "soak") };
  }

  it("a Spirit's attack respects the reliquary too: location takes nothing", async () => {
    const { res } = await spiritHitsEarthbound("location");
    expect(res.netDamage).toBe(0);
  });

  it("a Spirit's attack respects the reliquary too: perfect takes permanent Willpower off", async () => {
    const { res, soak } = await spiritHitsEarthbound("perfect");
    expect(soak).toBeUndefined();
    expect(res.netDamage).toBe(Math.max(0, (4 + 3) - 6)); // Rage 4 + 3 net = 7 damage − permanent WP 6
  });
});

describe("Iron Shirt's 'at least 1 level' doesn't break through a reliquary", () => {
  beforeEach(() => {
    global.WodDicePool.roll.mockImplementation(async (ctx) => {
      rollCalls.push({ ...ctx });
      const n = ctx.rollType === "attack" ? 4 : ctx.rollType === "damage" ? ctx.pool : 1;
      return { successes: n, ones: 0, botch: false, dice: [] };
    });
  });
  for (const reliquary of ["location", "perfect"]) {
    it(`${reliquary}: a Do 2+ Earthbound hit by bashing above its Stamina still takes nothing`, async () => {
      const brawler = makeActor("brawler");
      const eb = makeActor("eb", [], { type: "Earthbound" });
      eb.system.reliquary = reliquary;
      eb.system.abilities.do = 3;
      eb.system.miscellaneous.willpower = { temporary: 3, permanent: 10 };
      const cA = makeCombatant(brawler, 9);
      const combat = makeCombat([cA, makeCombatant(eb, 2)]);
      game.combat = combat;
      await WodCombatManager.queueAction(cA, { actionId: "attack-cqc", target: eb });
      const round = await WodCombatManager.resolveRound(combat);
      expect(rollCalls.find(r => r.rollType === "damage").pool).toBeGreaterThan(3); // above Stamina 3
      expect(round.resolutions[0].netDamage).toBe(0);
    });
  }
});

describe("Fire modes are checked when declared, not only in the picker", () => {
  it("a bow can't be declared on full auto (e.g. Enter re-picking a remembered Full Auto)", async () => {
    const bow = { id: "bow", name: "Bow", type: "weapon", system: { equipped: true, weapon_category: "ranged-bow", damage: "3/L" } };
    const shooter = makeActor("shooter", [bow]);
    const v = makeActor("v");
    const cS = makeCombatant(shooter, 9);
    game.combat = makeCombat([cS, makeCombatant(v, 2)]);
    const res = await WodCombatManager.queueAction(cS, { actionId: "attack-ranged", target: v, fireMode: "autofire" });
    expect(res.error).toMatch(/isn't a gun/);
  });

  it("a gun without AUTO can't be declared on full auto", async () => {
    const res = await (async () => {
      const shooter = makeActor("shooter", [pistol]);
      const v = makeActor("v");
      const cS = makeCombatant(shooter, 9);
      game.combat = makeCombat([cS, makeCombatant(v, 2)]);
      return WodCombatManager.queueAction(cS, { actionId: "attack-ranged", target: v, fireMode: "autofire" });
    })();
    expect(res.error).toMatch(/AUTO isn't ticked/);
  });
});

