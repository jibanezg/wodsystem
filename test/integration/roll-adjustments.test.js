/**
 * Roll adjustments (2026-12-02): ± dice / ± difficulty on any roll of an exchange.
 * A player's are requests the GM approves in the Round Review; the GM's apply as entered.
 * Driven through queueAction / queueDefense / resolveRound, the same calls the palette and
 * the Round Review make.
 */
import { WodCombatManager } from '../../module/combat/wod-combat-manager.js';
import { WodCombatActionRegistry } from '../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../module/combat/actions/register-actions.js';
import { WodDefenseTargetDialog } from '../../module/combat/ui/wod-defense-target-dialog.js';
import { WodRoundReviewDialog } from '../../module/combat/ui/wod-round-review-dialog.js';
import { finalizeRoundAdjustments, setPlayerRequests } from '../../module/combat/domain/combat-roll-adjustments.js';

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


const armorVest = { id: "vest", name: "Vest", type: "armor", system: { equipped: true, soak_rating: 2, armor_type: "light" } };

async function exchange({ isGM = false, request = [], defense = null, review = null, pause = null, reviewViaDialog = false } = {}) {
  game.user = { isGM };
  const shooter = makeActor("shooter", [pistol]);
  const victim = makeActor("victim", [armorVest]);
  const cS = makeCombatant(shooter, 9);
  const cV = makeCombatant(victim, 2);
  const combat = makeCombat([cS, cV]);
  game.combat = combat;
  const decl = await WodCombatManager.queueAction(cS, { actionId: "attack-ranged", target: victim, fireMode: "single", rollAdjustments: request });
  if (defense) await WodCombatManager.queueDefense(cV, "dodge", { rollAdjustments: defense });
  let decisions = review ? review(decl, cV) : undefined;
  if (reviewViaDialog) {
    // The GM's Round Review (headless: nobody denies anything) → what the tracker passes on
    game.user = { isGM: true };
    const reviewed = await WodRoundReviewDialog.open(combat);
    decisions = reviewed.rollAdjustments;
  }
  const opts = decisions ? { rollAdjustments: decisions } : {};
  if (pause) Object.assign(opts, { pauseOn: new Set([decl.id]), onPause: async (info) => pause(info) });
  await WodCombatManager.resolveRound(combat, opts);
  const roll = (t) => rollCalls.find(r => r.rollType === t);
  return { decl, roll };
}

