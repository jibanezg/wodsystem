/**
 * PROP-009 Phase 1 — Cast Effect through the public entry points (queueAction / resolveRound).
 * Characters use the real sheet data layout (Enlightenment, Sphere { rating }, Primal Energy,
 * advantages.paradox, Avatar background).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { WodCombatManager } from '../../module/combat/wod-combat-manager.js';
import { WodCombatActionRegistry } from '../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../module/combat/actions/register-actions.js';
import { ManeuverRegistry, registerManeuvers } from '../../module/combat/domain/maneuver-registry.js';
import { CombatSnapshot } from '../../module/combat/combat-snapshot.js';
import { CastResultApplier } from '../../module/combat/domain/cast-result-applier.js';
import { SoakCalculator } from '../../module/combat/domain/soak-calculator.js';
import { WodActiveEffectProvider } from '../../module/effects/wod-active-effect-provider.js';
import { RollRecord } from '../../module/record/roll-record.js';

vi.mock('../../module/settings/wod-settings.js', () => ({
  WodSettings: {
    get swiftMode() { return false; },
    get cinematicDamage() { return false; },
    get defenseTimeout() { return 30; },
    get reverseDeclarationOrder() { return false; },
    get bitOfSpirit() { return false; },
  },
}));

// Dice: each roll takes the next queued outcome (default 2 successes)
const rollCalls = [];
let outcomes = [];
const mockDicePool = {
  roll: vi.fn(async (ctx) => {
    rollCalls.push({ ...ctx });
    const o = outcomes.shift() ?? { successes: 2 };
    const wp = (ctx.extraModifiers ?? []).filter((m) => m.type === "willpower").reduce((n, m) => n + m.value, 0);
    return { successes: (o.successes ?? 0) + (o.botch ? 0 : wp), botch: !!o.botch, ones: 0, dice: [], finalPool: ctx.pool, finalDifficulty: ctx.difficulty };
  }),
};

const sphere = (rating) => ({ name: "x", rating: String(rating) });
function makeMage({ id, name, spheres = {}, enlightenment = 3, quint = 5, wp = 5, avatar = 3, type = "Mage", items = [], focusInstruments = null }) {
  const flags = { wodsystem: {} };
  const levels = Array.from({ length: 7 }, (_, i) => ({ index: i, name: `L${i}`, penalty: 0, damageType: null, marked: false }));
  const effects = [];
  const actor = {
    id, name, type,
    system: {
      attributes: { strength: 2, dexterity: 3, stamina: 2, wits: 3, perception: 3 },
      abilities: { brawl: 1, athletics: 1 },
      spheres: Object.fromEntries(["correspondence", "entropy", "forces", "life", "matter", "mind", "prime", "spirit", "time"].map((k) => [k, sphere(spheres[k] ?? 0)])),
      advantages: {
        enlightenment: { current: String(enlightenment), maximum: 10 },
        primalEnergy: { current: String(quint), maximum: 3, spent: 0 },
        paradox: { current: "0", maximum: 10, permanent: "0" },
      },
      combat: {},
      miscellaneous: {
        health: { maximum: 7, levels, derived: { currentPenalty: 0, totalDamage: 0, isIncapacitated: false, isDead: false } },
        willpower: { permanent: 5, temporary: String(wp) },
        backgrounds: [{ name: "Avatar/ Genius", value: avatar }],
      },
      ...(focusInstruments ? { biography: { focus: { instruments: focusInstruments } } } : {}),
    },
    items, effects,
    update: vi.fn(async (data) => {
      for (const [path, value] of Object.entries(data)) foundry.utils.setProperty(actor, path, value);
    }),
    createEmbeddedDocuments: vi.fn(async (_type, docs) => {
      const made = docs.map((d, i) => ({ ...d, id: `ae-${effects.length + i}`, disabled: false }));
      effects.push(...made);
      return made;
    }),
    deleteEmbeddedDocuments: vi.fn(async (_type, ids) => {
      for (const id of ids) { const i = effects.findIndex((e) => e.id === id); if (i >= 0) effects.splice(i, 1); }
    }),
    testUserPermission: vi.fn(() => true),
    getFlag: vi.fn((s, k) => flags[s]?.[k] ?? null),
    setFlag: vi.fn(async (s, k, v) => { flags[s] ??= {}; flags[s][k] = v; }),
    unsetFlag: vi.fn(async (s, k) => { delete flags[s]?.[k]; }),
  };
  effects.get = (eid) => effects.find((e) => e.id === eid);
  items.get = (iid) => items.find((x) => x.id === iid);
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

let enableCore;
beforeEach(() => {
  vi.clearAllMocks();
  rollCalls.length = 0;
  outcomes = [];
  RollRecord._reset();
  RollRecord.io.writeChunk = vi.fn(async () => true);
  global.WodDicePool = mockDicePool;
  const actions = new WodCombatActionRegistry();
  registerActions(actions);
  const maneuvers = new ManeuverRegistry();
  registerManeuvers(maneuvers);
  enableCore = vi.fn(async () => {});
  game.wod = {
    effects: { getModifiers: vi.fn(() => []), getOpponentModifiers: vi.fn(() => []) },
    coreEffectsManager: { enableCoreEffect: enableCore, disableCoreEffect: vi.fn(async () => {}), isCoreEffectEnabled: vi.fn(() => false), dropCoreEffectSource: vi.fn(async () => {}) },
    actions, maneuvers, combat: WodCombatManager, record: RollRecord,
  };
  game.user = { id: "gm", name: "GM", isGM: true };
});

/** Ana's mage casts at the thug; the round resolves with the GM's decisions. */
async function cast({ result = { kind: "hinder", on: "difficulty" }, spheres = { forces: 2, prime: 1 }, decision = {}, extra = {},
  targets = null, thugSpheres = {}, thugDefense = null, casterOpts = {}, preRunning = null, roundOpts = {} } = {}) {
  const ana = makeMage({ id: "ana", name: "Ana", spheres: { forces: 3, prime: 2, mind: 1 }, ...casterOpts });
  if (preRunning) await ana.setFlag("wodsystem", "runningEffects", preRunning);
  const thug = makeMage({ id: "thug", name: "Thug", spheres: thugSpheres, enlightenment: Object.keys(thugSpheres).length ? 2 : 0 });
  const thug2 = makeMage({ id: "thug2", name: "Thug 2", enlightenment: 0 });
  const cA = makeCombatant(ana, 9);
  const cT = makeCombatant(thug, 5);
  const cT2 = makeCombatant(thug2, 4);
  const combat = makeCombat([cA, cT, cT2]);
  game.combat = combat;
  if (thugDefense) await WodCombatManager.queueDefense(cT, thugDefense);
  const tlist = targets ? targets({ ana, thug, thug2 }) : [thug];
  const declared = await WodCombatManager.queueAction(cA, { actionId: "cast-effect", target: tlist[0] ?? null,
    cast: { spheres, result, targets: tlist, ...extra } });
  const updatesBefore = ana.update.mock.calls.length;
  const decl = WodCombatManager.getActionQueue(combat).find((d) => d.actionId === "cast-effect");
  const round = await WodCombatManager.resolveRound(combat, { castDecisions: new Map(decl ? [[decl.id, decision]] : []), ...roundOpts });
  return { ana, thug, thug2, combat, declared, decl, round, res: round.resolutions.find((r) => r.actionId === "cast-effect"), updatesBefore };
}
const areteRolls = () => rollCalls.filter((r) => r.rollType === "arete");

