/**
 * PROP-014 — Effect catalog through the public entry points (queueAction / resolveRound).
 * Uses a small inline catalog (the real one is private data in datasource/, ADR-018).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { WodCombatManager } from '../../module/combat/wod-combat-manager.js';
import { WodCombatActionRegistry } from '../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../module/combat/actions/register-actions.js';
import { ManeuverRegistry, registerManeuvers } from '../../module/combat/domain/maneuver-registry.js';
import { RollRecord } from '../../module/record/roll-record.js';
import { setEffectCatalog, castFromEffect, effectNeeds, findEffect, availableEffects, isProposed, durationsFor } from '../../module/combat/domain/effect-catalog.js';

vi.mock('../../module/settings/wod-settings.js', () => ({
  WodSettings: {
    get swiftMode() { return false; }, get cinematicDamage() { return false; },
    get defenseTimeout() { return 30; }, get reverseDeclarationOrder() { return false; },
  },
}));

const CATALOG = {
  effects: [
    { id: "scramble", name: "Scramble Thoughts", group: "Mind", spheres: { mind: 3 }, who: ["targets"],
      base: { others: 3, source: "stated", lines: "M 244" }, durations: [0, 1], defaultDuration: 0,
      mechanic: "modifier", params: { kind: "hinder", on: "dice" }, difficulty: "targetWillpower", resist: "willpower" },
    { id: "empower", name: "Mind Empowerment", group: "Mind", spheres: { mind: 1 }, who: ["self"],
      base: { self: 1, source: "stated" }, durations: [0, 1], defaultDuration: 1, mechanic: "traitBoost" },
    { id: "fireball", name: "Fireball", group: "Forces", spheres: { forces: 3, prime: 2 }, who: ["targets", "area"],
      base: { others: 3, source: "stated" }, durations: [0], mechanic: "damage" },
    { id: "spot", name: "Spot Weakness", group: "Entropy", spheres: { entropy: 1 }, who: ["self"], sensory: true,
      base: { self: 1, source: "stated" }, durations: [0], mechanic: "modifier", params: { kind: "help", on: "difficulty", max: 3, uses: "attack" } },
    { id: "alter", name: "Alter Probability", group: "Entropy", spheres: { entropy: 2 }, who: ["self", "targets"],
      base: { self: 1, others: 2, source: "proposed" }, durations: [0, 1, 2], mechanic: "modifier", params: { kinds: ["help", "hinder"], on: ["dice", "difficulty"] } },
    { id: "sleep", name: "Sleep Spell (compel)", group: "Life", spheres: { life: 3 }, who: ["targets"],
      base: { others: 2, source: "stated" }, durations: [0, 1], defaultDuration: 0, mechanic: "condition",
      params: { condition: "unconscious" }, resist: "willpowerContest" },
    { id: "ward", name: "Thicken Space", group: "Correspondence", spheres: { correspondence: 2 }, who: ["self", "area"],
      base: { self: 1, source: "stated" }, durations: [0], mechanic: "ward" },
    { id: "teleport", name: "Teleport", group: "Correspondence", spheres: { correspondence: 3 }, who: ["self", "targets"],
      base: { self: 1, source: "stated" }, durations: [0], mechanic: "narrative",
      subjects: [{ id: "person", label: "A person", spheres: { correspondence: 3, life: 3 } },
        { id: "complex-object", label: "A machine", spheres: { correspondence: 3, matter: 3 } }] },
    { id: "refuel", name: "Refuel a Locus", group: "Prime", spheres: { prime: 2 }, who: ["self"],
      base: { self: 1, source: "stated" }, difficulty: { fixed: 6 }, durations: [0], mechanic: "narrative" },
    { id: "recharge", name: "Recharge a Periapt", group: "Prime", spheres: { prime: 3 }, who: ["self"], subjectAlways: true,
      subjects: [{ id: "tass", label: "Tass", spheres: { prime: 3 } }, { id: "living", label: "Living", spheres: { prime: 5 } }],
      base: { others: 2, source: "stated" }, durations: [0], mechanic: "narrative" },
    { id: "sideways", name: "Step Sideways", group: "Spirit", spheres: { spirit: 3 }, who: ["self"],
      base: { chart: "gauntlet", by: "gm", source: "stated" }, durations: [0], mechanic: "narrative", difficulty: "gauntlet" },
  ],
  charts: {
    gauntlet: [
      { label: "Node", value: 1, difficulty: 3 }, { label: "Deep Wilderness", value: 2, difficulty: 5 },
      { label: "Rural", value: 3, difficulty: 6 }, { label: "Most Urban", value: 4, difficulty: 7, default: true },
      { label: "Downtown", value: 5, difficulty: 8 }, { label: "Technocracy Lab", value: 5, difficulty: 9 },
    ],
  },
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
const areteRolls = () => rollCalls.filter((r) => r.rollType === "arete");

const sphere = (rating) => ({ name: "x", rating: String(rating) });
function makeMage({ id, name, spheres = {}, enlightenment = 3, wpPermanent = 5 }) {
  const flags = { wodsystem: {} };
  const levels = Array.from({ length: 7 }, (_, i) => ({ index: i, name: `L${i}`, penalty: 0, damageType: null, marked: false }));
  const effects = [];
  const actor = {
    id, name, type: "Mage",
    system: {
      attributes: { strength: 2, dexterity: 3, stamina: 2, wits: 3, perception: 3 }, abilities: {},
      spheres: Object.fromEntries(["correspondence", "entropy", "forces", "life", "matter", "mind", "prime", "spirit", "time"].map((k) => [k, sphere(spheres[k] ?? 0)])),
      advantages: { enlightenment: { current: String(enlightenment) }, primalEnergy: { current: "5" }, paradox: { current: "0" } },
      combat: {},
      miscellaneous: {
        health: { maximum: 7, levels, derived: { currentPenalty: 0, totalDamage: 0, isIncapacitated: false, isDead: false } },
        willpower: { permanent: wpPermanent, temporary: String(wpPermanent) },
        backgrounds: [{ name: "Avatar/ Genius", value: 3 }],
      },
    },
    items: [], effects,
    update: vi.fn(async (data) => { for (const [p, v] of Object.entries(data)) foundry.utils.setProperty(actor, p, v); }),
    createEmbeddedDocuments: vi.fn(async (_t, docs) => { const made = docs.map((d, i) => ({ ...d, id: `ae-${effects.length + i}` })); effects.push(...made); return made; }),
    deleteEmbeddedDocuments: vi.fn(async () => {}),
    testUserPermission: vi.fn(() => true),
    getFlag: vi.fn((s, k) => flags[s]?.[k] ?? null),
    setFlag: vi.fn(async (s, k, v) => { flags[s] ??= {}; flags[s][k] = v; }),
    unsetFlag: vi.fn(async (s, k) => { delete flags[s]?.[k]; }),
  };
  effects.get = (eid) => effects.find((e) => e.id === eid);
  actor.items.get = () => null;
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
});

const RATINGS = { mind: 3, forces: 3, prime: 2, entropy: 2, spirit: 3, life: 3, time: 4 };

/** Ana casts a catalog Effect; the round resolves with the GM's decision. */
async function castEffect(effectId, { targets = (w) => [w.thug], choices = {}, decision = {}, thugOpts = {}, anaOpts = {} } = {}) {
  const ana = makeMage({ id: "ana", name: "Ana", spheres: RATINGS, ...anaOpts });
  const thug = makeMage({ id: "thug", name: "Thug", enlightenment: 0, ...thugOpts });
  const thug2 = makeMage({ id: "thug2", name: "Thug 2", enlightenment: 0 });
  const cA = makeCombatant(ana, 9);
  const combat = makeCombat([cA, makeCombatant(thug, 5), makeCombatant(thug2, 4)]);
  game.combat = combat;
  const tlist = targets({ ana, thug, thug2 });
  const onSelf = !tlist.length;
  const cast = castFromEffect(findEffect(effectId), RATINGS, { onSelf, ...choices });
  const declared = await WodCombatManager.queueAction(cA, { actionId: "cast-effect", target: tlist[0] ?? null, cast: { ...cast, effectChoices: choices, targets: tlist } });
  if (declared?.error) return { declared, ana, thug, thug2 };
  const decl = WodCombatManager.getActionQueue(combat).find((d) => d.actionId === "cast-effect");
  const round = await WodCombatManager.resolveRound(combat, { castDecisions: new Map([[decl.id, { vulgarity: "coincidental", ...decision }]]) });
  return { declared, decl, ana, thug, thug2, res: round.resolutions.find((r) => r.actionId === "cast-effect") };
}

