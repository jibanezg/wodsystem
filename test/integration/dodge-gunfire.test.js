/**
 * Dodging gunfire (table ruling 2026-12-02): it's diving for cover — cover must be within reach
 * (the GM confirms) — at difficulty 10 − 1 per 2 yards (one space), never below 6; touching = 10.
 * Driven through resolveRound.
 */
import { WodCombatManager } from '../../module/combat/wod-combat-manager.js';
import { WodCombatActionRegistry } from '../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../module/combat/actions/register-actions.js';
import { dodgeDifficulty } from '../../module/combat/domain/ranged-weapon.js';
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
  roll: vi.fn(async (ctx) => { rollCalls.push({ ...ctx }); return { successes: 1, ones: 0, botch: false, dice: [] }; }),
};

function makeActor(id, items = []) {
  const flags = { wodsystem: {} };
  const list = items.map(it => ({ ...it, toObject: () => ({ ...it }) }));
  list.get = (iid) => list.find(i => i.id === iid);
  return {
    id, name: id, type: "Mortal",
    system: {
      attributes: { strength: 2, dexterity: 3, stamina: 3, wits: 2 },
      abilities: { brawl: 2, melee: 1, firearms: 2, athletics: 1 },
      spheres: {}, arete: 0, combat: {},
      miscellaneous: { health: { levels: [], derived: { currentPenalty: 0, isIncapacitated: false } }, willpower: { permanent: 5, temporary: 5 } },
    },
    items: list, effects: [],
    update: vi.fn(async () => {}),
    testUserPermission: () => true,
    getFlag: vi.fn((scope, key) => flags[scope]?.[key] ?? null),
    setFlag: vi.fn(async (scope, key, value) => { flags[scope] ??= {}; flags[scope][key] = value; }),
    unsetFlag: vi.fn(async (scope, key) => { delete flags[scope]?.[key]; }),
  };
}
const pistol = { id: "gun", name: "Pistol", type: "weapon",
  system: { equipped: true, weapon_category: "ranged-gun", damage: "4/L", difficulty: 6, range: "20", clip: "-" } };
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
  const actions = new WodCombatActionRegistry();
  registerActions(actions);
  game.wod = { effects: { getModifiers: () => [], getOpponentModifiers: () => [] }, actions, combat: WodCombatManager,
    coreEffectsManager: { enableCoreEffect: vi.fn(), disableCoreEffect: vi.fn(), isCoreEffectEnabled: () => false } };
  vi.spyOn(WodDefenseTargetDialog, "prompt").mockResolvedValue({ defend: true });
});
afterEach(() => vi.restoreAllMocks());

async function shootAtDodger(yards, coverInReach) {
  vi.spyOn(WodCombatManager, "measureYards").mockReturnValue(yards);
  const cover = vi.spyOn(WodCombatManager, "askCoverInReach").mockResolvedValue(coverInReach);
  const shooter = makeActor("shooter", [pistol]);
  const dodger = makeActor("dodger");
  const cS = makeCombatant(shooter, 9), cD = makeCombatant(dodger, 2);
  const combat = makeCombat([cS, cD]);
  game.combat = combat;
  await WodCombatManager.queueDefense(cD, "dodge");
  await WodCombatManager.queueAction(cS, { actionId: "attack-ranged", target: dodger, fireMode: "single" });
  await WodCombatManager.resolveRound(combat);
  return { cover, defense: rollCalls.find(r => r.rollType === "defense") };
}

describe("Dodge difficulty against gunfire: 10, −1 per 2 yards, minimum 6", () => {
  it("ladder", () => {
    const d = (yards, band = "normal") => dodgeDifficulty("ranged", { firearm: true, band, distanceYards: yards });
    expect(d(1.6, "point-blank")).toBe(10);
    expect(d(2.3, "point-blank")).toBe(10); // touching diagonally
    expect(d(3.3)).toBe(9);
    expect(d(4.9)).toBe(8);
    expect(d(6.6)).toBe(7);
    expect(d(8.2)).toBe(6);
    expect(d(40)).toBe(6);
    expect(dodgeDifficulty("melee")).toBe(5);
    expect(dodgeDifficulty("ranged", { firearm: false, distanceYards: 3 })).toBe(6); // bows, thrown
  });
});

describe("Dodging gunfire needs cover within reach (GM confirms)", () => {
  it("cover in reach: the dodge is rolled at the distance difficulty", async () => {
    const { cover, defense } = await shootAtDodger(6.6, true);
    expect(cover).toHaveBeenCalledTimes(1);
    expect(defense.difficulty).toBe(7);
  });

  it("no cover: no dodge — the shot is rolled undefended", async () => {
    const { defense } = await shootAtDodger(6.6, false);
    expect(defense).toBeUndefined();
    expect(rollCalls.some(r => r.rollType === "attack")).toBe(true);
  });
});

describe("Block / Parry against gunfire", () => {
  it("are never offered: no prompt, no roll", async () => {
    vi.spyOn(WodCombatManager, "measureYards").mockReturnValue(6);
    const shooter = makeActor("shooter", [pistol]);
    const blocker = makeActor("blocker");
    const cS = makeCombatant(shooter, 9), cB = makeCombatant(blocker, 2);
    const combat = makeCombat([cS, cB]);
    game.combat = combat;
    await WodCombatManager.queueDefense(cB, "block");
    await WodCombatManager.queueAction(cS, { actionId: "attack-ranged", target: blocker, fireMode: "single" });
    await WodCombatManager.resolveRound(combat);
    expect(WodDefenseTargetDialog.prompt).not.toHaveBeenCalled();
    expect(rollCalls.find(r => r.rollType === "defense")).toBeUndefined();
  });
});