describe("Cast Effect — difficulty (R02–R04)", () => {
  it("highest Sphere + 3 / 4 / 5 by the GM's classification, +1 fast-casting", async () => {
    for (const [vulgarity, diff] of [["coincidental", 6], ["vulgar", 7], ["vulgar-witnessed", 8]]) {
      rollCalls.length = 0;
      await cast({ decision: { vulgarity } });
      expect(areteRolls()[0].difficulty).toBe(diff); // Forces 2 + class + 1 fast-cast
    }
  });

  it("the GM marks the target on the fringes of the senses: +1 (M20 p.543); Correspondence 3+ ignores it", async () => {
    await cast({ decision: { fringe: true } });
    expect(areteRolls()[0].difficulty).toBe(7); // Forces 2 + 3 + 1 fast-cast + 1 fringe
    expect(areteRolls()[0].steps).toEqual(expect.arrayContaining([expect.objectContaining({ label: expect.stringContaining("fringes"), value: 1 })]));
    rollCalls.length = 0;
    await cast({ decision: { fringe: true }, casterOpts: { spheres: { forces: 3, prime: 2, correspondence: 3 } } });
    expect(areteRolls()[0].difficulty).toBe(6);
  });

  it("unclassified counts as coincidental; pool is Arete (Enlightenment from the sheet)", async () => {
    const { decl } = await cast();
    expect(decl.difficulty).toBe(6);
    expect(areteRolls()[0]).toMatchObject({ pool: 3, difficulty: 6 });
  });

  it("Quintessence lowers it, the modifiers stop at −3 net, and the floor is 3", async () => {
    await cast({ spheres: { forces: 1 }, extra: { quintessence: 3 }, decision: { vulgarity: "coincidental" } });
    expect(areteRolls()[0].difficulty).toBe(3); // 1 + 3 − 3 + 1 = 2 → minimum 3
  });

  it("can't use a Sphere above the character's rating, or spend more Quintessence than the Avatar allows", async () => {
    expect((await cast({ spheres: { forces: 4 } })).declared.error).toMatch(/has \S+ 3, not 4/i);
    expect((await cast({ extra: { quintessence: 3 }, casterOpts: { avatar: 2 } })).declared.error).toMatch(/Avatar 2/);
  });

  it("an Enlightened Scientist needs an instrument; a personalized one is −1", async () => {
    expect((await cast({ casterOpts: { type: "Technocrat" } })).declared.error).toMatch(/instrument/);
    const device = { id: "dev", name: "Device", type: "gear", system: { instrument: { isInstrument: true, isPersonalized: true } } };
    const { declared } = await cast({ casterOpts: { type: "Technocrat", items: [device] }, extra: { instrumentIds: ["dev"] } });
    expect(declared.error).toBeUndefined();
    expect(areteRolls()[0].difficulty).toBe(5);
  });
});

describe("Cast Effect — a bonus for one attack (Magick Enhances Violence, 2026-12-16)", () => {
  const attack = async (combat, cA, thug) => {
    rollCalls.length = 0;
    await WodCombatManager.queueAction(cA, { actionId: "attack-cqc", target: thug });
    await WodCombatManager.resolveRound(combat, {});
    return rollCalls.find((r) => r.rollType === "attack") ?? rollCalls[0];
  };

  it("Spot Weakness: −1 per success on every attack while it lasts, nothing else; gone when the turn is up", async () => {
    outcomes = [{ successes: 3 }];
    const { ana, thug, combat, res } = await cast({ result: { kind: "help", on: "difficulty", max: 3, uses: "attack" }, spheres: { forces: 1 }, targets: ({ ana }) => [ana] });
    expect(res).toBeTruthy();
    const marker = ana.effects.find((e) => e.flags?.wodsystem?.castEffect?.nextAttack);
    expect(marker).toBeTruthy();
    expect(marker.changes).toEqual([]); // no other roll is touched
    expect(marker.name).toMatch(/on attacks/);

    const cA = combat.combatants.get("cbt-ana");
    const first = await attack(combat, cA, thug); // round 1 (cast this round: until the end of the next)
    expect(first.steps?.some((st) => /magick on this attack \(Ana\)/.test(st.label) && st.value === -3)).toBe(true);
    const again = await attack(combat, cA, thug); // still round 1: a second attack gets it too
    expect(again.difficulty).toBe(first.difficulty);
    combat.round = 2;
    const next = await attack(combat, cA, thug); // the next turn: still on, then it comes off
    expect(next.difficulty).toBe(first.difficulty);
    expect(ana.effects.some((e) => e.flags?.wodsystem?.castEffect?.nextAttack)).toBe(false);
    combat.round = 3;
    const after = await attack(combat, cA, thug);
    expect(after.steps?.some((st) => /magick on this attack/.test(st.label))).toBe(false);
    expect(after.difficulty).toBe(first.difficulty + 3);
  });

  it("an ordinary help still lasts the turn on every roll", async () => {
    const { ana } = await cast({ result: { kind: "help", on: "difficulty" }, spheres: { forces: 1 }, targets: ({ ana }) => [ana] });
    const fx = ana.effects.find((e) => e.flags?.wodsystem?.createdBy === "cast");
    expect(fx.changes[0]).toMatchObject({ key: "system.modifiers.difficulty" });
    expect(fx.flags.wodsystem.castEffect.nextAttack).toBeUndefined();
  });
});