describe("Effect catalog — successes needed (PROP-014)", () => {
  it("base + 1 per extra target + 1 per Duration level; an area costs no extra targets", () => {
    const fb = findEffect("fireball");
    expect(effectNeeds(fb, { onSelf: false, targetCount: 3 })).toMatchObject({ base: 3, total: 5 });
    expect(effectNeeds(fb, { onSelf: false, targetCount: 3, area: true })).toMatchObject({ total: 3 });
    expect(effectNeeds(findEffect("alter"), { onSelf: false, targetCount: 1, durationLevel: 2 })).toMatchObject({ base: 2, total: 4 });
    expect(effectNeeds(findEffect("alter"), { onSelf: true })).toMatchObject({ total: 1 });
  });

  it("only Effects the caster's Spheres allow; proposed bases are marked", () => {
    expect(availableEffects({ mind: 1 }).map((e) => e.id)).toEqual(["empower"]);
    expect(isProposed(findEffect("alter"))).toBe(true);
    expect(isProposed(findEffect("fireball"))).toBe(false);
  });

  it("an Effect that only works on others needs a target", async () => {
    const { declared } = await castEffect("scramble", { targets: () => [] });
    expect(declared.error).toMatch(/target/i);
  });

  it("an Effect only for the caster ignores the targets", async () => {
    outcomes = [{ successes: 1 }];
    const { decl } = await castEffect("empower");
    expect(decl.cast).toMatchObject({ onSelf: true, needed: 1 });
    expect(decl.cast.targets.map((t) => t.actorId)).toEqual(["ana"]);
  });
});

