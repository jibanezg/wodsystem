/**
 * Epic 16 (PROP-013) — Roll Record through the public entry points (queueAction / resolveRound),
 * with the real dice pool: every roll of a shot is recorded with who rolled, the dice and how its
 * pool and difficulty were built.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WodCombatManager } from '../../module/combat/wod-combat-manager.js';
import { WodCombatActionRegistry } from '../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../module/combat/actions/register-actions.js';
import { ManeuverRegistry, registerManeuvers } from '../../module/combat/domain/maneuver-registry.js';
import { WodDicePool as RealDicePool } from '../../module/dice/wod-dice-pool.js';
import { RollRecord } from '../../module/record/roll-record.js';

vi.mock('../../module/settings/wod-settings.js', () => ({
  WodSettings: {
    get swiftMode() { return false; },
    get cinematicDamage() { return false; },
    get defenseTimeout() { return 30; },
    get reverseDeclarationOrder() { return false; },
  },
}));

// Every die shows 7
class SevensRoll {
  constructor(formula) { this.n = parseInt(formula, 10); }
  async evaluate() { this.dice = [{ results: Array.from({ length: this.n }, () => ({ result: 7 })) }]; return this; }
  get total() { return this.n * 7; }
}

const users = {
  gm: { id: "gm", name: "GM", isGM: true },
  ana: { id: "ana", name: "Ana", isGM: false },
};

function makeActor({ id, name, owner = null, items = [] }) {
  const flags = { wodsystem: {} };
  const levels = Array.from({ length: 7 }, (_, i) => ({ index: i, name: `L${i}`, penalty: [0, -1, -1, -2, -2, -5, 0][i], damageType: null, marked: false }));
  const actor = {
    id, name, type: "Mortal",
    system: {
      attributes: { strength: 4, dexterity: 4, stamina: 3, wits: 2, perception: 3 },
      abilities: { brawl: 2, melee: 1, firearms: 4, athletics: 1 },
      spheres: {}, arete: 0, combat: {},
      miscellaneous: {
        health: { maximum: 7, levels, derived: { currentPenalty: 0, totalDamage: 0, isIncapacitated: false, isDead: false } },
        willpower: { permanent: 5, temporary: 5 },
      },
    },
    items, effects: [],
    update: vi.fn(async () => {}),
    testUserPermission: vi.fn((u, lvl) => !!owner && u.id === owner && lvl === "OWNER"),
    getFlag: vi.fn((s, k) => flags[s]?.[k] ?? null),
    setFlag: vi.fn(async (s, k, v) => { flags[s] ??= {}; flags[s][k] = v; }),
    unsetFlag: vi.fn(async (s, k) => { delete flags[s]?.[k]; }),
  };
  items.get = (iid) => items.find((x) => x.id === iid);
  return actor;
}
const makeCombatant = (actor, init) => ({ id: `cbt-${actor.id}`, actor, name: actor.name, initiative: init, flags: { wodsystem: {} },
  getFlag: vi.fn(() => null), setFlag: vi.fn(async () => {}), unsetFlag: vi.fn(async () => {}) });
function makeCombat(combatants) {
  const flags = { wodsystem: { actionQueue: [], defenseIntents: [] } };
  const map = new Map(combatants.map((c) => [c.id, c]));
  return {
    id: "combat-1", round: 1, turn: 0,
    combatants: { get: (i) => map.get(i), find: (fn) => combatants.find(fn), forEach: (fn) => combatants.forEach(fn), some: (fn) => combatants.some(fn) },
    getFlag: vi.fn((s, k) => flags[s]?.[k] ?? null), setFlag: vi.fn(async (s, k, v) => { flags[s] ??= {}; flags[s][k] = v; }), unsetFlag: vi.fn(async () => {}),
    system: { swiftMode: false, gmIntercept: false },
  };
}
const shotgun = () => ({ id: "sg", name: "Bolan Mk.13 (Shotgun)", type: "weapon",
  system: { equipped: true, weapon_category: "ranged-gun", damage: "8", difficulty: 6, range: "30", rate: 1, clip: "-", auto_capable: true } });

let measure;
beforeEach(() => {
  vi.clearAllMocks();
  RollRecord._reset();
  RollRecord.io.writeChunk = vi.fn(async () => true);
  global.Roll = SevensRoll;
  global.WodDicePool = RealDicePool;
  game.users = { get: (id) => users[id], contents: Object.values(users) };
  game.settings.get = vi.fn(() => undefined);
  game.world = { id: "testw" };
  const actions = new WodCombatActionRegistry();
  registerActions(actions);
  const maneuvers = new ManeuverRegistry();
  registerManeuvers(maneuvers);
  game.wod = {
    effects: { getModifiers: vi.fn(() => []), getOpponentModifiers: vi.fn(() => []) },
    coreEffectsManager: { enableCoreEffect: vi.fn(async () => {}), disableCoreEffect: vi.fn(async () => {}), isCoreEffectEnabled: vi.fn(() => false) },
    actions, maneuvers, combat: WodCombatManager, record: RollRecord,
  };
  measure = vi.spyOn(WodCombatManager, "measureYards").mockReturnValue(1.5);
});
afterEach(() => measure.mockRestore());

async function raidenShoots({ opponentMods = [] } = {}) {
  const raiden = makeActor({ id: "raiden", name: "Raiden", owner: "ana", items: [shotgun()] });
  const zombie = makeActor({ id: "zombie", name: "Zombie" });
  const cR = makeCombatant(raiden, 9);
  const cZ = makeCombatant(zombie, 1);
  const combat = makeCombat([cR, cZ]);
  game.combat = combat;
  game.wod.effects.getOpponentModifiers = vi.fn(() => opponentMods);
  game.user = users.ana; // Ana declares on her screen
  await WodCombatManager.queueAction(cR, { actionId: "attack-ranged", target: zombie, fireMode: "single" });
  game.user = users.gm;  // the GM's screen resolves
  await WodCombatManager.resolveRound(combat);
  return RollRecord.entries.filter((e) => e.kind === "roll");
}

describe("Roll Record — a point-blank shotgun shot, end to end", () => {
  it("the attack roll records Ana as the roller, the dice, and the difficulty build: weapon 6 · point-blank −2 = 4", async () => {
    const rolls = await raidenShoots();
    const attack = rolls.find((r) => r.type === "attack");
    expect(attack).toMatchObject({
      userId: "ana", userName: "Ana", actorName: "Raiden", targetName: "Zombie", combatId: "combat-1", round: 1,
      action: "attack-ranged", finalPool: 8, finalDifficulty: 4, dice: [7, 7, 7, 7, 7, 7, 7, 7], successes: 8,
    });
    expect(attack.stepsLine.difficulty).toBe("Bolan Mk.13 (Shotgun) difficulty 6 · point-blank (1.5 yd) −2 = 4");
    expect(attack.stepsLine.pool).toBe("Dexterity 4 · Firearms +4 = 8");
    expect(attack.steps.some((s) => s.unexplained)).toBe(false);
    expect(attack.declarationId).toBeTruthy();
  });

  it("the damage roll is recorded with its build; a mortal can't soak lethal (M20), so there is no soak roll", async () => {
    const rolls = await raidenShoots();
    const damage = rolls.find((r) => r.type === "damage");
    expect(damage).toMatchObject({ userId: "ana", actorName: "Raiden" });
    expect(damage.stepsLine.pool).toMatch(/^Bolan Mk\.13 \(Shotgun\) damage 8 · extra successes \+\d+ = \d+$/);
    expect(rolls.find((r) => r.type === "soak")).toBeUndefined();
  });

  it("a bashing hit is soaked: the target's soak belongs to the target's side, not to Ana", async () => {
    const raiden = makeActor({ id: "raiden", name: "Raiden", owner: "ana" });
    const zombie = makeActor({ id: "zombie", name: "Zombie" });
    const cR = makeCombatant(raiden, 9);
    const combat = makeCombat([cR, makeCombatant(zombie, 1)]);
    game.combat = combat;
    game.user = users.ana;
    await WodCombatManager.queueAction(cR, { actionId: "attack-cqc", target: zombie });
    game.user = users.gm;
    await WodCombatManager.resolveRound(combat);
    const soak = RollRecord.entries.find((r) => r.kind === "roll" && r.type === "soak");
    expect(soak).toMatchObject({ actorName: "Zombie", userId: "gm" }); // no player owns the zombie
    expect(soak.stepsLine.pool).toMatch(/= 3$/); // Stamina 3
    const attack = RollRecord.entries.find((r) => r.kind === "roll" && r.type === "attack");
    expect(attack.stepsLine.pool).toBe("Dexterity 4 · Brawl +2 = 6");
  });

  it("an extra −1 from an effect on the target shows up with its name — the question about Raiden's 3 answers itself", async () => {
    const rolls = await raidenShoots({ opponentMods: [{ type: "difficulty", value: -1, label: "Flanked" }] });
    const attack = rolls.find((r) => r.type === "attack");
    expect(attack.finalDifficulty).toBe(3);
    expect(attack.stepsLine.difficulty).toBe("Bolan Mk.13 (Shotgun) difficulty 6 · point-blank (1.5 yd) −2 · Flanked (on the target) −1 = 3");
  });

  it("the round's events are recorded as well (declaration, range band, resolution)", async () => {
    await raidenShoots();
    const types = RollRecord.entries.filter((e) => e.kind === "event").map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(["range-band", "round-action-start", "resolved"]));
    expect(RollRecord.entries.find((e) => e.type === "range-band").data).toMatchObject({ band: "point-blank", distanceYards: 1.5 });
  });
});

describe("Flank / rear bonuses are asked first (2026-12-16)", () => {
  async function fromBehind(answer) {
    const { SpatialDetector } = await import('../../module/combat/domain/spatial-detector.js');
    vi.spyOn(SpatialDetector, "evaluate").mockReturnValue([
      { conditionId: "rearExposed", label: "Rear Exposed", modifier: { key: "system.modifiers.difficulty", value: -2 }, detail: "target facing 0°, attacker 170° off it" },
      { conditionId: "highGround", label: "High Ground", modifier: { key: "system.modifiers.difficulty", value: -1 }, detail: "elevation 15 vs 0" },
    ]);
    const asked = [];
    globalThis.foundry.applications ??= {};
    globalThis.foundry.applications.api = { DialogV2: { wait: vi.fn(async (cfg) => {
      asked.push(cfg);
      if (answer === "close") return null;
      const btn = cfg.buttons.find((b) => b.action === answer);
      return btn.callback(null, { form: { elements: { pos0: { checked: true } } } });
    }) } };
    globalThis.foundry.utils.escapeHTML ??= (v) => v;
    const raiden = makeActor({ id: "raiden", name: "Raiden", owner: "ana", items: [shotgun()] });
    const zombie = makeActor({ id: "zombie", name: "Zombie" });
    const cR = { ...makeCombatant(raiden, 9), token: { x: 0, y: 0 } };
    const cZ = { ...makeCombatant(zombie, 1), token: { x: 0, y: 100 } };
    const combat = makeCombat([cR, cZ]);
    game.combat = combat;
    game.user = users.ana;
    await WodCombatManager.queueAction(cR, { actionId: "attack-ranged", target: zombie, fireMode: "single" });
    game.user = users.gm;
    await WodCombatManager.resolveRound(combat);
    vi.restoreAllMocks();
    measure = vi.spyOn(WodCombatManager, "measureYards").mockReturnValue(1.5);
    return { asked, attack: RollRecord.entries.find((e) => e.kind === "roll" && e.type === "attack") };
  }

  it("the GM is asked about rear and high ground; kept ones count, marked GM approved", async () => {
    const { asked, attack } = await fromBehind("apply"); // keeps the first (rear), unticks high ground
    expect(asked).toHaveLength(1);
    expect(asked[0].content).toContain("Rear Exposed");
    expect(asked[0].content).toContain("High Ground");
    expect(attack.stepsLine.difficulty).toContain("Rear Exposed (target facing 0°, attacker 170° off it) — GM approved −2");
    expect(attack.stepsLine.difficulty).not.toContain("High Ground");
    expect(attack.finalDifficulty).toBe(3); // 6 − 2 point-blank − 2 rear = 2 → minimum 3
  });

  it("'None' or closing the window → neither counts", async () => {
    for (const answer of ["none", "close"]) {
      RollRecord._reset();
      const { attack } = await fromBehind(answer);
      expect(attack.stepsLine.difficulty).not.toMatch(/Rear Exposed|High Ground/);
      expect(attack.finalDifficulty).toBe(4); // 6 − 2 point-blank
    }
  });
});
