/**
 * Paragon Hybrid (Anastasia) — human body + bound spirit:
 *  - Special Advantages become combat capabilities (natural weapons, natural armor, soak lethal/agg)
 *  - natural-weapon maneuvers gate per form and take damage type from the capability
 *  - soak uses natural armor / Soak Lethal / Soak Aggravated
 *  - combatant lookup tells unlinked pack tokens apart
 *  - Essence base = Willpower + Rage + Gnosis
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { computeSpecialAdvantageCapabilities } from "../../../module/combat/special-advantage-capabilities.js";
import { ManeuverRegistry, registerManeuvers } from "../../../module/combat/domain/maneuver-registry.js";
import { SoakCalculator } from "../../../module/combat/domain/soak-calculator.js";
import { findCombatantForActor, findTokenForActor } from "../../../module/combat/combatant-lookup.js";
import { WodActor } from "../../../module/actor/data/wod-actor.js";

vi.mock("../../../module/settings/wod-settings.js", () => ({
  WodSettings: {
    get swiftMode() { return false; },
    get cinematicDamage() { return false; },
  },
}));

const sa = (name, extra = {}) => ({ id: name, name, ...extra });
const caps = (...entries) => computeSpecialAdvantageCapabilities({ advantages: { sAdvantages: entries } });

describe("Special Advantage capabilities", () => {
  it("no Special Advantages → nothing granted", () => {
    expect(caps()).toEqual({
      hasNaturalWeapons: false, naturalWeaponForms: [], naturalWeaponDamageType: "L",
      naturalArmor: 0, naturalArmorSoaksAggravated: false,
      soaksLethalDamage: false, soaksAggravatedDamage: false,
    });
  });

  it("Claws, Fangs, or Horns: all forms unless narrowed; aggravated at double cost", () => {
    expect(caps(sa("Claws, Fangs, or Horns", { points: 7 })).naturalWeaponForms).toEqual(["bite", "claw", "gore"]);
    const c = caps(sa("Claws, Fangs, or Horns", { points: 3, forms: ["claw"], aggravated: true }));
    expect(c.hasNaturalWeapons).toBe(true);
    expect(c.naturalWeaponForms).toEqual(["claw"]);
    expect(c.naturalWeaponDamageType).toBe("A");
  });

  it("Armor gives one soak die per point; Soak Aggravated implies Soak Lethal", () => {
    expect(caps(sa("Armor", { points: 3 })).naturalArmor).toBe(3);
    expect(caps(sa("Armor")).naturalArmor).toBe(0);
    const c = caps(sa("Soak Aggravated Damage"));
    expect(c.soaksLethalDamage).toBe(true);
    expect(c.soaksAggravatedDamage).toBe(true);
  });

  it("accepts Foundry's object-shaped arrays", () => {
    const c = computeSpecialAdvantageCapabilities({ advantages: { sAdvantages: { 0: sa("Soak Lethal Damage") } } });
    expect(c.soaksLethalDamage).toBe(true);
  });
});

describe("Natural weapon maneuvers", () => {
  let registry;
  const snap = (capabilities) => ({
    system: { attributes: { dexterity: 4, strength: 4 }, abilities: { brawl: 2 }, health: { derived: { currentPenalty: 0 } } },
    items: [], effects: [], capabilities,
  });
  beforeEach(() => { registry = new ManeuverRegistry(); registerManeuvers(registry); });

  it("Assimilator stat line: Bite diff 5 Str+1, Claw diff 6 Str+2, Gore diff 7 Str+2 / Str+4 charge, lethal", () => {
    const s = snap(caps(sa("Claws, Fangs, or Horns", { points: 7 })));
    const bite = registry.compute("bite", s);
    const claw = registry.compute("claw", s);
    const gore = registry.compute("gore", s);
    const charge = registry.compute("gore-charge", s);
    expect([bite.pool, bite.difficulty, bite.damagePool, bite.damageType]).toEqual([6, 5, 5, "L"]);
    expect([claw.difficulty, claw.damagePool, claw.damageType]).toEqual([6, 6, "L"]);
    expect([gore.difficulty, gore.damagePool]).toEqual([7, 6]);
    expect(charge.damagePool).toBe(8);
  });

  it("only the purchased forms are offered", () => {
    const s = snap(caps(sa("Claws, Fangs, or Horns", { forms: ["bite"] })));
    const ids = registry.getAvailable("attack-cqc", s).map(d => d.id);
    expect(ids).toContain("bite");
    expect(ids).not.toContain("claw");
    expect(ids).not.toContain("gore");
  });

  it("no natural weapons → no natural maneuvers", () => {
    const ids = registry.getAvailable("attack-cqc", snap(caps())).map(d => d.id);
    expect(ids).not.toContain("bite");
    expect(ids).not.toContain("gore");
  });
});

describe("Soak with Special Advantages", () => {
  const snap = (capabilities, stamina = 3, items = []) => ({
    system: { attributes: { stamina }, modifiers: {} },
    items,
    capabilities: { soakRulesDefined: true, ...capabilities },
  });

  it("natural Armor adds soak dice and allows soaking lethal", () => {
    const r = SoakCalculator.build(snap(caps(sa("Armor", { points: 2 }))), "L");
    expect(r.canSoak).toBe(true);
    expect(r.pool).toBe(5);
    expect(r.source).toContain("Natural armor +2");
  });

  it("natural Armor stacks with worn armor", () => {
    const vest = { type: "armor", system: { equipped: true, rating: 2 } };
    const r = SoakCalculator.build(snap(caps(sa("Armor", { points: 3 })), 3, [vest]), "B");
    expect(r.pool).toBe(8);
  });

  it("Soak Lethal Damage: Stamina soaks lethal without armor", () => {
    const r = SoakCalculator.build(snap(caps(sa("Soak Lethal Damage")), 4), "L");
    expect(r.canSoak).toBe(true);
    expect(r.pool).toBe(4);
  });

  it("aggravated: only with Soak Aggravated or aggravated-grade natural armor", () => {
    expect(SoakCalculator.build(snap(caps(sa("Armor", { points: 3 }))), "A").canSoak).toBe(false);
    expect(SoakCalculator.build(snap(caps(sa("Armor", { points: 3, aggravated: true }))), "A").pool).toBe(6);
    expect(SoakCalculator.build(snap(caps(sa("Soak Aggravated Damage"))), "A").pool).toBe(3);
  });

  it("plain mortal still can't soak lethal (unchanged)", () => {
    expect(SoakCalculator.build(snap(caps()), "L").canSoak).toBe(false);
  });
});

describe("Combatant lookup with unlinked pack tokens", () => {
  // Three Assimilator tokens, all unlinked: same base actor id, different tokens.
  const combatants = ["t1", "t2", "t3"].map((tokenId, i) => ({
    id: `c${i + 1}`, tokenId, token: { id: tokenId }, actor: { id: "assimilator", isToken: true, token: { id: tokenId } },
  }));
  const combat = { combatants };

  it("finds the right pack member by token, not the first one", () => {
    const third = { id: "assimilator", isToken: true, token: { id: "t3" } };
    expect(findCombatantForActor(combat, third).id).toBe("c3");
  });

  it("linked actors still match by actor id", () => {
    const linked = { combatants: [{ id: "cA", tokenId: "x", actor: { id: "hero" } }] };
    expect(findCombatantForActor(linked, { id: "hero" }).id).toBe("cA");
  });

  it("finds the actor's own token on the scene", () => {
    const tokens = [{ id: "t1", actorId: "assimilator" }, { id: "t2", actorId: "assimilator" }];
    const scene = { tokens: Object.assign([...tokens], { get: (id) => tokens.find(t => t.id === id) }) };
    expect(findTokenForActor(scene, { id: "assimilator", isToken: true, token: { id: "t2" } }).id).toBe("t2");
  });
});

describe("Paragon Hybrid Essence", () => {
  it("base = permanent Willpower + Rage + Gnosis (Rage/Gnosis may be 0)", () => {
    const system = {
      miscellaneous: { willpower: { permanent: 6, temporary: 4 } },
      attributes: { rage: { current: 0, maximum: 0 }, gnosis: { current: 3, maximum: 3 } },
    };
    expect(WodActor.hybridEssenceBase(system)).toBe(9);
    expect(WodActor.hybridEssenceBase({})).toBe(0);
  });
});

describe("Spirit Essence with a Storyteller bonus", () => {
  it("maximum = Willpower + Rage + Gnosis + bonus (book entities with a fixed, higher Essence)", () => {
    const fake = { system: {
      attributes: { willpower: { current: 8 }, rage: { current: 5 }, gnosis: { current: 4 } },
      advantages: { essence: { current: 30, maximum: 0, bonus: 13 } },
    } };
    WodActor.prototype._calculateEssence.call(fake);
    expect(fake.system.advantages.essence.base).toBe(17);
    expect(fake.system.advantages.essence.maximum).toBe(30);
    expect(fake.system.advantages.essence.current).toBe(30);
  });

  it("no bonus → unchanged behaviour (W + R + G)", () => {
    const fake = { system: {
      attributes: { willpower: { current: 3 }, rage: { current: 2 }, gnosis: { current: 2 } },
      advantages: { essence: { current: 9 } },
    } };
    WodActor.prototype._calculateEssence.call(fake);
    expect(fake.system.advantages.essence.maximum).toBe(7);
    expect(fake.system.advantages.essence.current).toBe(7);
  });
});