describe("Effect catalog — difficulty and resolution (PROP-014)", () => {
  it("Mind on one unwilling target: difficulty = their Willpower (min 4) + fast-casting; needs the Effect's base", async () => {
    outcomes = [{ successes: 3 }];
    const { res, thug } = await castEffect("scramble", { thugOpts: { wpPermanent: 6 }, decision: { aware: false } });
    expect(areteRolls()[0].difficulty).toBe(7); // Willpower 6 + 1 fast-casting (no coincidental/vulgar)
    expect(res.cast).toMatchObject({ success: true, needed: 3 });
    expect(thug.effects).toHaveLength(1);
    expect(thug.effects[0].changes[0]).toMatchObject({ key: "system.modifiers.pool", value: "-3" });
  });

  it("…minimum 4, and +3 against a mage", async () => {
    outcomes = [{ successes: 3 }];
    await castEffect("scramble", { thugOpts: { wpPermanent: 2 }, decision: { aware: false } });
    expect(areteRolls()[0].difficulty).toBe(5); // 4 + 1
    rollCalls.length = 0;
    outcomes = [{ successes: 3 }];
    await castEffect("scramble", { thugOpts: { wpPermanent: 5, enlightenment: 2 }, decision: { aware: false } });
    expect(areteRolls()[0].difficulty).toBe(9); // 5 + 3 mage + 1
  });

  it("…against several targets the usual scale applies, and each extra target adds a success", async () => {
    outcomes = [{ successes: 4 }];
    const { res, thug, thug2 } = await castEffect("scramble", { targets: (w) => [w.thug, w.thug2], decision: { aware: false }, anaOpts: { enlightenment: 5 } }); // Arete 5: one roll can reach it (more than her dice would be a ritual)
    expect(areteRolls()[0].difficulty).toBe(7); // Mind 3 + 3 coincidental + 1
    expect(res.cast).toMatchObject({ success: true, neededTotal: 4 });
    expect(thug.effects).toHaveLength(1);
    expect(thug2.effects).toHaveLength(1);
  });

  it("an area Effect reaches everyone targeted with no extra successes; the GM applies a mechanic not built yet", async () => {
    outcomes = [{ successes: 3 }];
    const { res } = await castEffect("fireball", { targets: (w) => [w.thug, w.thug2], choices: { area: true } });
    expect(res.cast).toMatchObject({ success: true, neededTotal: 3 });
    expect(res.cast.resultText).toMatch(/Fireball — 3 successes, the GM applies it, everyone in the area/);
  });

  it("Spot Weakness: −1 difficulty per success, at most −3", async () => {
    outcomes = [{ successes: 5 }];
    const { ana } = await castEffect("spot", { targets: () => [] });
    // attacks only (Magick Enhances Violence): the marker holds the −3 for every attack while it lasts
    expect(ana.effects[0].flags.wodsystem.castEffect.nextAttack).toMatchObject({ on: "difficulty", value: -3 });
  });

  it("Step Sideways: the GM's place on the Gauntlet chart sets the difficulty and the successes needed", async () => {
    outcomes = [{ successes: 5 }];
    const { res } = await castEffect("sideways", { targets: () => [], decision: { chartPick: 4 }, anaOpts: { enlightenment: 5 } }); // Downtown; Arete 5: one roll can reach it (more than her dice would be a ritual)
    expect(areteRolls()[0].difficulty).toBe(9); // Gauntlet 8 + 1 fast-casting
    expect(res.cast).toMatchObject({ success: true, needed: 5 });
  });

  it("…until the GM picks, Most Urban", async () => {
    outcomes = [{ successes: 4 }];
    const { decl, res } = await castEffect("sideways", { targets: () => [], anaOpts: { enlightenment: 5 } }); // Arete 5: one roll can reach it (more than her dice would be a ritual)
    expect(decl.cast.needed).toBe(4);
    expect(areteRolls()[0].difficulty).toBe(8); // 7 + 1
    expect(res.cast.success).toBe(true);
  });
});