describe("Cast Effect — instruments from the sheet's Focus list (2026-12-16)", () => {
  it("an instrument written on the sheet counts for the Enlightened Scientist; several can be used at once", async () => {
    const device = { id: "dev", name: "Device", type: "gear", system: { instrument: { isInstrument: true, isPersonalized: true } } };
    const { declared } = await cast({
      casterOpts: { type: "Technocrat", items: [device], focusInstruments: ["Laptop", " device ", "", "Lab coat"] },
      extra: { instrumentIds: ["focus:laptop", "focus:lab coat", "dev"] },
    });
    expect(declared.error).toBeUndefined();
    expect(areteRolls()[0].difficulty).toBe(5); // only the personalized item gives a bonus
  });

  it("a sheet instrument alone lets a Technocrat cast; an unknown id doesn't", async () => {
    expect((await cast({ casterOpts: { type: "Technocrat", focusInstruments: ["Laptop"] }, extra: { instrumentIds: ["focus:laptop"] } })).declared.error).toBeUndefined();
    expect((await cast({ casterOpts: { type: "Technocrat", focusInstruments: ["Laptop"] }, extra: { instrumentIds: ["focus:wand"] } })).declared.error).toMatch(/instrument/);
  });
});

describe("Cast Effect — code review Group 1 fixes", () => {
  it("a target who isn't in the combat is refused, not swapped for the caster", async () => {
    const outsider = makeMage({ id: "out", name: "Outsider" });
    const { declared, thug } = await cast({ targets: ({ thug }) => [thug, outsider] });
    expect(declared.error).toMatch(/Outsider/);
    expect(thug.effects).toHaveLength(0);
  });

  it("a failed vulgar cast takes 1 Paradox (M 224)", async () => {
    outcomes = [{ successes: 0 }];
    const { res } = await cast({ decision: { vulgarity: "vulgar" } });
    expect(res.cast).toMatchObject({ success: false, paradox: 1 });
  });

  it("a GM-denied success says so on the card and applies nothing", async () => {
    outcomes = [{ successes: 3 }];
    const { res, thug } = await cast({ decision: { approved: false } });
    expect(res.cast).toMatchObject({ success: true, approved: false });
    expect(thug.effects).toHaveLength(0);
  });

  it("the GM's strength is capped by the Effect's own limit, on the card too", async () => {
    outcomes = [{ successes: 3 }];
    const { res } = await cast({ result: { kind: "hinder", on: "difficulty", max: 3 }, decision: { strength: 99 } });
    expect(res.cast.success).toBe(true);
    expect(res.cast.resultText).toMatch(/\+3 difficulty/);
  });

  it("expire sweeps a cast's timer off a target removed from the encounter", async () => {
    outcomes = [{ successes: 3 }];
    const { thug, combat } = await cast();
    expect(thug.effects).toHaveLength(1);
    const prevActors = game.actors;
    game.actors = { forEach: (fn) => [thug].forEach(fn) };
    try {
      const gone = { ...combat, round: 5, combatants: { forEach: () => {} } };
      await CastResultApplier.expire(gone);
      expect(thug.effects).toHaveLength(0);
    } finally {
      game.actors = prevActors;
    }
  });
});