describe("Roll adjustments: player requests need GM approval", () => {
  afterEach(() => { delete game.user; });

  it("a player's request is stored as pending and does nothing unless approved", async () => {
    const { decl, roll } = await exchange({ request: [{ roll: "attack", side: "self", dice: 2, difficulty: -1, reason: "Forces 2" }] });
    expect(decl.rollAdjustments).toHaveLength(1);
    expect(decl.rollAdjustments[0]).toMatchObject({ status: "pending", by: "player", dice: 2, reason: "Forces 2" });
    expect(roll("attack").pool).toBe(3 + 2);        // Dex + Firearms, unchanged
    expect(roll("attack").difficulty).toBe(6);
  });

  it("approved in the Round Review: own attack +2 dice −1 diff; the GM adds target's soak +1 diff", async () => {
    const { roll } = await exchange({
      request: [{ roll: "attack", side: "self", dice: 2, difficulty: -1 }],
      review: (decl) => new Map([[decl.id, [
        ...decl.rollAdjustments.map(e => ({ ...e, status: "approved" })),
        { id: "gm-soak", roll: "soak", side: "target", dice: 0, difficulty: 1, by: "gm", status: "approved" },
      ]]]),
    });
    expect(roll("attack").pool).toBe(3 + 2 + 2);
    expect(roll("attack").difficulty).toBe(5);
    expect(roll("soak").difficulty).toBe(6 + 1);
  });

  it("denied requests don't apply; the GM's own additions do", async () => {
    const { roll } = await exchange({
      request: [{ roll: "attack", side: "self", dice: 3 }],
      review: (decl) => new Map([[decl.id, [
        { ...decl.rollAdjustments[0], status: "denied" },
        { id: "gm1", roll: "damage", side: "self", dice: -1, difficulty: 2, by: "gm", status: "approved" },
      ]]]),
    });
    expect(roll("attack").pool).toBe(5);
    expect(roll("damage").pool).toBe(4 + 1 - 1);    // pistol 4 + 1 net success − 1
    expect(roll("damage").difficulty).toBe(8);
  });

  it("the GM's adjustments apply as entered", async () => {
    const { decl, roll } = await exchange({ isGM: true, request: [{ roll: "defense", side: "target", dice: -2 }] });
    expect(decl.rollAdjustments[0].status).toBe("approved");
    // no defense declared → no defense roll; the entry is stored and harmless
    expect(roll("defense")).toBeUndefined();
  });

  it("a defender's approved request: +2 soak dice; hindering the attacker is dropped (GM / Cast Effect only)", async () => {
    let stored;
    const { roll } = await exchange({
      defense: [{ roll: "soak", side: "self", dice: 2 }, { roll: "attack", side: "target", difficulty: 1 }],
      review: (decl, cV) => {
        stored = cV.actor.getFlag("wodsystem", "defenseIntent").rollAdjustments;
        return new Map([[`defense:${cV.id}`, stored.map(e => ({ ...e, status: "approved" }))]]);
      },
    });
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ roll: "soak", side: "self", dice: 2 });
    expect(roll("attack").difficulty).toBe(6);
    expect(roll("soak").pool).toBe(3 + 2 + 2);       // Stamina 3 + vest 2 + 2
  });

  it("players can't hinder: no target rows, no dice removal, no difficulty increase", async () => {
    const { decl } = await exchange({ request: [
      { roll: "soak", side: "target", difficulty: 2 },      // opponent's roll → dropped
      { roll: "defense", side: "target", dice: -3 },        // opponent's roll → dropped
      { roll: "attack", side: "self", dice: -2, difficulty: 1 }, // own penalty → nothing left
      { roll: "damage", side: "self", dice: 1, difficulty: 2 },  // keeps only the +1 die
    ] });
    expect(decl.rollAdjustments).toHaveLength(1);
    expect(decl.rollAdjustments[0]).toMatchObject({ roll: "damage", side: "self", dice: 1, difficulty: 0 });
  });

  it("a player can't forge a GM entry or pre-approve their own request", async () => {
    const { decl, roll } = await exchange({ request: [
      { roll: "attack", side: "self", dice: 5, by: "gm", status: "approved" },
    ] });
    expect(decl.rollAdjustments[0]).toMatchObject({ by: "player", status: "pending" });
    expect(roll("attack").pool).toBe(5);              // unchanged
  });

  it("only the exchange's rolls can be adjusted; empty rows are dropped", async () => {
    const { decl } = await exchange({ request: [
      { roll: "soak", side: "self", dice: 2 },      // attacker's own soak: not part of the exchange
      { roll: "attack", side: "self", dice: 0, difficulty: 0 },
    ] });
    expect(decl.rollAdjustments).toEqual([]);
  });

  it("the Pause window shows the pool / difficulty with the approved adjustment, without doubling it", async () => {
    let shown = null;
    const { roll } = await exchange({
      request: [{ roll: "attack", side: "self", dice: 2, difficulty: -1, reason: "Forces 2" }],
      review: (decl) => new Map([[decl.id, decl.rollAdjustments.map(e => ({ ...e, status: "approved" }))]]),
      pause: (info) => { shown = info; return { pool: info.pool, difficulty: info.difficulty }; },
    });
    expect(shown.pool).toBe(3 + 2 + 2);
    expect(shown.difficulty).toBe(5);
    expect(shown.adjustment.reasons).toEqual(["Forces 2"]);
    expect(roll("attack").pool).toBe(7);           // kept as shown: not 9
    expect(roll("attack").difficulty).toBe(5);
  });

  it("what the GM types in the Pause window is the pool that rolls", async () => {
    const { roll } = await exchange({
      request: [{ roll: "attack", side: "self", dice: 2 }],
      review: (decl) => new Map([[decl.id, decl.rollAdjustments.map(e => ({ ...e, status: "approved" }))]]),
      pause: () => ({ pool: 10, difficulty: 8 }),
    });
    expect(roll("attack").pool).toBe(10);
    expect(roll("attack").difficulty).toBe(8);
  });
});


describe("Round Review: requests not denied are approved on Resolve All", () => {
  afterEach(() => { delete game.user; });

  const req = (over = {}) => ({ id: "r1", roll: "attack", side: "self", dice: 2, difficulty: 0, by: "player", status: "pending", ...over });

  it("undecided → approved; denied stays denied; GM entries untouched; counts the auto-approved", () => {
    const { rollAdjustments, autoApproved } = finalizeRoundAdjustments([
      { key: "a", entries: [req(), req({ id: "r2", status: "denied" })] },
      { key: "b", entries: [req({ id: "g", by: "gm", status: "approved" })] },
      { key: "c", entries: [] },
    ]);
    expect(autoApproved).toBe(1);
    expect(rollAdjustments.get("a").map(e => e.status)).toEqual(["approved", "denied"]);
    expect(rollAdjustments.get("b")[0].status).toBe("approved");
    expect(rollAdjustments.has("c")).toBe(false);
  });

  it("the GM's decisions in the review win over the stored ones", () => {
    const { rollAdjustments } = finalizeRoundAdjustments(
      [{ key: "a", entries: [req()] }],
      new Map([["a", [req({ status: "denied" })]]]),
    );
    expect(rollAdjustments.get("a")[0].status).toBe("denied");
  });

  it("Approve all / Deny all change player requests only", () => {
    const list = [req(), req({ id: "g", by: "gm", status: "approved", dice: -1 })];
    expect(setPlayerRequests(list, "denied").map(e => e.status)).toEqual(["denied", "approved"]);
    expect(setPlayerRequests(list, "approved").map(e => e.status)).toEqual(["approved", "approved"]);
  });

  it("end to end: a player's request nobody denied applies after the Round Review", async () => {
    const { roll } = await exchange({
      request: [{ roll: "attack", side: "self", dice: 2, difficulty: -1, reason: "Forces 2" }],
      review: () => null, // filled below
      reviewViaDialog: true,
    });
    expect(roll("attack").pool).toBe(3 + 2 + 2);
    expect(roll("attack").difficulty).toBe(5);
  });
});
