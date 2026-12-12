/**
 * STORY-13.6 — item modes: any equipped item (armor, gear) can attack through its modes; a
 * weapon's profiles are modes too. Driven through queueAction / resolveRound, like the palette.
 * The pure rules (which items offer attacks, where a mode's clip is written) are unit-tested in
 * test/unit/combat/item-modes-rules.test.js; Bolan modes / old profile data / the grenade mode as
 * an area attack in epic13-review-modes-area.test.js (code review 2026-12-12).
 */
import { WodCombatManager } from '../../module/combat/wod-combat-manager.js';
import { WodCombatActionRegistry } from '../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../module/combat/actions/register-actions.js';
import { WodDefenseTargetDialog } from '../../module/combat/ui/wod-defense-target-dialog.js';
import { CombatSnapshot } from '../../module/combat/combat-snapshot.js';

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


const spikedArmor = { id: "spiked", name: "Spiked Armor", type: "armor",
  system: { equipped: true, rating: 2, penalty: -1, armor_type: "armor",
    modes: [{ id: "spikes", name: "Spikes", weapon_category: "melee-blade", damage: "Str+1/L", difficulty: 7 }] } };
const tank = { id: "tank", name: "Light Tank", type: "gear",
  system: { equipped: true, subtype: "vehicle", durability: 18, structure: 18,
    modes: [
      { id: "cannon105", name: "105 mm cannon", weapon_category: "ranged-military", damage: "20/L", difficulty: 7, range: "1200", rate: 1, clip: "1", ammo: null, spare_clips: "" },
      { id: "mg50", name: ".50 cal machine gun ×2", weapon_category: "ranged-military", damage: "12/L", difficulty: 7, range: "1000", rate: 5, clip: "200", ammo: null, spare_clips: "" },
    ] } };

describe("Item modes (STORY-13.6)", () => {
  it("spiked armor: a melee attack with the spikes uses their difficulty and damage, and allows a parry", async () => {
    const fighter = makeActor("fighter", [spikedArmor]);
    const victim = makeActor("victim");
    const cF = makeCombatant(fighter, 9);
    const combat = makeCombat([cF, makeCombatant(victim, 2)]);
    game.combat = combat;
    const decl = await WodCombatManager.queueAction(cF, { actionId: "attack-melee", target: victim, weaponKey: "spiked:spikes" });
    expect(decl.error).toBeUndefined();
    await WodCombatManager.resolveRound(combat);
    expect(rollCalls.find(r => r.rollType === "attack").difficulty).toBe(7);
    expect(rollCalls.find(r => r.rollType === "damage").pool).toBe(2 + 1 + 1); // Str 2 + 1 + 1 success
    const snap = CombatSnapshot.from(fighter);
    expect(WodCombatManager.abortDefenseOptions(snap, "melee").map(o => o.id)).toContain("parry");
  });

  it("a vehicle's mounted gun fires from that mode's clip", async () => {
    const { shooter, decl } = await shoot([tank], { fireMode: "single", weaponKey: "tank:mg50" });
    expect(decl.error).toBeUndefined();
    expect(decl.weaponName).toBe("Light Tank — .50 cal machine gun ×2");
    expect(rollCalls.find(r => r.rollType === "attack").difficulty).toBe(7);
    expect(rollCalls.find(r => r.rollType === "damage").pool).toBe(12 + 1);
    const modes = shooter.items.get("tank").system.modes;
    expect(modes.find(m => m.id === "mg50").ammo).toBe(199);
    expect(modes.find(m => m.id === "cannon105").ammo).toBeNull();
  });

  it("the ranged attack can be declared when the only gun is a vehicle mode", async () => {
    const shooter = makeActor("shooter", [tank]);
    const victim = makeActor("victim");
    const cS = makeCombatant(shooter, 9);
    game.combat = makeCombat([cS, makeCombatant(victim, 2)]);
    const decl = await WodCombatManager.queueAction(cS, { actionId: "attack-ranged", target: victim, fireMode: "single" });
    expect(decl.error).toBeUndefined();
    expect(decl.weaponName).toBe("Light Tank — 105 mm cannon");
  });

  it("a vehicle mode reloads its own clip", async () => {
    const t = structuredClone(tank);
    t.system.modes[0].ammo = 0;
    t.system.modes[0].spare_clips = "5";
    const shooter = makeActor("shooter", [t]);
    const cS = makeCombatant(shooter, 9);
    const combat = makeCombat([cS]);
    game.combat = combat;
    expect((await WodCombatManager.queueAction(cS, { actionId: "reload", weaponKey: "tank:cannon105" })).error).toBeUndefined();
    await WodCombatManager.resolveRound(combat);
    const cannon = shooter.items.get("tank").system.modes.find(m => m.id === "cannon105");
    expect(cannon).toMatchObject({ ammo: 1, spare_clips: 4 });
  });
});