describe("Cast Effect — resolution", () => {
  it("Quintessence and Willpower are spent when it resolves, not when declared; Willpower is +1 success", async () => {
    outcomes = [{ successes: 1 }];
    const { ana, updatesBefore, res } = await cast({ extra: { quintessence: 1, willpower: true } });
    expect(updatesBefore).toBe(0);
    expect(ana.system.advantages.primalEnergy.current).toBe(4);
    expect(ana.system.miscellaneous.willpower.temporary).toBe(4);
    expect(res.cast.successes).toBe(2); // 1 rolled + 1 Willpower
  });

  it("a hinder lands on the target and changes their next roll: +strength difficulty", async () => {
    outcomes = [{ successes: 3 }];
    const { thug, res } = await cast({ result: { kind: "hinder", on: "difficulty" } });
    expect(res.cast).toMatchObject({ success: true, successes: 3, needed: 2 }); // M20: on someone else at least two
    const mods = new WodActiveEffectProvider().getModifiers(CombatSnapshot.from(thug), { rollType: "attack" });
    expect(mods).toEqual([expect.objectContaining({ type: "difficulty", value: 3 })]); // all 3 successes, no cap
    expect(res.cast.resultText).toBe("Hinder +3 difficulty, until next turn"); // divided successes: no default duration
  });

  it("help on yourself: needs 1, extra dice on your rolls for 1 turn, then it comes off", async () => {
    outcomes = [{ successes: 2 }];
    const { ana, combat, res } = await cast({ result: { kind: "help", on: "dice" }, targets: () => [] });
    expect(res.cast).toMatchObject({ needed: 1, success: true });
    expect(new WodActiveEffectProvider().getModifiers(CombatSnapshot.from(ana), {})).toEqual([expect.objectContaining({ type: "dice", value: 2 })]);
    combat.round = 2;
    await CastResultApplier.expire(combat);
    expect(ana.effects).toHaveLength(0);
  });

  it("a condition is put on the target from the status library", async () => {
    outcomes = [{ successes: 2 }];
    await cast({ result: { kind: "condition", condition: "stunned" }, spheres: { mind: 1 } });
    expect(enableCore).toHaveBeenCalledWith(expect.objectContaining({ id: "thug" }), "stunned", expect.stringMatching(/^cast-/), null);
  });

  it("an Effect of her own, ticked: a marked status effect on the target, gone when it runs out (2026-12-16)", async () => {
    outcomes = [{ successes: 2 }];
    const { thug, combat, res } = await cast({ result: { kind: "other" }, extra: { asStatus: true, statusName: "Glowing aura", note: "He glows." } });
    expect(res.cast.success).toBe(true);
    expect(thug.effects).toHaveLength(1);
    expect(thug.effects[0]).toMatchObject({ name: "Glowing aura — Ana", statuses: ["wodCastMark"], changes: [] });
    expect(thug.effects[0].description).toContain("He glows.");
    combat.round = 2;
    await CastResultApplier.expire(combat);
    expect(thug.effects).toHaveLength(0);
  });

  it("not ticked: Other stays the Storyteller's, nothing on the target; Hinder ticked keeps its modifier, named", async () => {
    outcomes = [{ successes: 2 }];
    const plain = await cast({ result: { kind: "other" } });
    expect(plain.thug.effects).toHaveLength(0);
    outcomes = [{ successes: 3 }];
    const { thug } = await cast({ result: { kind: "hinder", on: "difficulty" }, extra: { asStatus: true, statusName: "Heavy limbs" } });
    expect(thug.effects[0]).toMatchObject({ name: "Heavy limbs — Ana", statuses: ["wodCastMark"] });
    const mods = new WodActiveEffectProvider().getModifiers(CombatSnapshot.from(thug), { rollType: "attack" });
    expect(mods).toEqual([expect.objectContaining({ type: "difficulty", value: 3 })]);
  });

  it("a failed cast applies nothing; fewer successes than needed fails too", async () => {
    outcomes = [{ successes: 1 }];
    const { thug, res } = await cast({ decision: { needed: 2 } }); // the GM: this Effect needs 2
    expect(res.cast.success).toBe(false);
    expect(thug.effects).toHaveLength(0);
  });

  it("the GM can deny the result or change its strength in the Round Review", async () => {
    outcomes = [{ successes: 3 }];
    expect((await cast({ decision: { approved: false } })).thug.effects).toHaveLength(0);
    outcomes = [{ successes: 3 }];
    const { thug } = await cast({ decision: { strength: 1 } });
    expect(thug.effects[0].changes[0].value).toBe("1");
  });

  it("a location reliquary's immunity only stops damage: a Hinder still lands (Project Lead 2026-12-16)", async () => {
    const spy = vi.spyOn(SoakCalculator, "isImmune").mockReturnValue(true);
    try {
      outcomes = [{ successes: 3 }];
      const { thug, res } = await cast();
      expect(thug.effects).toHaveLength(1);
      expect(res.cast.applied[0]).toMatchObject({ applied: true });
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});

describe("Cast Effect — countermagick (R08)", () => {
  it("the target's countermagick successes come off; at too few the Effect fails", async () => {
    outcomes = [{ successes: 2 }, { successes: 3 }]; // countermagick 2, then the cast 3 → 1 left < 2 needed
    const { res, thug } = await cast({ thugSpheres: { forces: 1 }, thugDefense: "countermagick", decision: { needed: 2 } });
    const cm = rollCalls.find((r) => r.rollType === "countermagick");
    expect(cm).toMatchObject({ difficulty: 7 });
    expect(res.cast).toMatchObject({ rolled: 3, successes: 1, success: false });
    expect(thug.effects).toHaveLength(0);
  });

  it("no countermagick without a dot in a Sphere the cast uses", async () => {
    outcomes = [{ successes: 3 }];
    const { res } = await cast({ thugSpheres: { life: 1 }, thugDefense: "countermagick" });
    expect(rollCalls.some((r) => r.rollType === "countermagick")).toBe(false);
    expect(res.cast.success).toBe(true);
  });
});

describe("Cast Effect — Paradox (R09)", () => {
  const paradox = (a) => Number(a.system.advantages.paradox.current);
  it("successful vulgar +1 on the sheet's Paradox; coincidental none", async () => {
    outcomes = [{ successes: 2 }];
    expect(paradox((await cast({ decision: { vulgarity: "vulgar" } })).ana)).toBe(1);
    outcomes = [{ successes: 2 }];
    expect(paradox((await cast({ decision: { vulgarity: "coincidental" } })).ana)).toBe(0);
  });

  it("botches: coincidental = Sphere, vulgar = 1 + Sphere, witnessed = 2 + 2 × Sphere", async () => {
    for (const [vulgarity, p] of [["coincidental", 2], ["vulgar", 3], ["vulgar-witnessed", 6]]) {
      outcomes = [{ successes: 0, botch: true }];
      expect(paradox((await cast({ decision: { vulgarity } })).ana)).toBe(p);
    }
  });
});

describe("Cast Effect — Dividing Successes (Table 9)", () => {
  it("each success beyond those needed buys another target; the rest is strength", async () => {
    outcomes = [{ successes: 4 }];
    const { thug, thug2, res } = await cast({ targets: ({ thug, thug2 }) => [thug, thug2] });
    expect(res.cast.division).toMatchObject({ targetsReached: 2, strength: 3 });
    expect(thug.effects[0].changes[0].value).toBe("3");
    expect(thug2.effects[0].changes[0].value).toBe("3");
  });

  it("each extra target is added to what the Effect needs, before the roll: too few and it fails for everyone", async () => {
    outcomes = [{ successes: 2 }];
    let r = await cast({ targets: ({ thug, thug2 }) => [thug, thug2], decision: { needed: 2 } });
    expect(r.res.cast).toMatchObject({ success: false, neededTotal: 3 });
    expect(r.thug.effects).toHaveLength(0);
    outcomes = [{ successes: 3 }];
    r = await cast({ targets: ({ thug, thug2 }) => [thug, thug2], decision: { needed: 2 } });
    expect(r.thug.effects).toHaveLength(1);
    expect(r.thug2.effects).toHaveLength(1);
  });

  it("extra duration: 1 success buys the scene, 2 a day — a day outlasts the combat", async () => {
    outcomes = [{ successes: 4 }];
    const { thug, combat, res } = await cast({ extra: { extraDuration: 2 }, casterOpts: { enlightenment: 5 } }); // Arete 5: one roll can reach it (more than her dice would be a ritual)
    expect(res.cast.resultText).toBe("Hinder +2 difficulty, 1 day");
    await CastResultApplier.endCombat(combat);
    expect(thug.effects).toHaveLength(1);
  });

  it("a scene-long cast comes off when the combat ends", async () => {
    outcomes = [{ successes: 3 }];
    const { thug, combat, res } = await cast({ extra: { extraDuration: 1 } });
    expect(res.cast.resultText).toBe("Hinder +2 difficulty, the scene");
    await CastResultApplier.endCombat(combat);
    expect(thug.effects).toHaveLength(0);
  });

  it("without successes on duration it lasts until the next turn", async () => {
    outcomes = [{ successes: 2 }];
    const { thug, combat } = await cast();
    combat.round = 2;
    await CastResultApplier.expire(combat);
    expect(thug.effects).toHaveLength(0);
  });
});

describe("Cast Effect — how many Effects at once (M20)", () => {
  it("one Effect per turn: a second cast in the same round is refused", async () => {
    const ana = makeMage({ id: "ana", name: "Ana", spheres: { forces: 3, prime: 2 } });
    const thug = makeMage({ id: "thug", name: "Thug", enlightenment: 0 });
    const cA = makeCombatant(ana, 9);
    const combat = makeCombat([cA, makeCombatant(thug, 5)]);
    game.combat = combat;
    const first = await WodCombatManager.queueAction(cA, { actionId: "cast-effect", target: thug, cast: { spheres: { forces: 2 }, result: { kind: "hinder" }, targets: [thug] } });
    expect(first?.error).toBeUndefined();
    const second = await WodCombatManager.queueAction(cA, { actionId: "cast-effect", target: thug, cast: { spheres: { forces: 2 }, result: { kind: "hinder" }, targets: [thug] } });
    expect(second.error).toMatch(/OnePerTurn|one Effect/i);
  });

  it("kept running: no timer — it stays past its turn and is listed on the caster", async () => {
    outcomes = [{ successes: 3 }];
    const { ana, thug, combat, res } = await cast({ extra: { concentrate: true } });
    expect(res.cast.resultText).toContain("while concentrating");
    expect(CastResultApplier.running(ana)).toHaveLength(1);
    combat.round = 5;
    await CastResultApplier.expire(combat);
    expect(thug.effects).toHaveLength(1);
  });

  it("the caster lets it go: it comes off at the end of the round", async () => {
    outcomes = [{ successes: 3 }];
    const { ana, thug, combat } = await cast({ extra: { concentrate: true } });
    await CastResultApplier.dropRunning(ana, CastResultApplier.running(ana)[0].id);
    await CastResultApplier.expire(combat);
    expect(thug.effects).toHaveLength(0);
  });

  it("concentration ends with the combat", async () => {
    outcomes = [{ successes: 3 }];
    const { ana, thug, combat } = await cast({ extra: { concentrate: true } });
    await CastResultApplier.endCombat(combat);
    expect(thug.effects).toHaveLength(0);
    expect(CastResultApplier.running(ana)).toHaveLength(0);
  });

  it("+1 difficulty for every two Effects kept running (Effects lasting out their duration don't count)", async () => {
    const run = (n) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, name: `E${i}` }));
    for (const [n, diff] of [[0, 6], [1, 6], [2, 7], [4, 8]]) {
      rollCalls.length = 0;
      await cast({ decision: { vulgarity: "coincidental" }, preRunning: run(n) });
      expect(areteRolls()[0].difficulty).toBe(diff);
    }
  });
});

