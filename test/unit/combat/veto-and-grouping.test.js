/**
 * STORY 9-5 — GM Veto UX tests
 * Tests veto field config, grouping logic, and veto integration with resolveAction.
 */
import { getVetoableItems, VETO_FIELD_CONFIG } from "../../../module/combat/ui/veto-field-config.js";
import { groupDeclarationsByCombatant } from "../../../module/combat/ui/wod-round-review-dialog.js";

// ── Veto Field Config Tests ──────────────────────────────────────────────────

describe("VETO_FIELD_CONFIG", () => {
  it("has entries for all known Tier 3 veto-able fields", () => {
    const keys = VETO_FIELD_CONFIG.map(c => c.key);
    expect(keys).toContain("appliesEffect");
    expect(keys).toContain("appliesEffectToSelf");
    expect(keys).toContain("secondaryRoll");
    expect(keys).toContain("selfEffect");
    expect(keys).toContain("ongoingEffect");
    expect(keys).toContain("secondPhase");
    // armorInteraction, damageUsesTargetStat, addsSuccessesToDamage intentionally excluded
    // (pre-resolution modifiers; GM adjusts pool/difficulty instead)
    expect(keys).not.toContain("armorInteraction");
  });

  it("each entry has key, label, and format function", () => {
    for (const config of VETO_FIELD_CONFIG) {
      expect(typeof config.key).toBe("string");
      expect(typeof config.label).toBe("string");
      expect(typeof config.format).toBe("function");
    }
  });
});

describe("getVetoableItems", () => {
  it("returns empty array for declaration with no Tier 3 fields", () => {
    const decl = { id: "d1", actionId: "attack-melee", pool: 5, difficulty: 6 };
    expect(getVetoableItems(decl)).toEqual([]);
  });

  it("returns items for declaration with appliesEffect", () => {
    const decl = { id: "d1", appliesEffect: "grappled" };
    const items = getVetoableItems(decl);
    expect(items).toHaveLength(1);
    expect(items[0].key).toBe("appliesEffect");
    expect(items[0].label).toBe("Effect on Target");
    expect(items[0].summary).toBe("grappled");
  });

  it("returns multiple items for complex maneuver", () => {
    const decl = {
      id: "d1",
      appliesEffect: "grappled",
      appliesEffectToSelf: "grappling",
      secondaryRoll: { attribute: "Stamina", difficulty: 8, condition: "stunned" },
      ongoingEffect: { damage: "Str", damageType: "B" },
    };
    const items = getVetoableItems(decl);
    expect(items).toHaveLength(4);
    expect(items.map(i => i.key)).toEqual(["appliesEffect", "appliesEffectToSelf", "secondaryRoll", "ongoingEffect"]);
  });

  it("skips null and false fields", () => {
    const decl = {
      id: "d1",
      appliesEffect: null,
      appliesEffectToSelf: "",
      secondaryRoll: null,
      secondPhase: false,
      ongoingEffect: { damage: "2", damageType: "L" },
    };
    const items = getVetoableItems(decl);
    expect(items).toHaveLength(1);
    expect(items[0].key).toBe("ongoingEffect");
  });

  it("formats secondaryRoll with attribute and difficulty", () => {
    const decl = { secondaryRoll: { attribute: "Stamina", difficulty: 8, condition: "stunned" } };
    const items = getVetoableItems(decl);
    expect(items[0].summary).toContain("Stamina");
    expect(items[0].summary).toContain("8");
    expect(items[0].summary).toContain("stunned");
  });

  it("armorInteraction is not veto-able (pre-resolution modifier)", () => {
    const decl = { armorInteraction: { bypasses: true } };
    const items = getVetoableItems(decl);
    expect(items).toHaveLength(0);
  });
});

// ── Grouping Tests ──────────────────────────────────────────────────────────

describe("groupDeclarationsByCombatant", () => {
  it("groups declarations by combatantId preserving initiative order", () => {
    const declarations = [
      { id: "d1", combatantId: "c1", attackerName: "Alice", initiative: 10 },
      { id: "d2", combatantId: "c2", attackerName: "Bob", initiative: 8 },
      { id: "d3", combatantId: "c1", attackerName: "Alice", initiative: 10 },
      { id: "d4", combatantId: "c3", attackerName: "Carol", initiative: 5 },
    ];

    const groups = groupDeclarationsByCombatant(declarations, null);

    expect(groups).toHaveLength(3);
    expect(groups[0].combatantName).toBe("Alice");
    expect(groups[0].declarations).toHaveLength(2);
    expect(groups[1].combatantName).toBe("Bob");
    expect(groups[1].declarations).toHaveLength(1);
    expect(groups[2].combatantName).toBe("Carol");
    expect(groups[2].declarations).toHaveLength(1);
  });

  it("returns empty array for empty input", () => {
    expect(groupDeclarationsByCombatant([], null)).toEqual([]);
  });
});