describe("Effect catalog — the rulebook first (2026-12-16)", () => {
  it("successes: 1 on yourself, at least 2 on someone or something else — an area counts as something else", () => {
    const ward = findEffect("ward");
    expect(effectNeeds(ward, { onSelf: true })).toMatchObject({ total: 1 });
    expect(effectNeeds(ward, { onSelf: true, area: true })).toMatchObject({ total: 2 });
    // an Effect only for the caster stays on her, whoever is targeted
    expect(effectNeeds(findEffect("empower"), { onSelf: false, targetCount: 2 })).toMatchObject({ total: 1 });
  });

  it("what a Teleport moves sets its Spheres: a person needs Life 3, a machine Matter 3; alone, Correspondence 3", () => {
    const tp = findEffect("teleport");
    expect(castFromEffect(tp, { correspondence: 3 }, { onSelf: true }).spheres).toEqual({ correspondence: 3 });
    expect(castFromEffect(tp, { correspondence: 3, life: 3 }, { onSelf: false, subject: "person" }).spheres).toEqual({ correspondence: 3, life: 3 });
    const machine = castFromEffect(tp, { correspondence: 3, matter: 3 }, { onSelf: false, subject: "complex-object" });
    expect(machine.spheres).toEqual({ correspondence: 3, matter: 3 });
    expect(machine.effect.subject).toEqual({ id: "complex-object", label: "A machine" });
  });

  it("Mind: a target who knows she's under attack rolls Willpower (difficulty 6) — an Effect naming no book rule gets HDYDT's all-or-nothing (PROP-016 decision 1)", async () => {
    outcomes = [{ successes: 4 }, { successes: 5 }]; // the caster's Arete, then her Willpower
    const { res } = await castEffect("scramble", { thugOpts: { wpPermanent: 6 } });
    const resist = rollCalls.find((r) => r.rollType === "resist-magick");
    expect(resist).toMatchObject({ pool: 6, difficulty: 6 });
    expect(res.cast).toMatchObject({ success: true });
    // a narrative Effect is resisted too (code review Group 2): 5 > 4 — she shrugs it off
    expect(res.cast.resisted).toEqual([expect.objectContaining({ name: "Thug", successes: 5, kind: "contest", beats: true })]);
    expect(res.cast.applied).toEqual([expect.objectContaining({ name: "Thug", applied: false, resisted: true })]);
  });

  it("…if she doesn't know, she suffers the full Effect: no roll", async () => {
    outcomes = [{ successes: 3 }];
    const { res } = await castEffect("scramble", { decision: { aware: false } });
    expect(rollCalls.some((r) => r.rollType === "resist-magick")).toBe(false);
    expect(res.cast).toMatchObject({ success: true });
  });

  it("Life 3 sleep (BoS p.102): she stays awake only by rolling MORE successes than the caster", async () => {
    outcomes = [{ successes: 3 }, { successes: 3 }]; // Arete 3, her Willpower 3: a tie isn't enough
    let r = await castEffect("sleep");
    expect(r.res.cast.resisted).toEqual([expect.objectContaining({ successes: 3, kind: "contest", beats: false })]);
    expect(r.res.cast.applied.some((a) => a.name === "Thug" && a.resisted)).toBe(false);
    rollCalls.length = 0;
    outcomes = [{ successes: 3 }, { successes: 4 }];
    r = await castEffect("sleep");
    expect(r.res.cast.applied).toEqual([expect.objectContaining({ name: "Thug", applied: false, resisted: true })]);
    expect(r.thug.effects).toHaveLength(0);
  });
});