describe("Cast Effect — corrections K-1…K-5 (PROP-014)", () => {
  const run = (n) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, name: `E${i}` }));

  it("K-1: past difficulty 10 the Effect needs one more success per point instead", async () => {
    // Forces 3 vulgar with witnesses = 8; +1 fast-casting +3 running (6 Effects) → net capped +3 → 11
    outcomes = [{ successes: 1 }];
    let r = await cast({ spheres: { forces: 3 }, decision: { vulgarity: "vulgar-witnessed" }, preRunning: run(6) });
    expect(areteRolls()[0].difficulty).toBe(10);
    expect(r.res.cast?.resultText ?? null).toBeNull(); // on the target: 2 needed + 1 past 10
    rollCalls.length = 0;
    outcomes = [{ successes: 2 }];
    r = await cast({ spheres: { forces: 3 }, decision: { vulgarity: "vulgar-witnessed" }, preRunning: run(6) });
    expect(r.res.cast?.resultText ?? null).toBeNull(); // 2 < 3
    rollCalls.length = 0;
    outcomes = [{ successes: 3 }];
    r = await cast({ spheres: { forces: 3 }, decision: { vulgarity: "vulgar-witnessed" }, preRunning: run(6) });
    expect(r.res.cast.resultText).toBeTruthy();
  });

  it("K-2: Quintessence past 3 cancels penalties first (Avatar 5: +2 penalty, 5 points → net −3)", async () => {
    outcomes = [{ successes: 3 }];
    const { ana } = await cast({ spheres: { forces: 3 }, decision: { vulgarity: "vulgar" }, preRunning: run(2),
      casterOpts: { avatar: 5, quint: 6 }, extra: { quintessence: 5 } });
    expect(areteRolls()[0].difficulty).toBe(4); // 7 +1 fast +1 running −5 → net −3
    expect(Number(ana.system.advantages.primalEnergy.current)).toBe(1);
  });

  it("K-2: only the points that change the difficulty are spent", async () => {
    outcomes = [{ successes: 3 }];
    const { ana } = await cast({ spheres: { forces: 3 }, decision: { vulgarity: "vulgar" },
      casterOpts: { avatar: 5, quint: 6 }, extra: { quintessence: 5 } });
    expect(areteRolls()[0].difficulty).toBe(4); // 7, +1 fast −5 → net capped −3; the 5th point does nothing
    expect(Number(ana.system.advantages.primalEnergy.current)).toBe(2);
  });

  it("K-2: still no more than the Avatar a turn", async () => {
    const ana = makeMage({ id: "ana", name: "Ana", spheres: { forces: 3 }, avatar: 2, quint: 6 });
    const thug = makeMage({ id: "thug", name: "Thug", enlightenment: 0 });
    const cA = makeCombatant(ana, 9);
    game.combat = makeCombat([cA, makeCombatant(thug, 5)]);
    const r = await WodCombatManager.queueAction(cA, { actionId: "cast-effect", target: thug, cast: { spheres: { forces: 2 }, result: { kind: "hinder" }, targets: [thug], quintessence: 3 } });
    expect(r.error).toMatch(/Avatar 2/);
  });

  it("K-3: Willpower is declared with the cast, one point a turn (one cast a turn)", async () => {
    outcomes = [{ successes: 1 }];
    const { res } = await cast({ extra: { willpower: true } });
    expect(res.cast.resultText).toBeTruthy(); // 1 + 1 automatic = 2
  });

  async function retryRound(combat, extraOutcome) {
    combat.round = (combat.round ?? 1) + 1;
    const cA = combat.combatants.get("cbt-ana");
    const declared = await WodCombatManager.queueAction(cA, { actionId: "cast-effect", cast: { continueAttempt: true } });
    outcomes = [extraOutcome];
    const decl = WodCombatManager.getActionQueue(combat).find((d) => d.actionId === "cast-effect");
    const round = await WodCombatManager.resolveRound(combat, { castDecisions: new Map(decl ? [[decl.id, { vulgarity: "coincidental" }]] : []) });
    return { declared, res: round.resolutions.find((r) => r.actionId === "cast-effect") };
  }

  it("K-4: a partial success (half of what it needs) continues next turn at +1, keeping its successes", async () => {
    outcomes = [{ successes: 1 }];
    const { ana, thug, combat } = await cast({ decision: { vulgarity: "coincidental", needed: 2 } });
    expect(ana.getFlag("wodsystem", "castAttempt")).toMatchObject({ failures: 1, carried: 1 });
    rollCalls.length = 0;
    const { res } = await retryRound(combat, { successes: 1 });
    expect(areteRolls()[0].difficulty).toBe(7); // 6 +1 trying again
    expect(res.cast.resultText).toBeTruthy(); // 1 carried + 1 = 2
    expect(thug.effects).toHaveLength(1);
    expect(ana.getFlag("wodsystem", "castAttempt")).toBeNull();
  });

  it("K-4: a total failure can be tried again at +1, from scratch; each failure adds +1", async () => {
    outcomes = [{ successes: 0 }];
    const { ana, combat } = await cast({ decision: { vulgarity: "coincidental", needed: 2 } });
    expect(ana.getFlag("wodsystem", "castAttempt")).toMatchObject({ failures: 1, carried: 0 });
    rollCalls.length = 0;
    await retryRound(combat, { successes: 1 });
    expect(areteRolls()[0].difficulty).toBe(7);
    expect(ana.getFlag("wodsystem", "castAttempt")).toMatchObject({ failures: 2, carried: 1 }); // 1 of 2 = half → partial now
  });

  it("K-4: +1 per failed attempt — +1, +2, +3; at +4 it can't be retried", async () => {
    outcomes = [{ successes: 0 }];
    const { ana, combat } = await cast({ decision: { vulgarity: "coincidental" } });
    const diffs = [];
    for (let i = 0; i < 3; i++) {
      rollCalls.length = 0;
      await retryRound(combat, { successes: 0 });
      diffs.push(areteRolls()[0].difficulty);
    }
    expect(diffs).toEqual([7, 8, 9]);
    expect(ana.getFlag("wodsystem", "castAttempt")).toBeNull(); // the 4th failure: no retry at +4
    const again = await WodCombatManager.queueAction(combat.combatants.get("cbt-ana"), { actionId: "cast-effect", cast: { continueAttempt: true } });
    expect(again.error).toMatch(/no failed cast/i);
  });

  it("a cast on someone else needs at least two successes — one does nothing to another (M20 p. 504/539)", async () => {
    outcomes = [{ successes: 1 }];
    let r = await cast();
    expect(r.res.cast).toMatchObject({ needed: 2, success: false });
    expect(r.thug.effects).toHaveLength(0);
    rollCalls.length = 0;
    outcomes = [{ successes: 2 }];
    r = await cast();
    expect(r.res.cast).toMatchObject({ needed: 2, success: true });
    expect(r.thug.effects).toHaveLength(1);
  });

  it("K-4: a botch wastes it — nothing to try again", async () => {
    outcomes = [{ botch: true }];
    const { ana } = await cast({ decision: { vulgarity: "coincidental" } });
    expect(ana.getFlag("wodsystem", "castAttempt")).toBeNull();
  });

  it("K-5: countermagick is a full action — not with other actions, and nothing after it", async () => {
    const ana = makeMage({ id: "ana", name: "Ana", spheres: { forces: 3, prime: 2 } });
    const thug = makeMage({ id: "thug", name: "Thug", enlightenment: 0 });
    const cA = makeCombatant(ana, 9);
    game.combat = makeCombat([cA, makeCombatant(thug, 5)]);
    expect((await WodCombatManager.queueDefense(cA, "countermagick"))?.error).toBeUndefined();
    const act = await WodCombatManager.queueAction(cA, { actionId: "cast-effect", target: thug, cast: { spheres: { forces: 2 }, result: { kind: "hinder" }, targets: [thug] } });
    expect(act.error).toMatch(/CountermagickFullAction|whole turn/);
    const dodge = await WodCombatManager.queueDefense(cA, "dodge");
    expect(dodge.error).toMatch(/CountermagickFullAction|whole turn/);
  });

  it("K-5: no countermagick once an action is declared", async () => {
    const ana = makeMage({ id: "ana", name: "Ana", spheres: { forces: 3, prime: 2 } });
    const thug = makeMage({ id: "thug", name: "Thug", enlightenment: 0 });
    const cA = makeCombatant(ana, 9);
    game.combat = makeCombat([cA, makeCombatant(thug, 5)]);
    await WodCombatManager.queueAction(cA, { actionId: "cast-effect", target: thug, cast: { spheres: { forces: 2 }, result: { kind: "hinder" }, targets: [thug] } });
    const cm = await WodCombatManager.queueDefense(cA, "countermagick");
    expect(cm.error).toMatch(/CountermagickAlone|full action/);
  });
});