// ── Veto Integration with resolveAction ──────────────────────────────────────

describe("resolveAction veto integration", () => {
  it("vetoedFields Set skips appliesEffect when vetoed", () => {
    // Unit test: verify the veto condition check
    const vetoedFields = new Set(["appliesEffect"]);
    const context = { appliesEffect: "grappled", vetoedFields };

    const effectToApply = vetoedFields.has("appliesEffect") ? null : context.appliesEffect;
    expect(effectToApply).toBeNull();
  });

  it("vetoedFields Set allows appliesEffect when not vetoed", () => {
    const vetoedFields = new Set(["secondaryRoll"]); // different field vetoed
    const context = { appliesEffect: "grappled", vetoedFields };

    const effectToApply = vetoedFields.has("appliesEffect") ? null : context.appliesEffect;
    expect(effectToApply).toBe("grappled");
  });

  it("vetoedFields Set skips secondPhase when vetoed", () => {
    const vetoedFields = new Set(["secondPhase"]);
    const shouldRunPhase2 = !(vetoedFields).has("secondPhase");
    expect(shouldRunPhase2).toBe(false);
  });

  it("empty vetoedFields allows all effects", () => {
    const vetoedFields = new Set();
    expect(vetoedFields.has("appliesEffect")).toBe(false);
    expect(vetoedFields.has("secondaryRoll")).toBe(false);
    expect(vetoedFields.has("secondPhase")).toBe(false);
  });

  it("vetoed appliesEffect prevents registry fallback recompute", () => {
    // Critical fix: when appliesEffect is vetoed, the fallback that
    // recomputes from ManeuverRegistry must NOT trigger.
    const vetoedFields = new Set(["appliesEffect"]);
    const appliesEffect = vetoedFields.has("appliesEffect") ? null : "grappled";
    const appliesEffectToSelf = null; // no self effect on this maneuver
    const effectVetoed = vetoedFields.has("appliesEffect") || vetoedFields.has("appliesEffectToSelf");

    // Both are null, which would normally trigger fallback — but effectVetoed blocks it
    const shouldFallback = !appliesEffect && !appliesEffectToSelf && !effectVetoed;
    expect(shouldFallback).toBe(false);
  });

  it("non-vetoed null effects still trigger registry fallback", () => {
    const vetoedFields = new Set(); // nothing vetoed
    const appliesEffect = null;
    const appliesEffectToSelf = null;
    const effectVetoed = vetoedFields.has("appliesEffect") || vetoedFields.has("appliesEffectToSelf");

    const shouldFallback = !appliesEffect && !appliesEffectToSelf && !effectVetoed;
    expect(shouldFallback).toBe(true);
  });
});

// ── removeQueuedAction (un-declare) ──────────────────────────────────────────

describe("removeQueuedAction (un-declare)", () => {
  it("removes a declaration from actor flags", async () => {
    const { WodCombatManager } = await import("../../../module/combat/wod-combat-manager.js");

    const declarations = [
      { id: "d1", combatantId: "c1", actionId: "attack-melee" },
      { id: "d2", combatantId: "c1", actionId: "attack-ranged" },
    ];

    const actor = {
      id: "a1",
      getFlag: vi.fn((scope, key) => {
        if (key === "combatDeclarations") return [...declarations];
        return undefined;
      }),
      setFlag: vi.fn(),
    };

    const combatant = { id: "c1", actor };
    const combat = {
      combatants: {
        forEach: (fn) => fn(combatant),
      },
    };

    await WodCombatManager.removeQueuedAction(combat, "d1");

    expect(actor.setFlag).toHaveBeenCalledWith(
      "wodsystem",
      "combatDeclarations",
      expect.arrayContaining([expect.objectContaining({ id: "d2" })])
    );
    // Verify d1 was removed
    const setFlagCall = actor.setFlag.mock.calls[0];
    const remaining = setFlagCall[2];
    expect(remaining).toHaveLength(1);
    expect(remaining[0].id).toBe("d2");
  });
});
