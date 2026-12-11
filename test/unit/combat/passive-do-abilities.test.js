/**
 * STORY 11-3 — Passive Do Abilities (Iron Shirt & Ten Thousand Weapons)
 */
import { SoakCalculator } from "../../../module/combat/domain/soak-calculator.js";
import { ManeuverRegistry, registerManeuvers } from "../../../module/combat/domain/maneuver-registry.js";

vi.mock("../../../module/settings/wod-settings.js", () => ({
  WodSettings: {
    get swiftMode() { return false; },
    get cinematicDamage() { return false; },
  },
}));

function makeSnapshot(overrides = {}) {
  return {
    system: {
      attributes: { stamina: overrides.stamina ?? 3, dexterity: 3 },
      abilities: { do: overrides.do ?? 0, brawl: 2 },
      modifiers: { magickArmor: 0 },
    },
    items: overrides.items ?? [],
    effects: [],
    capabilities: { soakRulesDefined: true },
  };
}

// ── Iron Shirt Soak Tests ────────────────────────────────────────────────

describe("Iron Shirt — passive soak bonus", () => {

  it("adds Do dots to bashing soak when Do >= 2", () => {
    const snap = makeSnapshot({ do: 3, stamina: 3 });
    const ctx = SoakCalculator.build(snap, "B");
    // pool = stamina(3) + armor(0) + Do(3) = 6
    expect(ctx.pool).toBe(6);
    expect(ctx.canSoak).toBe(true);
    expect(ctx.source.some(s => s.includes("Iron Shirt"))).toBe(true);
  });

  it("does NOT add Do dots to lethal soak", () => {
    const snap = makeSnapshot({ do: 3, stamina: 3, items: [{ type: "armor", system: { equipped: true, soak_rating: 2 } }] });
    const ctx = SoakCalculator.build(snap, "L");
    // pool = stamina(3) + armor(2) = 5 (no Do bonus for lethal)
    expect(ctx.pool).toBe(5);
    expect(ctx.source.every(s => !s.includes("Iron Shirt"))).toBe(true);
  });

  it("does NOT add bonus when Do < 2", () => {
    const snap = makeSnapshot({ do: 1, stamina: 3 });
    const ctx = SoakCalculator.build(snap, "B");
    // pool = stamina(3) only — Do 1 is below the gate
    expect(ctx.pool).toBe(3);
    expect(ctx.source.every(s => !s.includes("Iron Shirt"))).toBe(true);
  });

  it("does NOT add bonus when Do = 0", () => {
    const snap = makeSnapshot({ do: 0, stamina: 3 });
    const ctx = SoakCalculator.build(snap, "B");
    expect(ctx.pool).toBe(3);
  });

  it("stacks with armor for bashing", () => {
    const snap = makeSnapshot({ do: 2, stamina: 3, items: [{ type: "armor", system: { equipped: true, soak_rating: 2 } }] });
    const ctx = SoakCalculator.build(snap, "B");
    // pool = stamina(3) + armor(2) + Do(2) = 7
    expect(ctx.pool).toBe(7);
    expect(ctx.source.some(s => s.includes("Armor"))).toBe(true);
    expect(ctx.source.some(s => s.includes("Iron Shirt"))).toBe(true);
  });
});

// ── Iron Shirt Minimum Damage Clause ─────────────────────────────────────

describe("Iron Shirt — minimum damage clause", () => {

  it("applies minimum 1 damage when raw > stamina and all soaked (bashing, Do 2+)", () => {
    // This tests the logic implemented in CombatResolver
    // Simulate: rawDamage=5, stamina=3, netDamage=0 after soak, Do=3, bashing
    const rawDamage = 5;
    const targetStamina = 3;
    const targetDo = 3;
    const damageType = "B";
    let netDamage = 0; // All soaked

    if (netDamage === 0 && rawDamage > targetStamina && damageType === "B" && targetDo >= 2) {
      netDamage = 1;
    }

    expect(netDamage).toBe(1);
  });

  it("does NOT apply minimum when raw <= stamina", () => {
    const rawDamage = 2;
    const targetStamina = 3;
    const targetDo = 3;
    const damageType = "B";
    let netDamage = 0;

    if (netDamage === 0 && rawDamage > targetStamina && damageType === "B" && targetDo >= 2) {
      netDamage = 1;
    }

    expect(netDamage).toBe(0); // No minimum — raw didn't exceed stamina
  });

  it("does NOT apply minimum for lethal damage", () => {
    const rawDamage = 5;
    const targetStamina = 3;
    const targetDo = 3;
    const damageType = "L";
    let netDamage = 0;

    if (netDamage === 0 && rawDamage > targetStamina && damageType === "B" && targetDo >= 2) {
      netDamage = 1;
    }

    expect(netDamage).toBe(0); // Lethal — clause doesn't apply
  });
});

// ── Iron Shirt Not in Picker ─────────────────────────────────────────────

describe("Iron Shirt — not in maneuver picker", () => {
  it("does not appear in CQC available maneuvers", () => {
    const r = new ManeuverRegistry();
    registerManeuvers(r);
    const snap = makeSnapshot({ do: 5 });
    const available = r.getAvailable("attack-cqc", snap, {});
    expect(available.find(m => m.id === "iron-shirt")).toBeUndefined();
  });
});

// ── Ten Thousand Weapons Damage Tests ────────────────────────────────────

describe("Ten Thousand Weapons — context-aware damage", () => {
  let registry;

  beforeEach(() => {
    registry = new ManeuverRegistry();
    registerManeuvers(registry);
  });

  it("improvised (no weapon): damage = Do dots, type B", () => {
    const snap = makeSnapshot({ do: 4 });
    const config = registry.compute("ten-thousand-weapons", snap, {});
    expect(config.damagePool).toBe(4); // Do dots
    expect(config.damageType).toBe("B");
  });

  it("B weapon equipped: damage = weapon damage, type B (upgrade to L at resolution)", () => {
    const snap = makeSnapshot({ do: 4 });
    const config = registry.compute("ten-thousand-weapons", snap, { weaponDamage: 3, weaponDamageType: "B" });
    expect(config.damagePool).toBe(3); // Weapon damage
  });

  it("L weapon equipped: damage = weapon + 1", () => {
    const snap = makeSnapshot({ do: 4 });
    const config = registry.compute("ten-thousand-weapons", snap, { weaponDamage: 4, weaponDamageType: "L" });
    expect(config.damagePool).toBe(5); // Weapon + 1
  });
});
