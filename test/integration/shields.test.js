/**
 * M20 shields (2026-12-11), through queueAction / resolveRound:
 *   - hand-to-hand attackers facing the shield: +1/+2 difficulty (by size)
 *   - projectiles: the shield takes one success off the blow per level of its Rating
 *   - a mundane shield occupies a hand: no two-handed weapons
 *   - it adds no soak dice; its Dexterity penalty applies like armor's
 */
import { WodCombatManager } from '../../module/combat/wod-combat-manager.js';
import { WodCombatActionRegistry } from '../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../module/combat/actions/register-actions.js';
import { WodDefenseTargetDialog } from '../../module/combat/ui/wod-defense-target-dialog.js';
import { isShield, shieldStats, equippedShield, shieldFacesAttacker } from '../../module/items/shield.js';
import { armorSoak } from '../../module/combat/actions/weapon-stats.js';
import { weaponSheetFields } from '../../module/items/equipment-catalog.js';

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
let soakSuccesses = 1;
global.WodDicePool = {
  roll: vi.fn(async (ctx) => {
    rollCalls.push({ ...ctx });
    const successes = ctx.rollType === "attack" ? attackSuccesses
      : ctx.rollType === "damage" ? ctx.pool          // every damage die hits
      : ctx.rollType === "soak" ? soakSuccesses : 1;
    return { successes, ones: 0, botch: false, dice: [] };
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
const sword = { id: "sword", name: "Sword", type: "weapon",
  system: { equipped: true, weapon_category: "melee-blade", damage: "Str+2/L", difficulty: 6 } };
const greatSword = { id: "gs", name: "Great Sword", type: "weapon",
  system: { equipped: true, weapon_category: "melee-blade", damage: "Str+4/L", difficulty: 7, two_handed: true } };
const rifle = { id: "rifle", name: "Rifle", type: "weapon",
  system: { equipped: true, weapon_category: "ranged-gun", damage: "8/L", difficulty: 7, range: "200", clip: "5", ammo: 5, two_handed: true } };
const vest = { id: "vest", name: "Vest", type: "armor", system: { equipped: true, rating: 2, penalty: 0 } };
const metalShield = { id: "shield", name: "Metal Shield", type: "armor",
  system: { equipped: true, armor_type: "shield", rating: 0, penalty: -2, shield_rating: 4, shield_difficulty: 2 } };

beforeEach(() => {
  vi.clearAllMocks();
  rollCalls.length = 0;
  attackSuccesses = 1;
  soakSuccesses = 1;
  const actions = new WodCombatActionRegistry();
  registerActions(actions);
  game.wod = { effects: { getModifiers: () => [], getOpponentModifiers: () => [] }, actions, combat: WodCombatManager,
    coreEffectsManager: { enableCoreEffect: vi.fn(), disableCoreEffect: vi.fn(), isCoreEffectEnabled: () => false } };
  vi.spyOn(WodDefenseTargetDialog, "prompt").mockResolvedValue({ defend: false });
  vi.spyOn(WodCombatManager, "measureYards").mockReturnValue(10);
});
afterEach(() => vi.restoreAllMocks());

async function attack(actionId, attackerItems, targetItems, extra = {}, { defense = null, spatial = null } = {}) {
  const attacker = makeActor("attacker", attackerItems);
  const target = makeActor("target", targetItems);
  const cA = makeCombatant(attacker, 9);
  const cT = makeCombatant(target, 2);
  const combat = makeCombat([cA, cT]);
  game.combat = combat;
  const decl = await WodCombatManager.queueAction(cA, { actionId, target, fireMode: "single", ...extra });
  if (decl?.error) return { decl };
  if (defense) {
    const d = await WodCombatManager.queueDefense(cT, defense);
    expect(d?.error).toBeUndefined();
    WodDefenseTargetDialog.prompt.mockResolvedValue({ defend: true });
  }
  if (spatial) {
    // Token positions put the attacker flanking / behind the target
    const { SpatialDetector } = await import('../../module/combat/domain/spatial-detector.js');
    vi.spyOn(SpatialDetector, "evaluate").mockReturnValue(spatial);
    // The GM accepts the flank / rear bonus when asked
    vi.spyOn(WodCombatManager, "confirmPositionBonuses").mockImplementation(async (s) => s);
    cA.token = { x: 0, y: 0 }; cT.token = { x: 0, y: 100 };
  }
  const round = await WodCombatManager.resolveRound(combat);
  const roll = (t) => rollCalls.find(r => r.rollType === t);
  return { decl, res: round.resolutions[0], roll };
}

describe("Shields: hand-to-hand", () => {
  it("an attacker facing the shield is +2 difficulty to hit", async () => {
    attackSuccesses = 3;
    const { res, roll } = await attack("attack-melee", [sword], [metalShield]);
    expect(roll("attack").difficulty).toBe(6 + 2);
    expect(res.shieldNote).toMatch(/Metal Shield: \+2 difficulty/);
  });

  it("no shield, no change", async () => {
    const { roll } = await attack("attack-melee", [sword], []);
    expect(roll("attack").difficulty).toBe(6);
  });

  it("an unequipped shield does nothing", async () => {
    const { roll } = await attack("attack-melee", [sword],
      [{ ...metalShield, system: { ...metalShield.system, equipped: false } }]);
    expect(roll("attack").difficulty).toBe(6);
  });

  it("the shield doesn't stop the sword's damage (that's only projectiles)", async () => {
    attackSuccesses = 2; soakSuccesses = 0;
    const { res } = await attack("attack-melee", [sword], [metalShield]);
    expect(res.netDamage).toBe(2 + 2 + 2);  // Str 2 + 2, + 2 net successes; no shield reduction
  });
});

describe("Shields: projectiles (only while actively Shield Blocking)", () => {
  it("not blocking: the shield doesn't stop bullets and doesn't change the difficulty", async () => {
    attackSuccesses = 2; soakSuccesses = 1;
    const { res, roll } = await attack("attack-ranged", [pistol], [vest, metalShield]);
    expect(roll("attack").difficulty).toBe(6);
    expect(res.netDamage).toBe(4 + 2 - 1);          // pistol 4 + 2 successes − 1 soak
    expect(res.shieldNote ?? null).toBeNull();
  });

  it("Shield Block: Dex + Melee roll, and the Rating comes off the damage", async () => {
    attackSuccesses = 3; soakSuccesses = 1;        // defense roll: 1 success
    const { res, roll } = await attack("attack-ranged", [pistol], [vest, metalShield], {}, { defense: "shield-block" });
    expect(roll("defense").pool).toBe(3 - 2 + 1);  // Dex 3 − Metal Shield PEN 2, + Melee 1
    // 3 − 1 = 2 net; pistol 4 + 2 = 6 damage, − 1 soak = 5, − shield 4 = 1
    expect(res.netDamage).toBe(1);
    expect(res.shieldNote).toMatch(/stopped 4 damage/);
  });

  it("a mortal without armor (no lethal soak): the blocking shield still stops the bullets", async () => {
    attackSuccesses = 3;
    const { res } = await attack("attack-ranged", [pistol], [metalShield], {}, { defense: "shield-block" });
    expect(res.netDamage).toBe(6 - 4);
  });

  it("it can't stop more than there is", async () => {
    attackSuccesses = 2; soakSuccesses = 3;
    const { res } = await attack("attack-ranged", [pistol], [vest, metalShield], {}, { defense: "shield-block" });
    expect(res.netDamage).toBe(0);                 // 1 net → 5 damage − 3 soak = 2, the shield stops both
    expect(res.shieldNote).toMatch(/stopped 2 damage/);
  });

  it("Shield Block against a sword: a normal block roll, no armor bonus (still +2 to hit)", async () => {
    attackSuccesses = 3; soakSuccesses = 0;
    const { res, roll } = await attack("attack-melee", [sword], [metalShield], {}, { defense: "shield-block" });
    expect(roll("attack").difficulty).toBe(8);
    expect(roll("defense")).toBeDefined();
    expect(res.netDamage).toBe(2 + 2 + 2);          // Str 2 + 2, + 2 net; nothing stopped
  });

  it("flanked or from behind the shield does nothing, even blocking", async () => {
    attackSuccesses = 3;
    const { res, roll } = await attack("attack-ranged", [pistol], [metalShield], {}, {
      defense: "shield-block", spatial: [{ conditionId: "rearExposed", modifier: null }] });
    expect(res.netDamage).toBe(4 + 2);
    expect(res.shieldNote ?? null).toBeNull();
  });

  it("adds no soak dice even with a RAT typed in", async () => {
    soakSuccesses = 0;
    await attack("attack-ranged", [pistol], [vest, { ...metalShield, system: { ...metalShield.system, rating: 5 } }]);
    const soak = rollCalls.find(r => r.rollType === "soak");
    expect(soak.pool).toBe(3 + 2);              // Stamina 3 + vest 2; the shield adds nothing
  });

  it("Shield Block is offered when aborting to defend against gunfire, only with a shield", () => {
    const withShield = WodCombatManager.abortDefenseOptions({ items: [], capabilities: { shield: { name: "S" } },
      system: { attributes: { dexterity: 3 }, abilities: { melee: 2 } } }, "ranged").map(o => o.id);
    const without = WodCombatManager.abortDefenseOptions({ items: [], capabilities: {},
      system: { attributes: { dexterity: 3 }, abilities: { melee: 2 } } }, "ranged").map(o => o.id);
    expect(withShield).toEqual(["dodge", "shield-block"]);
    expect(without).toEqual(["dodge"]);
  });
});

describe("M20 grips: Katana and Polearm", () => {
  const katana = { id: "katana", name: "Katana", type: "weapon",
    system: { equipped: true, weapon_category: "melee-blade", damage: "Str+3/L", difficulty: 6, two_hand_damage: 1 } };
  const polearm = { id: "pole", name: "Polearm", type: "weapon",
    system: { equipped: true, weapon_category: "melee-axe", damage: "Str+3/L", difficulty: 7, one_hand_difficulty: 2 } };

  it("Katana with a free hand: +1 damage die", async () => {
    attackSuccesses = 1;
    await attack("attack-melee", [katana], []);
    expect(rollCalls.find(r => r.rollType === "damage").pool).toBe(2 + 3 + 1 + 1); // Str 2 + 3, +1 two-handed, +1 net
  });

  it("Katana with a shield in the other hand: no bonus", async () => {
    attackSuccesses = 1;
    await attack("attack-melee", [katana, metalShield], []);
    expect(rollCalls.find(r => r.rollType === "damage").pool).toBe(2 + 3 + 1);
  });

  it("Polearm with a shield: allowed one-handed at +2 difficulty", async () => {
    const { decl, roll } = await attack("attack-melee", [polearm, metalShield], []);
    expect(decl.error).toBeUndefined();
    expect(roll("attack").difficulty).toBe(7 + 2);
  });

  it("Polearm with both hands: normal difficulty", async () => {
    const { roll } = await attack("attack-melee", [polearm], []);
    expect(roll("attack").difficulty).toBe(7);
  });
});

describe("Shields: a mundane shield occupies a hand", () => {
  it("no two-handed melee weapon while carrying it", async () => {
    const { decl } = await attack("attack-melee", [greatSword, metalShield], []);
    expect(decl.error).toMatch(/Great Sword needs both hands.*Metal Shield/);
  });

  it("no rifle either", async () => {
    const { decl } = await attack("attack-ranged", [rifle, metalShield], []);
    expect(decl.error).toMatch(/Rifle needs both hands/);
  });

  it("one-handed weapons are fine", async () => {
    const { decl } = await attack("attack-melee", [sword, metalShield], []);
    expect(decl.error).toBeUndefined();
  });

  it("a magical shield that leaves the hand free allows it", async () => {
    const { decl } = await attack("attack-melee",
      [greatSword, { ...metalShield, system: { ...metalShield.system, shield_free_hand: true } }], []);
    expect(decl.error).toBeUndefined();
  });

  it("an unequipped shield doesn't block the two-hander", async () => {
    const { decl } = await attack("attack-melee",
      [greatSword, { ...metalShield, system: { ...metalShield.system, equipped: false } }], []);
    expect(decl.error).toBeUndefined();
  });
});

describe("Shield helpers", () => {
  it("shields made from the first catalog (no TYPE, shield_block_bonus) still count", () => {
    const old = { rating: 0, shield_rating: 5, shield_block_bonus: 2 };
    expect(isShield(old)).toBe(true);
    expect(shieldStats(old)).toMatchObject({ rating: 5, difficulty: 2, occupiesHand: true });
    expect(armorSoak(old)).toBe(0);
  });

  it("TYPE Armor wins over a leftover shield rating", () => {
    expect(isShield({ armor_type: "armor", shield_rating: 3, rating: 2 })).toBe(false);
    expect(armorSoak({ armor_type: "armor", shield_rating: 3, rating: 2 })).toBe(2);
  });

  it("the best equipped shield is used", () => {
    const s = equippedShield([
      { type: "armor", name: "Lid", system: { equipped: true, armor_type: "shield", shield_rating: 3, shield_difficulty: 1 } },
      { type: "armor", name: "Riot", system: { equipped: true, armor_type: "shield", shield_rating: 5, shield_difficulty: 2 } },
      { type: "armor", name: "Vest", system: { equipped: true, rating: 3 } },
    ]);
    expect(s.name).toBe("Riot");
  });

  it("not brought to bear against a flanking or rear attacker", () => {
    expect(shieldFacesAttacker([])).toBe(true);
    expect(shieldFacesAttacker([{ conditionId: "highGround" }])).toBe(true);
    expect(shieldFacesAttacker([{ conditionId: "flanked" }])).toBe(false);
    expect(shieldFacesAttacker([{ conditionId: "rearExposed" }])).toBe(false);
  });

  it("weapon rows show the boxes their TYPE needs", () => {
    expect(weaponSheetFields("melee-blade")).toEqual({ range: false, rate: false, clip: false, revolver: false, spentClips: false, crossbow: false, auto: false, twoHanded: true, grip: true });
    expect(weaponSheetFields("ranged-bow")).toMatchObject({ crossbow: true, spentClips: false });
    expect(weaponSheetFields("ranged-gun")).toMatchObject({ crossbow: false, spentClips: true });
    expect(weaponSheetFields("ranged-thrown")).toMatchObject({ range: true, clip: false, twoHanded: false });
    expect(weaponSheetFields("ranged-bow")).toMatchObject({ range: true, rate: true, clip: true, auto: false, twoHanded: true });
    expect(weaponSheetFields("ranged-gun")).toMatchObject({ range: true, rate: true, clip: true, revolver: true, auto: true });
    // No type yet (older weapons, Earthbound ones especially): every box, as before (review 2026-12-12)
    expect(weaponSheetFields("")).toMatchObject({ range: true, rate: true, clip: true, revolver: true });
  });
});