describe("Rituals in a fight (M20 pp.538–540; Project Lead 2026-12-16)", () => {
  // Hinder on two targets for a day: 2 (the GM's number) + 1 target + 2 Duration = 5 successes from 3 dice
  const RITUAL = { targets: ({ thug, thug2 }) => [thug, thug2], extra: { extraDuration: 2, asRitual: true } };
  const paradox = (a) => Number(a.system.advantages.paradox.current) || 0;
  const flag = (a) => a.getFlag("wodsystem", "castRitual");
  async function nextTurn(combat, { decision = {}, outcome = null, declare = true } = {}) {
    combat.round += 1;
    rollCalls.length = 0;
    if (outcome) outcomes = [outcome];
    const cA = combat.combatants.get("cbt-ana");
    if (declare) {
      const declared = await WodCombatManager.queueAction(cA, { actionId: "cast-effect", cast: { continueRitual: true } });
      expect(declared?.error).toBeUndefined();
    }
    const decl = WodCombatManager.getActionQueue(combat).find((d) => d.actionId === "cast-effect");
    const round = await WodCombatManager.resolveRound(combat, { castDecisions: new Map(decl ? [[decl.id, { vulgarity: "coincidental", ...decision }]] : []) });
    return { decl, res: round.resolutions.find((r) => r.actionId === "cast-effect") };
  }

  it("the player chooses a ritual; it waits for the GM's call; denied, nothing rolls", async () => {
    let r = await cast({ ...RITUAL, decision: { needed: 2 } });
    expect(r.res.skipped).toBe(true);
    expect(r.res.skipReason).toMatch(/cast as a ritual \(5 successes, 3 dice a turn\) — needs the GM's call/);
    expect(areteRolls()).toHaveLength(0);
    r = await cast({ ...RITUAL, decision: { needed: 2, ritual: "deny" } });
    expect(r.res.skipReason).toMatch(/the GM says no ritual in this fight/);
    expect(areteRolls()).toHaveLength(0);
    expect(flag(r.ana)).toBeNull();
  });

  it("allowed: successes add up over consecutive turns; a failed roll is +1; the extra Paradox goes away when it works", async () => {
    outcomes = [{ successes: 2 }];
    const { ana, thug, thug2, combat, res } = await cast({ ...RITUAL, decision: { needed: 2, ritual: "allow" } });
    expect(res.cast).toMatchObject({ success: false, ritual: { outcome: "continue", successes: 2, total: 5, rolls: 1, maxRolls: 8 } });
    expect(res.cast.resultText).toBe("Ritual: 2/5 successes after roll 1 of 8");
    expect(thug.effects).toHaveLength(0);
    const firstDiff = areteRolls()[0].difficulty;

    let t = await nextTurn(combat, { outcome: { successes: 0 } }); // failed roll: +1 from now on
    expect(t.decl.cast.ritual).toMatchObject({ continuing: true, successes: 2 });
    expect(t.res.cast.ritual).toMatchObject({ successes: 2, rolls: 2, penalty: 1 });
    expect(paradox(ana)).toBe(1); // every roll after the first: a point

    t = await nextTurn(combat, { outcome: { successes: 3 } });
    expect(areteRolls()[0].difficulty).toBe(firstDiff + 1);
    expect(areteRolls()[0].steps.some((st) => /ritual/.test(st.label) && st.value === 1)).toBe(true);
    expect(t.res.cast).toMatchObject({ success: true });
    expect(thug.effects).toHaveLength(1);
    expect(thug2.effects).toHaveLength(1);
    expect(paradox(ana)).toBe(0); // the two extra points went away
    expect(flag(ana)).toBeNull();
  });

  it("a turn without a ritual roll ends it: the successes are lost, the extra Paradox goes away", async () => {
    outcomes = [{ successes: 2 }];
    const { ana, combat } = await cast({ ...RITUAL, decision: { needed: 2, ritual: "allow" } });
    await nextTurn(combat, { outcome: { successes: 1 } });
    expect(paradox(ana)).toBe(1);
    await nextTurn(combat, { declare: false });
    expect(flag(ana)).toBeNull();
    expect(paradox(ana)).toBe(0);
  });

  it("a botch: the next turn holds it together (1 Willpower, 1 success, +1); a second botch is disaster with every extra point", async () => {
    outcomes = [{ successes: 2 }];
    const { ana, combat } = await cast({ ...RITUAL, decision: { needed: 2, ritual: "allow" } });
    let t = await nextTurn(combat, { outcome: { botch: true } });
    expect(t.res.cast.ritual).toMatchObject({ outcome: "holding", holding: true });
    expect(t.res.cast.resultText).toMatch(/hold it together next turn/);
    expect(paradox(ana)).toBe(1);

    t = await nextTurn(combat); // the hold: no roll
    expect(areteRolls()).toHaveLength(0);
    expect(t.res.cast.ritual).toMatchObject({ outcome: "held", successes: 1, penalty: 1 });
    expect(Number(ana.system.miscellaneous.willpower.temporary)).toBe(4);

    t = await nextTurn(combat, { outcome: { botch: true } });
    expect(t.res.cast.ritual).toMatchObject({ outcome: "disaster" });
    // coincidental botch: the highest Sphere's dots (Forces 2), plus the two extra points
    expect(paradox(ana)).toBe(2 + 2);
    expect(flag(ana)).toBeNull();
  });

  it("a botch nobody holds blows up at the end of the round", async () => {
    outcomes = [{ successes: 2 }];
    const { ana, combat } = await cast({ ...RITUAL, decision: { needed: 2, ritual: "allow" } });
    await nextTurn(combat, { outcome: { botch: true } });
    await nextTurn(combat, { declare: false });
    expect(flag(ana)).toBeNull();
    expect(paradox(ana)).toBe(2 + 1);
  });

  it("interference: Willpower at difficulty 8 — failed, the ritual botches; passed, as if a botch was rolled", async () => {
    outcomes = [{ successes: 2 }];
    let { ana, combat } = await cast({ ...RITUAL, decision: { needed: 2, ritual: "allow" } });
    let t = await nextTurn(combat, { decision: { interference: true }, outcome: { successes: 1 } });
    expect(rollCalls[0]).toMatchObject({ rollType: "willpower", pool: 5, difficulty: 8 });
    expect(areteRolls()).toHaveLength(0);
    expect(t.res.cast.ritual).toMatchObject({ outcome: "holding" });

    outcomes = [{ successes: 2 }];
    ({ ana, combat } = await cast({ ...RITUAL, decision: { needed: 2, ritual: "allow" } }));
    t = await nextTurn(combat, { decision: { interference: true }, outcome: { successes: 0 } });
    expect(t.res.cast.ritual).toMatchObject({ outcome: "disaster" });
    expect(flag(ana)).toBeNull();
  });

  it("no more rolls than permanent Willpower + Arete: then it fails, and the extra Paradox goes away", async () => {
    outcomes = [{ successes: 0 }];
    const { ana, combat } = await cast({ ...RITUAL, decision: { needed: 2, ritual: "allow" } });
    let t;
    for (let i = 2; i <= 8; i++) t = await nextTurn(combat, { outcome: { successes: 0 } });
    expect(t.res.cast.ritual).toMatchObject({ outcome: "exhausted", rolls: 8 });
    expect(t.res.cast.resultText).toMatch(/spent after 8 rolls/);
    expect(flag(ana)).toBeNull();
    expect(paradox(ana)).toBe(0);
  });
});

describe("The player's ritual choice and the GM's extra successes (Project Lead 2026-12-16)", () => {
  it("not chosen as a ritual: one roll, even when it needs more than her dice (it just fails)", async () => {
    outcomes = [{ successes: 3 }];
    const { res, ana } = await cast({ targets: ({ thug, thug2 }) => [thug, thug2], extra: { extraDuration: 2 }, decision: { needed: 2 } });
    expect(res.skipped).toBe(false);
    expect(res.cast).toMatchObject({ success: false, ritual: null });
    expect(ana.getFlag("wodsystem", "castRitual")).toBeNull();
  });

  it("no extra successes: the GM isn't asked", async () => {
    const onDistribute = vi.fn(async () => null);
    outcomes = [{ successes: 1 }];
    await cast({ roundOpts: { onDistribute } });
    expect(onDistribute).not.toHaveBeenCalled();
  });

  it("extra successes: the round asks the GM, who spends them on Duration and another target", async () => {
    const onDistribute = vi.fn(async (info) => {
      expect(info).toMatchObject({ extra: 2, successes: 4, needed: 2, strength: 2, kind: "hinder", durationLevel: 0, durationOk: true });
      expect(info.candidates.map((c) => c.name)).toEqual(["Ana", "Thug 2"]);
      return { strength: 0, duration: 1, targetIds: ["cbt-thug2"] };
    });
    outcomes = [{ successes: 4 }];
    const { res, thug, thug2 } = await cast({ roundOpts: { onDistribute } });
    expect(onDistribute).toHaveBeenCalledTimes(1);
    expect(res.cast.distributed).toMatchObject({ strength: 0, duration: 1, targets: ["Thug 2"], unused: 0, byGm: true });
    expect(res.cast.resultText).toBe("Hinder +2 difficulty, 2 targets, the scene"); // 2 needed, the 2 extra on a scene and Thug 2
    expect(thug.effects).toHaveLength(1);
    expect(thug2.effects).toHaveLength(1);
  });

  it("closed or kept: the extras stay on strength, never past the Effect's limit", async () => {
    outcomes = [{ successes: 5 }];
    const { res } = await cast({ result: { kind: "help", on: "difficulty", max: 3 }, spheres: { forces: 1 }, targets: ({ ana }) => [ana],
      roundOpts: { onDistribute: async () => null } });
    expect(res.cast.resultText).toMatch(/Help −3 difficulty/);
    expect(res.cast.distributed).toMatchObject({ strength: 2, unused: 2, byGm: false });
  });
});