describe("Effect catalog — groups A and D (2026-12-16)", () => {
  it("a difficulty the book fixes (Refuel a Locus: 6) replaces Sphere + classification; modifiers still apply", async () => {
    outcomes = [{ successes: 2 }];
    const { res } = await castEffect("refuel", { targets: () => [] });
    expect(areteRolls()[0].difficulty).toBe(7); // 6 + 1 fast-casting
    expect(res.cast).toMatchObject({ success: true, needed: 1 });
  });

  it("the source picker works on your own casts when the Effect asks for it (Periapt: a living being is Prime 5)", () => {
    const e = findEffect("recharge");
    expect(castFromEffect(e, { prime: 5 }, { onSelf: true, subject: "living" }).spheres).toEqual({ prime: 5 });
    expect(castFromEffect(e, { prime: 3 }, { onSelf: true }).spheres).toEqual({ prime: 3 });
  });

  it("Delayed Activation (BoS p.272): Time 4 joins the Spheres, +1 success per step; it doesn't go off now", async () => {
    const e = findEffect("fireball");
    expect(effectNeeds(e, { onSelf: false, delayLevel: 2 })).toMatchObject({ total: 5 }); // 3 + a day
    const built = castFromEffect(e, { forces: 3, prime: 2, time: 4 }, { onSelf: false, delayLevel: 1 });
    expect(built.spheres).toEqual({ forces: 3, prime: 2, time: 4 });
    expect(built.effect).toMatchObject({ delay: 1, delayLabel: "for a scene" });
    outcomes = [{ successes: 4 }];
    const { res, decl, thug } = await castEffect("scramble", { choices: { delayLevel: 1 }, decision: { aware: false }, anaOpts: { enlightenment: 5 } }); // Arete 5: one roll can reach it (more than her dice would be a ritual)
    expect(decl.cast.needed).toBe(4); // 3 + a scene
    expect(res.cast).toMatchObject({ success: true });
    expect(res.cast.resultText).toMatch(/hangs for a scene/);
    expect(thug.effects).toHaveLength(0);
  });
});

