/**
 * PROP-016 / 19-2 — the GM's book picks reach the roll, through queueAction → resolveRound.
 * Inline catalog (the real one is private, ADR-018).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { WodCombatManager } from '../../module/combat/wod-combat-manager.js';
import { WodCombatActionRegistry } from '../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../module/combat/actions/register-actions.js';
import { ManeuverRegistry, registerManeuvers } from '../../module/combat/domain/maneuver-registry.js';
import { RollRecord } from '../../module/record/roll-record.js';
import { setEffectCatalog, castFromEffect, findEffect, setRememberedRulings } from '../../module/combat/domain/effect-catalog.js';

vi.mock('../../module/settings/wod-settings.js', () => ({
  WodSettings: {
    get swiftMode() { return false; }, get cinematicDamage() { return false; },
    get defenseTimeout() { return 30; }, get reverseDeclarationOrder() { return false; },
    get bitOfSpirit() { return !!globalThis.__bitOfSpirit; },
  },
}));

const PROCEDURES = [
  { id: "mind-resist", key: "mindResist", label: "Resisting Mind magick", options: [
    { source: "HDYDT", value: "allOrNothing", cite: "HDYDT p.117" }, { source: "core", value: "subtract", cite: "M 2423" }] },
  { id: "mind-difficulty", key: "mindDifficulty", label: "Mind difficulty", options: [
    { source: "HDYDT", value: "hdydt", cite: "HDYDT p.116" }, { source: "core", value: "core", cite: "S 507" }] },
  { id: "ward-paradox", key: "wardParadox", label: "Ward Paradox", options: [
    { source: "HDYDT", value: "ward", cite: "HDYDT p.98" }, { source: "core", value: "standard", cite: "M 2720" }] },
];

const CATALOG = {
  procedures: PROCEDURES,
  effects: [
    { id: "dazzle", name: "Dazzle", spheres: { mind: 3 }, who: ["targets"], base: { others: 2 }, mechanic: "condition",
      params: { condition: "stunned" }, difficulty: "targetWillpower", resist: "willpower", procedures: ["mind-resist", "mind-difficulty"] },
    { id: "ward5", name: "Great Ward", spheres: { correspondence: 5 }, who: ["self"], base: { self: 1 }, mechanic: "narrative",
      isWard: true, procedures: ["ward-paradox"] },
    { id: "mountain", name: "Moving Mountains", spheres: { correspondence: 3 }, who: ["self"], base: { self: 1 }, mechanic: "narrative",
      paradoxMin: { success: 5, botch: 6 } },
    // a laptop: HDYDT Matter 4, the house ruling Matter 3
    { id: "laptop", name: "Ward a Laptop", spheres: { matter: 4 }, who: ["targets"], base: { others: 2 }, mechanic: "narrative",
      rulings: [{ id: "laptop-matter", label: "Matter rank for a computer", options: [
        { source: "HDYDT", patch: { spheres: { matter: 4 } }, cite: "HDYDT p.98" },
        { source: "house", label: "House ruling", patch: { spheres: { matter: 3 } }, cite: "Project Lead" },
      ] }] },
    // HDYDT gives two answers: no default
    { id: "extent", name: "Ward Extent", spheres: { prime: 2 }, who: ["self", "targets"], base: { self: 1, others: 2 }, mechanic: "narrative",
      rulings: [{ id: "extent-cost", label: "Ward extent cost", options: [
        { id: "text", source: "HDYDT", label: "HDYDT text", patch: { base: { self: 4, others: 4 } }, cite: "HDYDT p.100" },
        { id: "chart", source: "HDYDT", label: "HDYDT chart", patch: { base: { self: 1, others: 2 } }, cite: "HDYDT p.101" },
      ] }] },
    // a Prime 1 Effect (for "A Bit of Spirit?")
    { id: "sense", name: "Sense Quintessence", spheres: { prime: 1 }, who: ["self"], base: { self: 1 }, mechanic: "narrative" },
    // illusions (HDYDT "I Disbelieve!")
    { id: "phantasm", name: "Mental Illusion", spheres: { mind: 3 }, who: ["targets"], base: { others: 2 }, mechanic: "narrative", illusion: "mental" },
    { id: "hologram", name: "Physical Illusion", spheres: { prime: 2 }, who: ["targets"], base: { others: 2 }, mechanic: "narrative", illusion: "physical" },
    // code review Group 2: a master feat — HDYDT's Paradox minimum, none under core
    { id: "feat", name: "Spatial Warp", spheres: { correspondence: 3 }, who: ["self"], base: { self: 1 }, mechanic: "narrative",
      paradoxMin: { success: 5, botch: 6 },
      rulings: [{ id: "feat-paradox", label: "Master feat Paradox", options: [
        { source: "HDYDT", patch: { paradoxMin: { success: 5, botch: 6 } }, cite: "HDYDT p.110" },
        { source: "core", patch: { paradoxMin: null }, cite: "M 222" },
      ] }] },
    // a narrative Mind Effect the target resists
    { id: "nudge", name: "Nudge", spheres: { mind: 2 }, who: ["targets"], base: { others: 2 }, mechanic: "narrative",
      difficulty: "targetWillpower", resist: "willpower", procedures: ["mind-resist", "mind-difficulty"] },
    // Binding a Spirit: HDYDT the spirit's Willpower (and it rolls back at the mage's), core the usual scale + Willpower vs Willpower
    { id: "bind", name: "Bind Spirit", spheres: { spirit: 4 }, who: ["targets"], base: { others: 2 }, mechanic: "narrative",
      difficulty: "targetWillpower", resist: "spiritBinding",
      rulings: [{ id: "bind-diff", label: "Binding difficulty", options: [
        { source: "HDYDT", patch: { difficulty: "targetWillpower" }, cite: "HDYDT p.100" },
        { source: "core", patch: { difficulty: null }, cite: "S 804" },
      ] }] },
    // a fixed difficulty under one book only
    { id: "locus", name: "Refuel a Locus", spheres: { prime: 2 }, who: ["self"], base: { self: 1 }, mechanic: "narrative",
      rulings: [{ id: "locus-diff", label: "Difficulty", options: [
        { source: "HDYDT", patch: { difficulty: { fixed: 8 } }, cite: "HDYDT p.50" },
        { source: "core", patch: { difficulty: null }, cite: "M 1660" },
      ] }] },
  ],
};

const rollCalls = [];
let outcomes = [];
global.WodDicePool = {
  roll: vi.fn(async (ctx) => {
    rollCalls.push({ ...ctx });
    const o = outcomes.shift() ?? { successes: 2 };
    return { successes: o.successes ?? 0, botch: !!o.botch, ones: 0, dice: [], finalPool: ctx.pool, finalDifficulty: ctx.difficulty };
  }),
};
const areteRoll = () => rollCalls.find((r) => r.rollType === "arete");

const sphere = (rating) => ({ name: "x", rating: String(rating) });
function makeMage({ id, name, spheres = {}, enlightenment = 3, wp = 5, practices = "", items = [] }) {
  const flags = { wodsystem: {} };
  const levels = Array.from({ length: 7 }, (_, i) => ({ index: i, name: `L${i}`, penalty: 0, damageType: null, marked: false }));
  const effects = [];
  const actor = {
    id, name, type: "Mage",
    system: {
      attributes: { strength: 2, dexterity: 3, stamina: 2, wits: 3, perception: 3 }, abilities: {},
      spheres: Object.fromEntries(["correspondence", "entropy", "forces", "life", "matter", "mind", "prime", "spirit", "time"].map((k) => [k, sphere(spheres[k] ?? 0)])),
      advantages: { enlightenment: { current: String(enlightenment) }, primalEnergy: { current: "5" }, paradox: { current: "0" } },
      combat: {}, biography: { focus: { practices } },
      miscellaneous: {
        health: { maximum: 7, levels, derived: { currentPenalty: 0, totalDamage: 0, isIncapacitated: false, isDead: false } },
        willpower: { permanent: wp, temporary: String(wp) }, backgrounds: [{ name: "Avatar/ Genius", value: 3 }],
      },
    },
    items: [...items], effects,
    update: vi.fn(async (data) => { for (const [p, v] of Object.entries(data)) foundry.utils.setProperty(actor, p, v); }),
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs), deleteEmbeddedDocuments: vi.fn(async () => {}),
    testUserPermission: vi.fn(() => true),
    getFlag: vi.fn((s, k) => flags[s]?.[k] ?? null), setFlag: vi.fn(async (s, k, v) => { flags[s] ??= {}; flags[s][k] = v; }),
    unsetFlag: vi.fn(async (s, k) => { delete flags[s]?.[k]; }),
  };
  effects.get = (eid) => effects.find((e) => e.id === eid);
  actor.items.get = (iid) => actor.items.find((i) => (i._id ?? i.id) === iid) ?? null;
  return actor;
}
const makeCombatant = (actor, init) => ({ id: `cbt-${actor.id}`, actor, name: actor.name, initiative: init, flags: { wodsystem: {} },
  getFlag: vi.fn(() => null), setFlag: vi.fn(async () => {}), unsetFlag: vi.fn(async () => {}) });
function makeCombat(combatants) {
  const flags = { wodsystem: { actionQueue: [], defenseIntents: [] } };
  const map = new Map(combatants.map((c) => [c.id, c]));
  return {
    id: "combat-1", round: 1,
    combatants: { get: (i) => map.get(i), find: (fn) => combatants.find(fn), forEach: (fn) => combatants.forEach(fn), some: (fn) => combatants.some(fn) },
    getFlag: vi.fn((s, k) => flags[s]?.[k] ?? null), setFlag: vi.fn(async (s, k, v) => { flags[s] ??= {}; flags[s][k] = v; }), unsetFlag: vi.fn(async () => {}),
    system: { swiftMode: false, gmIntercept: false },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  rollCalls.length = 0;
  outcomes = [];
  RollRecord._reset();
  RollRecord.io.writeChunk = vi.fn(async () => true);
  const actions = new WodCombatActionRegistry();
  registerActions(actions);
  const maneuvers = new ManeuverRegistry();
  registerManeuvers(maneuvers);
  game.wod = {
    effects: { getModifiers: vi.fn(() => []), getOpponentModifiers: vi.fn(() => []) },
    coreEffectsManager: { enableCoreEffect: vi.fn(async () => {}), disableCoreEffect: vi.fn(async () => {}), isCoreEffectEnabled: vi.fn(() => false), dropCoreEffectSource: vi.fn(async () => {}) },
    actions, maneuvers, combat: WodCombatManager, record: RollRecord,
  };
  game.user = { id: "gm", name: "GM", isGM: true };
  setEffectCatalog(CATALOG);
  setRememberedRulings({});
  globalThis.__bitOfSpirit = false;
});

const RATINGS = { matter: 4, prime: 2, mind: 3, correspondence: 5 };

async function castEffect(effectId, { onTarget = true, two = false, choices = {}, decision = {}, thugOpts = {}, thug2Opts = {}, anaFlags = {}, anaOpts = {}, castExtra = {} } = {}) {
  const ana = makeMage({ id: "ana", name: "Ana", spheres: RATINGS, ...anaOpts });
  for (const [k, v] of Object.entries(anaFlags)) await ana.setFlag("wodsystem", k, v);
  const thug = makeMage({ id: "thug", name: "Thug", enlightenment: 0, ...thugOpts });
  const thug2 = makeMage({ id: "thug2", name: "Thug 2", enlightenment: 0, ...thug2Opts });
  const cA = makeCombatant(ana, 9);
  const combat = makeCombat([cA, makeCombatant(thug, 5), makeCombatant(thug2, 4)]);
  game.combat = combat;
  const targets = onTarget ? (two ? [thug, thug2] : [thug]) : [];
  const cast = castFromEffect(findEffect(effectId), anaOpts.spheres ?? RATINGS, { onSelf: !onTarget, ...choices });
  const declared = await WodCombatManager.queueAction(cA, { actionId: "cast-effect", target: targets[0] ?? null,
    cast: { ...cast, effectChoices: { ...choices }, targets, ...castExtra } });
  const decl = WodCombatManager.getActionQueue(combat).find((d) => d.actionId === "cast-effect");
  const round = await WodCombatManager.resolveRound(combat, { castDecisions: new Map([[decl.id, { vulgarity: "coincidental", ...decision }]]) });
  return { declared, decl, thug, res: round.resolutions.find((r) => r.actionId === "cast-effect") };
}

describe("19-2 — the GM's book picks reach the roll", () => {
  it("the declaration keeps the cast window's choices, cleaned", async () => {
    const { decl } = await castEffect("laptop", { choices: { durationLevel: "2", subject: "x".repeat(100), junk: 1 } });
    expect(decl.cast.effectChoices).toEqual({ area: false, durationLevel: 2, chartPick: null, kind: null, on: null, subject: "x".repeat(40), delayLevel: 0, share: null, reach: {} });
  });

  it("by default HDYDT applies: Matter 4 sets the difficulty (4 + 3, +1 fast-casting = 8); chat records the book", async () => {
    const { res } = await castEffect("laptop");
    expect(areteRoll().difficulty).toBe(8);
    expect(res.cast.books).toEqual([{ id: "laptop-matter", label: "Matter rank for a computer", source: "HDYDT" }]);
  });

  it("the GM picks the house ruling: Matter 3, difficulty 7 (with fast-casting)", async () => {
    const { res } = await castEffect("laptop", { decision: { rulingPicks: { "laptop-matter": "house" } } });
    expect(areteRoll().difficulty).toBe(7);
    expect(res.cast.books[0].source).toBe("House ruling");
  });

  it("a pick changes the successes needed", async () => {
    outcomes = [{ successes: 3 }];
    let r = await castEffect("extent", { decision: { rulingPicks: { "extent-cost": "text" } }, anaOpts: { enlightenment: 5 } }); // Arete 5: one roll can reach it (more than her dice would be a ritual)
    expect(r.res.cast).toMatchObject({ needed: 4, success: false });
    rollCalls.length = 0;
    outcomes = [{ successes: 3 }];
    r = await castEffect("extent", { decision: { rulingPicks: { "extent-cost": "chart" } } });
    expect(r.res.cast).toMatchObject({ needed: 2, success: true });
  });

  it("the GM's own successes override still wins over the picked book", async () => {
    const { res } = await castEffect("extent", { decision: { rulingPicks: { "extent-cost": "text" }, needed: 1 } });
    expect(res.cast.needed).toBe(1);
  });

  it("a fixed difficulty under one book only: HDYDT 8 (+1 fast-casting), core back to Sphere + 3 (+1)", async () => {
    await castEffect("locus", { onTarget: false });
    expect(areteRoll().difficulty).toBe(9);
    rollCalls.length = 0;
    await castEffect("locus", { onTarget: false, decision: { rulingPicks: { "locus-diff": "core" } } });
    expect(areteRoll().difficulty).toBe(6);
  });

  it("the Roll Record logs the books used", async () => {
    const log = vi.spyOn(RollRecord, "log");
    await castEffect("laptop", { decision: { rulingPicks: { "laptop-matter": "house" } } });
    expect(log).toHaveBeenCalledWith("magick", "book-rulings", expect.objectContaining({ picks: [expect.objectContaining({ source: "House ruling" })], pending: false }));
  });
});

describe("19-3 — remembered picks reach the roll", () => {
  it("a pick remembered for the world applies with no pick on the cast", async () => {
    setRememberedRulings({ "laptop-matter": { pick: "house", label: "Matter rank for a computer", optionLabel: "House ruling" } });
    const { res } = await castEffect("laptop");
    expect(areteRoll().difficulty).toBe(7); // Matter 3 + 3 + 1 fast-casting
    expect(res.cast.books[0].source).toBe("House ruling");
  });
});

describe("19-4 — Mind difficulty under the picked book", () => {
  it("one ordinary target: her Willpower, minimum 4 (both books)", async () => {
    await castEffect("dazzle", { thugOpts: { wp: 3 } });
    expect(areteRoll().difficulty).toBe(5); // 4 + 1 fast-casting
  });

  it("a mage target: Willpower +3, detected from her Arete", async () => {
    await castEffect("dazzle", { thugOpts: { enlightenment: 3, wp: 5 } });
    expect(areteRoll().difficulty).toBe(9); // 5 + 3 + 1
  });

  it("the GM says the target is an elder / has Dominate: +5 under HDYDT", async () => {
    await castEffect("dazzle", { thugOpts: { wp: 3 }, decision: { mindTier: "elder" } });
    expect(areteRoll().difficulty).toBe(10); // 4 + 5 + 1
  });

  it("…but core has no +5: an elder counts as Night-Folk (+3)", async () => {
    await castEffect("dazzle", { thugOpts: { wp: 3 }, decision: { mindTier: "elder", rulingPicks: { "mind-difficulty": "core" } } });
    expect(areteRoll().difficulty).toBe(8); // 4 + 3 + 1
  });

  it("a group with a mage, HDYDT: 8 if subtle, 10 if blatant (past 10: one more success)", async () => {
    await castEffect("dazzle", { two: true, thug2Opts: { enlightenment: 3 } });
    expect(areteRoll().difficulty).toBe(9); // 5 + 3 + 1
    rollCalls.length = 0;
    const { res } = await castEffect("dazzle", { two: true, thug2Opts: { enlightenment: 3 }, decision: { blatant: true } });
    expect(areteRoll().difficulty).toBe(10); // 5 + 5 + 1 → 11: 10 and one more success
    expect(res.cast.neededTotal ?? res.cast.needed).toBeGreaterThan(3);
  });

  it("a group, core: the usual scale (Mind 3 + 3 coincidental)", async () => {
    await castEffect("dazzle", { two: true, thug2Opts: { enlightenment: 3 }, decision: { rulingPicks: { "mind-difficulty": "core" } } });
    expect(areteRoll().difficulty).toBe(7); // 3 + 3 + 1
  });

  it("a group of ordinary people, HDYDT: the usual scale too", async () => {
    await castEffect("dazzle", { two: true });
    expect(areteRoll().difficulty).toBe(7);
  });
});

describe("19-4 — resisting Mind magick under the picked book", () => {
  it("HDYDT (default): all or nothing — more successes than the caster shrugs it off", async () => {
    outcomes = [{ successes: 3 }, { successes: 4 }]; // Arete 3, then her Willpower 4
    const { res } = await castEffect("dazzle");
    expect(res.cast.success).toBe(true);
    expect(res.cast.resisted).toEqual([expect.objectContaining({ kind: "contest", what: "mind", beats: true })]);
    expect(res.cast.applied).toEqual([expect.objectContaining({ name: "Thug", applied: false, resisted: true })]);
  });

  it("HDYDT: a tie isn't enough — she suffers the full Effect, nothing subtracted", async () => {
    outcomes = [{ successes: 3 }, { successes: 3 }];
    const { res } = await castEffect("dazzle");
    expect(res.cast.successes).toBe(3);
    expect(res.cast.applied.some((a) => a.resisted)).toBe(false);
  });

  it("core: a dodge — rolled first, each success takes one off", async () => {
    outcomes = [{ successes: 2 }, { successes: 3 }]; // her Willpower, then Arete
    const { res } = await castEffect("dazzle", { decision: { rulingPicks: { "mind-resist": "core" } } });
    expect(res.cast.resisted).toEqual([expect.objectContaining({ kind: "dodge", successes: 2 })]);
    expect(res.cast.success).toBe(false); // 3 − 2 = 1 < 2
  });

  it("unaware (the GM unticks it): no roll under either book", async () => {
    outcomes = [{ successes: 3 }];
    const { res } = await castEffect("dazzle", { decision: { aware: false } });
    expect(rollCalls.some((r) => r.rollType === "resist-magick")).toBe(false);
    expect(res.cast.resisted).toEqual([]);
  });
});

describe("19-4 — Paradox under the picked book", () => {
  it("a ward, HDYDT: one per dot of the highest Sphere, +1 witnessed — and no backlash even past 5", async () => {
    outcomes = [{ successes: 3 }];
    const { res } = await castEffect("ward5", { onTarget: false, decision: { vulgarity: "vulgar-witnessed" } });
    expect(res.cast.paradox).toBe(6);
    expect(res.cast.backlash).toBe(false);
  });

  it("a ward, core: one point for a successful vulgar Effect", async () => {
    outcomes = [{ successes: 3 }];
    const { res } = await castEffect("ward5", { onTarget: false, decision: { vulgarity: "vulgar", rulingPicks: { "ward-paradox": "core" } } });
    expect(res.cast.paradox).toBe(1);
  });

  it("a master feat: at least 5 Paradox on a vulgar success, at least 6 on a botch", async () => {
    outcomes = [{ successes: 3 }];
    let r = await castEffect("mountain", { onTarget: false, decision: { vulgarity: "vulgar" } });
    expect(r.res.cast.paradox).toBe(5);
    outcomes = [{ successes: 0, botch: true }];
    r = await castEffect("mountain", { onTarget: false, decision: { vulgarity: "vulgar" } });
    expect(r.res.cast.paradox).toBe(6); // 1 + 3 would be 4
  });

  it("coincidental: no minimum", async () => {
    outcomes = [{ successes: 3 }];
    const { res } = await castEffect("mountain", { onTarget: false });
    expect(res.cast.paradox).toBe(0);
  });
});

describe("19-4 — compelling against their will", () => {
  it("an ordinary target: a drastic act is Willpower +3 (both books)", async () => {
    await castEffect("dazzle", { thugOpts: { wp: 4 }, decision: { compel: true } });
    expect(areteRoll().difficulty).toBe(8); // 4 + 3 + 1
  });

  it("a mage, HDYDT: a further +3 on top (past the usual limits → thresholds)", async () => {
    const { res } = await castEffect("dazzle", { thugOpts: { enlightenment: 3, wp: 4 }, decision: { compel: true } });
    expect(areteRoll().difficulty).toBe(10); // 4 + 3 + 3 + 1 = 11 → 10, one more success
    expect(res.cast.neededTotal ?? res.cast.needed).toBe(3);
  });

  it("a mage, core: +3 only (core doesn't say they stack)", async () => {
    await castEffect("dazzle", { thugOpts: { enlightenment: 3, wp: 4 }, decision: { compel: true, rulingPicks: { "mind-difficulty": "core" } } });
    expect(areteRoll().difficulty).toBe(8); // 4 + 3 + 1
  });
});

describe("HDYDT optional rule \"A Bit of Spirit?\" (p.12)", () => {
  it("off by default: a Prime 1 Effect is difficulty 1 + 3 (+1 fast-casting) = 5", async () => {
    await castEffect("sense", { onTarget: false, decision: { bitOfSpirit: true } });
    expect(areteRoll().difficulty).toBe(5);
  });

  it("setting on, the GM ticks it: Spirit 2 becomes the highest Sphere — difficulty 6", async () => {
    globalThis.__bitOfSpirit = true;
    await castEffect("sense", { onTarget: false, decision: { bitOfSpirit: true } });
    expect(areteRoll().difficulty).toBe(6);
  });

  it("setting on, no tick this cast: the mage's last choice (remembered on her) applies", async () => {
    globalThis.__bitOfSpirit = true;
    await castEffect("sense", { onTarget: false, anaFlags: { bitOfSpirit: true } });
    expect(areteRoll().difficulty).toBe(6);
  });

  it("setting on, the GM unticks it for this cast: back to 5", async () => {
    globalThis.__bitOfSpirit = true;
    await castEffect("sense", { onTarget: false, anaFlags: { bitOfSpirit: true }, decision: { bitOfSpirit: false } });
    expect(areteRoll().difficulty).toBe(5);
  });
});

describe("HDYDT \"I Disbelieve!\" (p.129–131)", () => {
  const disbelief = () => rollCalls.find((r) => r.rollType === "disbelieve");
  it("no believability picked: no roll", async () => {
    await castEffect("phantasm");
    expect(disbelief()).toBeUndefined();
  });

  it("a mental illusion rated 'Possible': Willpower at difficulty 6; as many successes as the caster sees through it", async () => {
    outcomes = [{ successes: 2 }, { successes: 2 }];
    const { res } = await castEffect("phantasm", { decision: { disbelief: { level: "possible" } } });
    expect(disbelief()).toMatchObject({ pool: 5, difficulty: 6 });
    expect(res.cast.resisted).toEqual([expect.objectContaining({ kind: "disbelieve", name: "Thug", beats: true })]);
  });

  it("fewer successes than the caster: fooled; more: sees through it ", async () => {
    outcomes = [{ successes: 3 }, { successes: 2 }];
    let { res } = await castEffect("phantasm", { decision: { disbelief: { level: "noWay" } } });
    expect(disbelief().difficulty).toBe(3);
    const find = (x) => JSON.stringify(x).match(/"kind":"disbelieve"[^}]*"beats":(true|false)/)?.[1];
    expect(find(res)).toBe("false");
    rollCalls.length = 0;
    outcomes = [{ successes: 2 }, { successes: 3 }];
    ({ res } = await castEffect("phantasm", { decision: { disbelief: { level: "tooLikely" } } }));
    expect(disbelief().difficulty).toBe(9);
    expect(find(res)).toBe("true");
  });

  it("the GM picks Perception + Alertness: that pool instead", async () => {
    await castEffect("phantasm", { decision: { disbelief: { level: "likely", method: "perception" } } });
    expect(disbelief()).toMatchObject({ pool: 3, difficulty: 8 });
    expect(disbelief().label).toContain("Perception + Alertness");
  });

  it("a physical illusion: Perception + Alertness only, even if Willpower was asked for", async () => {
    await castEffect("hologram", { decision: { disbelief: { level: "possible", method: "willpower" } } });
    expect(disbelief().label).toContain("Perception + Alertness");
  });

  it("the cast fails: nothing to disbelieve", async () => {
    outcomes = [{ successes: 0 }];
    await castEffect("phantasm", { decision: { disbelief: { level: "possible" } } });
    expect(disbelief()).toBeUndefined();
  });
});

describe("Fast-casting exemption (core C 2214–2216; HDYDT p.58)", () => {
  it("an ordinary mage in a fight: +1 (Prime 1: 1 + 3 + 1 = 5)", async () => {
    await castEffect("sense", { onTarget: false });
    expect(areteRoll().difficulty).toBe(5);
  });

  it("martial arts (or Do) as her practice: no +1", async () => {
    await castEffect("sense", { onTarget: false, anaOpts: { practices: "Martial Arts, Meditation" } });
    expect(areteRoll().difficulty).toBe(4);
    rollCalls.length = 0;
    await castEffect("sense", { onTarget: false, anaOpts: { practices: "Do" } });
    expect(areteRoll().difficulty).toBe(4);
  });

  it("a weapon picked as an instrument for this cast: no +1 (other instrument rules still apply)", async () => {
    const sword = { _id: "sw", name: "Katana", type: "weapon", system: { weapon_category: "melee-blade", instrument: { isInstrument: true } } };
    await castEffect("sense", { onTarget: false, anaOpts: { items: [sword] }, castExtra: { instrumentIds: ["sw"] } });
    // no +1 — the record notes why instead (2026-12-16)
    expect(areteRoll().steps.some((st) => /fast.casting/i.test(st.label) && st.op !== "note")).toBe(false);
    expect(areteRoll().steps.find((st) => st.op === "note")?.label).toMatch(/no fast-casting \+1: weapon instrument \(Katana\)/);
  });

  it("the record says why fast-casting was left out: the practice, or the GM's call", async () => {
    await castEffect("sense", { onTarget: false, anaOpts: { practices: "Martial Arts" } });
    expect(areteRoll().steps.find((st) => st.op === "note")?.label).toMatch(/martial-arts practice/);
    expect(areteRoll().difficulty).toBe(4); // the note changes nothing
    rollCalls.length = 0;
    await castEffect("sense", { onTarget: false, decision: { noFastCast: true } });
    expect(areteRoll().steps.find((st) => st.op === "note")?.label).toMatch(/GM's call/);
  });

  it("the GM overrides both ways", async () => {
    await castEffect("sense", { onTarget: false, anaOpts: { practices: "Martial Arts" }, decision: { noFastCast: false } });
    expect(areteRoll().difficulty).toBe(5);
    rollCalls.length = 0;
    await castEffect("sense", { onTarget: false, decision: { noFastCast: true } });
    expect(areteRoll().difficulty).toBe(4);
  });

  it("'do' inside another word isn't a practice", async () => {
    await castEffect("sense", { onTarget: false, anaOpts: { practices: "Voodoo, Dominion" } });
    expect(areteRoll().difficulty).toBe(5);
  });
});

describe("Code review Group 2 (2026-12-16)", () => {
  it("a caster may declare an Effect under any book she can cast: Matter 3 → the house ruling, difficulty 7", async () => {
    const { declared, res } = await castEffect("laptop", { anaOpts: { spheres: { ...RATINGS, matter: 3 } } });
    expect(declared?.error).toBeFalsy();
    expect(areteRoll().difficulty).toBe(7); // Matter 3 + 3, +1 fast-casting
    expect(res.cast.books[0].source).toBe("House ruling");
  });

  it("…but if the GM picks a book whose Spheres she lacks, the cast waits — no roll", async () => {
    const { res } = await castEffect("laptop", { anaOpts: { spheres: { ...RATINGS, matter: 3 } }, decision: { rulingPicks: { "laptop-matter": "HDYDT" } } });
    expect(areteRoll()).toBeUndefined();
    expect(res).toMatchObject({ skipped: true });
    expect(res.skipReason).toMatch(/Spheres/);
  });

  it("an unpicked HDYDT self-contradiction doesn't roll, even when the Round Review was skipped", async () => {
    const { res } = await castEffect("extent");
    expect(areteRoll()).toBeUndefined();
    expect(res).toMatchObject({ skipped: true });
  });

  it("picking core drops HDYDT's Paradox minimum on a master feat", async () => {
    outcomes = [{ successes: 3 }];
    let { res } = await castEffect("feat", { onTarget: false, decision: { vulgarity: "vulgar" } });
    expect(res.cast.paradox).toBe(5);
    outcomes = [{ successes: 3 }];
    ({ res } = await castEffect("feat", { onTarget: false, decision: { vulgarity: "vulgar", rulingPicks: { "feat-paradox": "core" } } }));
    expect(res.cast.paradox).toBe(1);
  });

  it("fields the player adds to her copy of the Effect are ignored (ADR-017)", async () => {
    outcomes = [{ successes: 3 }];
    const forged = { ...castFromEffect(findEffect("sense"), RATINGS, { onSelf: true }).effect, paradoxMin: { success: 0 }, isWard: true, rulingsPending: true, procedures: { wardParadox: "ward" } };
    const { res } = await castEffect("sense", { onTarget: false, decision: { vulgarity: "vulgar" }, castExtra: { effect: forged } });
    expect(res.cast).toMatchObject({ success: true, paradox: 1 });
  });

  it("HDYDT all or nothing: the target of a narrative Mind Effect resists too", async () => {
    outcomes = [{ successes: 3 }, { successes: 4 }]; // Arete, then her Willpower
    const { res } = await castEffect("nudge");
    expect(res.cast.resisted).toEqual([expect.objectContaining({ kind: "contest", beats: true })]);
    expect(res.cast.applied).toEqual([expect.objectContaining({ name: "Thug", applied: false, resisted: true })]);
  });

  it("Binding a Spirit (HDYDT): difficulty is the spirit's Willpower — no Mind minimum, no +3 — and it rolls back at the mage's Willpower", async () => {
    outcomes = [{ successes: 3 }, { successes: 2 }]; // Arete, then the spirit
    const { res } = await castEffect("bind", { anaOpts: { spheres: { spirit: 4 } }, thugOpts: { wp: 3, enlightenment: 2 } });
    expect(areteRoll().difficulty).toBe(4); // Willpower 3 (not 4, not +3), +1 fast-casting
    expect(rollCalls.find((r) => r.rollType === "resist-magick")).toMatchObject({ pool: 3, difficulty: 5 });
    expect(res.cast.resisted).toEqual([expect.objectContaining({ kind: "binding", book: "HDYDT", bound: true })]);
  });

  it("Binding a Spirit (core): the usual difficulty, then Willpower against Willpower; the spirit wins → it breaks free", async () => {
    outcomes = [{ successes: 3 }, { successes: 3 }, { successes: 1 }]; // Arete, the spirit, the mage's Willpower
    const { res } = await castEffect("bind", { anaOpts: { spheres: { spirit: 4 } }, thugOpts: { wp: 3 }, decision: { rulingPicks: { "bind-diff": "core" } } });
    expect(areteRoll().difficulty).toBe(8); // Spirit 4 + 3, +1 fast-casting: the spirit's Willpower base is gone
    expect(rollCalls.find((r) => r.rollType === "resist-magick")).toMatchObject({ pool: 3, difficulty: 6 });
    expect(res.cast.resisted).toEqual([expect.objectContaining({ kind: "binding", book: "core", bound: false })]);
    expect(res.cast.applied).toEqual([expect.objectContaining({ applied: false, resisted: true })]);
  });

  it("fast-casting: the word \"do\" in a sentence isn't the Do practice", async () => {
    await castEffect("sense", { onTarget: false, anaOpts: { practices: "rituals I do at dawn" } });
    expect(areteRoll().difficulty).toBe(5); // Prime 1 + 3, +1 fast-casting still applies
    rollCalls.length = 0;
    await castEffect("sense", { onTarget: false, anaOpts: { practices: "Hypertech, Do" } });
    expect(areteRoll().difficulty).toBe(4);
  });
});