describe("Sharing a perception (HDYDT p.54) and buying any Duration (2026-12-16)", () => {
  it("shared a yard or two away: +Mind 2, the caster perceives too, each other character +1 success", async () => {
    outcomes = [{ successes: 2 }];
    const { decl, res, ana, thug } = await castEffect("spot", { choices: { share: "near" } });
    expect(decl.cast.spheres).toEqual({ entropy: 1, mind: 2 });
    expect(decl.cast.targets.map((t) => t.name)).toEqual(["Ana", "Thug"]);
    expect(res.cast.neededTotal).toBe(2); // 1 for herself + 1 for Thug
    expect(res.cast.success).toBe(true);
    for (const a of [ana, thug]) expect(a.effects.some((e) => e.flags?.wodsystem?.castEffect?.nextAttack)).toBe(true);
  });

  it("farther needs Correspondence 2 as well — without it she can't declare it", async () => {
    expect(castFromEffect(findEffect("spot"), RATINGS, { share: "far" })).toMatchObject({ spheres: { entropy: 1, mind: 2, correspondence: 2 }, effect: { spheresUnmet: true } });
    const { declared } = await castEffect("spot", { choices: { share: "far" } });
    expect(declared.error).toMatch(/ 0, not 2/); // the mock names every Sphere "x"
  });

  it("not shared: a perception stays the caster's own, whoever was targeted", async () => {
    const { decl } = await castEffect("spot");
    expect(decl.cast.targets.map((t) => t.name)).toEqual(["Ana"]);
    expect(decl.cast.spheres).toEqual({ entropy: 1 });
  });

  it("any Effect can buy a longer Duration, one success per level", async () => {
    expect(durationsFor(findEffect("spot")).map((d) => d.level)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(effectNeeds(findEffect("spot"), { onSelf: true, durationLevel: 1 })).toMatchObject({ total: 2 });
    const { decl } = await castEffect("spot", { targets: () => [], choices: { durationLevel: 1 } });
    expect(decl.cast.extraDuration).toBe(1);
  });
});

describe("Reaching the targets (book range; HDYDT p.54) — 2026-12-16", () => {
  it("a shared perception with the reach Spheres the window worked out: Mind 2, Correspondence 2 far away", async () => {
    outcomes = [{ successes: 2 }];
    const { decl, res } = await castEffect("spot", { choices: { share: true, reach: { mind: 2 } } });
    expect(decl.cast.spheres).toEqual({ entropy: 1, mind: 2 });
    expect(decl.cast.targets.map((t) => t.name)).toEqual(["Ana", "Thug"]);
    expect(decl.cast.effectChoices).toMatchObject({ share: true, reach: { mind: 2 } });
    expect(res.cast.success).toBe(true);
  });

  it("out of sight: Correspondence joins the Spheres (refused when she lacks it)", async () => {
    const built = castFromEffect(findEffect("scramble"), { mind: 3, correspondence: 3 }, { onSelf: false, reach: { correspondence: 3 } });
    expect(built.spheres).toEqual({ mind: 3, correspondence: 3 });
    expect(built.effect.spheresUnmet).toBeFalsy();
    const { declared } = await castEffect("scramble", { choices: { reach: { correspondence: 3 } }, decision: { aware: false } });
    expect(declared.error).toMatch(/ 0, not 3/);
  });
});
