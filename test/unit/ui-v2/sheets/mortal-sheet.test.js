import { describe, it, expect } from "vitest";
import {
  shapeIdentity,
  shapeTraits,
  shapePowerEquipment,
  resolveActiveTab,
  shapeContext,
  composeMortalSheetV2,
  WodMortalSheetV2,
  MORTAL_SHEET_TEMPLATE,
} from "../../../../module/ui-v2/sheets/mortal-sheet.js";

// ---- Fixture builder ------------------------------------------------------

function makeMortal(overrides = {}) {
  return {
    id: "mortal-1",
    name: "Lia",
    type: "Mortal",
    img: "icons/svg/mystery-man.svg",
    system: {
      attributes: {
        physical: { Strength: { value: 3, specialties: [] }, Dexterity: { value: 4, specialties: ["Quick"] }, Stamina: { value: 2 } },
        social:   { Charisma: { value: 2 }, Manipulation: { value: 1 }, Appearance: { value: 3 } },
        mental:   { Perception: { value: 2 }, Intelligence: { value: 4, specialties: [] }, Wits: { value: 3 } },
      },
      abilities: {
        talents: { Alertness: { value: 2 }, Art: { value: 1, specialties: [] }, Athletics: { value: 3 } },
        skills:  { "Martial Arts": { value: 1, specialties: [] }, Crafts: { value: 0 }, Drive: { value: 2 } },
        knowledges: { Science: { value: 2, specialties: ["Biology"] }, Academics: { value: 4, specialties: [] } },
      },
      secondaryAbilities: {
        talents: [{ name: "Subterfuge", value: 1 }],
        skills:  [],
        knowledges: [],
      },
      virtues: {
        conscience:  { value: 4 },
        selfControl: { value: 3 },
        courage:     { value: 4 },
      },
      humanity: { value: 7 },
      experience: { gained: 30, spent: 12 },
      willpower: { permanent: 6, temporary: 4 },
      health: { levels: [{ damage: "bashing" }, { damage: "none" }] },
      miscellaneous: {
        backgrounds: Array.from({ length: 14 }, (_, i) => ({ name: `Bg-${i}`, rating: 2 })),
      },
      merits: [{ name: "Acute Hearing", value: 1 }],
      flaws:  [{ name: "Bad Sight", value: 2 }],
      biography: { concept: "Detective", demeanor: "Stoic", nature: "Visionary", notes: "" },
    },
    items: [
      { id: "i1", name: "Pistol", type: "weapon", system: { equipped: true, damage: "5L" } },
      { id: "i2", name: "Jacket", type: "armor", system: { equipped: true, soak: 1 } },
      { id: "i3", name: "Flashlight", type: "gear", system: { equipped: false } },
    ],
    flags: { wodsystem: {} },
    ...overrides,
  };
}

// ---- shapeIdentity --------------------------------------------------------

describe("shapeIdentity", () => {
  it("captures bio, virtues, humanity, XP", () => {
    const m = makeMortal();
    const id = shapeIdentity(m);
    expect(id.name).toBe("Lia");
    expect(id.bio.concept).toBe("Detective");
    expect(id.virtues).toEqual({ conscience: 4, selfControl: 3, courage: 4 });
    expect(id.humanity).toBe(7);
    expect(id.experience).toEqual({ gained: 30, spent: 12, current: 18 });
  });

  it("defaults gracefully on a sparse actor", () => {
    const id = shapeIdentity({ name: "X", system: {} });
    expect(id.bio.concept).toBe("");
    expect(id.virtues.conscience).toBe(0);
    expect(id.humanity).toBe(0);
    expect(id.experience).toEqual({ gained: 0, spent: 0, current: 0 });
  });
});

// ---- shapeTraits ----------------------------------------------------------

describe("shapeTraits", () => {
  it("generates 9 attribute rows in fixed Phys/Soc/Mental order", () => {
    const t = shapeTraits(makeMortal());
    expect(t.attributes.physical.map((r) => r.name)).toEqual(["Strength", "Dexterity", "Stamina"]);
    expect(t.attributes.social.map((r) => r.name)).toEqual(["Charisma", "Manipulation", "Appearance"]);
    expect(t.attributes.mental.map((r) => r.name)).toEqual(["Perception", "Intelligence", "Wits"]);
  });

  it("attributes never specialty-required from dot 1", () => {
    const t = shapeTraits(makeMortal());
    for (const cat of ["physical", "social", "mental"]) {
      for (const row of t.attributes[cat]) {
        expect(row.specialtyRequired).toBe(false);
      }
    }
  });

  it("ability path includes category + name", () => {
    const t = shapeTraits(makeMortal());
    const arts = t.abilities.talents.find((r) => r.name === "Art");
    expect(arts.path).toBe("system.abilities.talents.Art");
  });

  it("flags Art / Crafts / Martial Arts / Science as specialty-required", () => {
    const t = shapeTraits(makeMortal());
    const art = t.abilities.talents.find((r) => r.name === "Art");
    const ma  = t.abilities.skills.find((r) => r.name === "Martial Arts");
    const sci = t.abilities.knowledges.find((r) => r.name === "Science");
    expect(art.specialtyRequired).toBe(true);
    expect(ma.specialtyRequired).toBe(true);
    expect(sci.specialtyRequired).toBe(true);

    const ath = t.abilities.talents.find((r) => r.name === "Athletics");
    expect(ath.specialtyRequired).toBe(false);
  });

  it("secondary abilities preserve isSpecialtyRequired flag and indexed path", () => {
    const m = makeMortal();
    m.system.secondaryAbilities.talents = [
      { name: "Vibing", value: 2, isSpecialtyRequired: true },
    ];
    const t = shapeTraits(m);
    expect(t.secondary.talents[0].path).toBe("system.secondaryAbilities.talents.0");
    expect(t.secondary.talents[0].specialtyRequired).toBe(true);
  });

  it("willpower yields 10 boxes with spent flag based on temporary", () => {
    const t = shapeTraits(makeMortal());
    expect(t.willpower.permanent).toBe(6);
    expect(t.willpower.temporary).toBe(4);
    expect(t.willpower.boxes).toHaveLength(10);
    // First 4 unspent (i < 4 = false), boxes 4..9 spent (i >= 4 = true)
    expect(t.willpower.boxes.filter((b) => !b.spent)).toHaveLength(4);
    expect(t.willpower.boxes.filter((b) => b.spent)).toHaveLength(6);
  });

  it("health: 7 boxes labelled Bruised..Incapacitated; existing damage values flow through", () => {
    const t = shapeTraits(makeMortal());
    expect(t.health.boxes).toHaveLength(7);
    expect(t.health.boxes[0].label).toBe("Bruised");
    expect(t.health.boxes[6].label).toBe("Incapacitated");
    expect(t.health.boxes[0].damage).toBe("bashing");
    expect(t.health.boxes[1].damage).toBe("none");
    expect(t.health.boxes[2].damage).toBe("none"); // missing in fixture -> default
  });

  it("health.editMode reflects actor.flags.wodsystem.healthEditMode", () => {
    const m = makeMortal({ flags: { wodsystem: { healthEditMode: true } } });
    const t = shapeTraits(m);
    expect(t.health.editMode).toBe(true);
  });

  it("specialties array deep-copied (not aliased)", () => {
    const m = makeMortal();
    const t = shapeTraits(m);
    const dex = t.attributes.physical.find((r) => r.name === "Dexterity");
    expect(dex.specialties).toEqual(["Quick"]);
    dex.specialties.push("Pickpocket");
    expect(m.system.attributes.physical.Dexterity.specialties).toEqual(["Quick"]);
  });
});

// ---- shapePowerEquipment --------------------------------------------------

describe("shapePowerEquipment", () => {
  it("paginates backgrounds (default 9 per page)", () => {
    const m = makeMortal();
    const pe = shapePowerEquipment(m);
    expect(pe.backgrounds.totalPages).toBe(2);
    expect(pe.backgrounds.page).toBe(0);
    expect(pe.backgrounds.items).toHaveLength(9);
    expect(pe.backgrounds.hasPrev).toBe(false);
    expect(pe.backgrounds.hasNext).toBe(true);
  });

  it("clamps backgroundsPage to range", () => {
    const m = makeMortal({ flags: { wodsystem: { backgroundsPage: 99 } } });
    const pe = shapePowerEquipment(m);
    expect(pe.backgrounds.page).toBe(1); // last valid page
    expect(pe.backgrounds.items).toHaveLength(5); // 14 - 9
  });

  it("treats negative backgroundsPage as 0", () => {
    const m = makeMortal({ flags: { wodsystem: { backgroundsPage: -3 } } });
    const pe = shapePowerEquipment(m);
    expect(pe.backgrounds.page).toBe(0);
  });

  it("respects custom perPage", () => {
    const m = makeMortal();
    const pe = shapePowerEquipment(m, 5);
    expect(pe.backgrounds.totalPages).toBe(3); // ceil(14/5)
    expect(pe.backgrounds.items).toHaveLength(5);
  });

  it("merits + flaws shape into indexed lists", () => {
    const pe = shapePowerEquipment(makeMortal());
    expect(pe.merits[0]).toEqual({ name: "Acute Hearing", value: 1, index: 0 });
    expect(pe.flaws[0]).toEqual({ name: "Bad Sight", value: 2, index: 0 });
  });

  it("inventoryGroups filters to equipped items only", () => {
    const pe = shapePowerEquipment(makeMortal());
    expect(pe.inventoryGroups.weapon).toHaveLength(1);
    expect(pe.inventoryGroups.armor).toHaveLength(1);
    expect(pe.inventoryGroups.gear).toHaveLength(0); // flashlight not equipped
  });

  it("handles actor.items as a Foundry collection (.contents)", () => {
    const m = makeMortal();
    m.items = { contents: m.items };
    const pe = shapePowerEquipment(m);
    expect(pe.inventoryGroups.weapon).toHaveLength(1);
  });
});

// ---- resolveActiveTab -----------------------------------------------------

describe("resolveActiveTab", () => {
  it('defaults to "identity" when no flag set', () => {
    expect(resolveActiveTab(makeMortal())).toBe("identity");
  });

  it("returns the stored tab when valid", () => {
    const m = makeMortal({ flags: { wodsystem: { uiV2: { activeTab: "traits" } } } });
    expect(resolveActiveTab(m)).toBe("traits");
  });

  it("falls back to identity for invalid tab values", () => {
    const m = makeMortal({ flags: { wodsystem: { uiV2: { activeTab: "garbage" } } } });
    expect(resolveActiveTab(m)).toBe("identity");
  });
});

// ---- shapeContext ---------------------------------------------------------

describe("shapeContext (composition)", () => {
  it("returns the full sheet shape", () => {
    const ctx = shapeContext(makeMortal());
    expect(ctx.theme).toBe("mortal");
    expect(ctx.tabIds).toEqual(["identity", "traits", "powerEquipment"]);
    expect(ctx.activeTab).toBe("identity");
    expect(ctx.identity).toBeTruthy();
    expect(ctx.traits).toBeTruthy();
    expect(ctx.powerEquipment).toBeTruthy();
  });
});

// ---- Class composition ----------------------------------------------------

describe("composeMortalSheetV2", () => {
  it("composes against a real BaseClass", () => {
    class FakeBase {
      constructor(opts) { this.options = opts; this.actor = opts.document; }
    }
    const Cls = composeMortalSheetV2(FakeBase);
    const inst = new Cls({ document: makeMortal() });
    expect(inst).toBeInstanceOf(FakeBase);
    expect(Cls.PARTS.sheet.template).toBe(MORTAL_SHEET_TEMPLATE);
    expect(Cls.DEFAULT_OPTIONS.classes).toContain("wod-mortal-sheet-v2");
  });

  it("composes against null (no-op base) cleanly", () => {
    const Cls = composeMortalSheetV2(null);
    const inst = new Cls({ document: makeMortal() });
    expect(typeof inst._prepareContext).toBe("function");
  });

  it("_prepareContext returns shapeContext output", async () => {
    class FakeBase { constructor(opts) { this.options = opts; this.actor = opts.document; } }
    const Cls = composeMortalSheetV2(FakeBase);
    const inst = new Cls({ document: makeMortal() });
    const ctx = await inst._prepareContext();
    expect(ctx.name).toBe("Lia");
    expect(ctx.tabIds).toEqual(["identity", "traits", "powerEquipment"]);
  });
});

describe("WodMortalSheetV2 (eager export)", () => {
  it("class imports cleanly with no-op base in test env", () => {
    expect(typeof WodMortalSheetV2).toBe("function");
    expect(WodMortalSheetV2.PARTS.sheet.template).toBe(MORTAL_SHEET_TEMPLATE);
  });

  // Regression guard: a previous version of this file referenced
  // `WodMortalSheetV2.prototype._onActivateTab` in `static DEFAULT_OPTIONS`,
  // which evaluated to `undefined` because class fields run in source order
  // and the prototype method wasn't yet attached when the static field ran.
  // Foundry then registered handlers that were `undefined`, the sheet failed
  // to render, and the legacy sheet appeared instead of the v2 sheet.
  it("DEFAULT_OPTIONS.actions has real function refs for every handler", () => {
    const a = WodMortalSheetV2.DEFAULT_OPTIONS.actions;
    expect(typeof a.activateTab).toBe("function");
    expect(typeof a.prevPage).toBe("function");
    expect(typeof a.nextPage).toBe("function");
    expect(typeof a.toggleHealthEdit).toBe("function");
  });

  it("template references shapeContext output keys without unsupported helpers", async () => {
    // Verify pre-computed fields exist for everything templates consume:
    // tabs[].isActive/tabindex/ariaSelected, panel{X}Active flags,
    // backgrounds.displayPage/hasPager, inventoryEmpty, health.boxes[].markChar,
    // and per-trait specialtiesJson.
    const { shapeContext, shapePowerEquipment, shapeTraits } = await import(
      "../../../../module/ui-v2/sheets/mortal-sheet.js"
    );
    const fixture = {
      id: "x", name: "X", type: "Mortal",
      system: { miscellaneous: { backgrounds: [] }, health: { levels: [{ damage: "lethal" }] } },
      flags: { wodsystem: {} }, items: [],
    };
    const ctx = shapeContext(fixture);
    expect(ctx.tabs.every((t) => "isActive" in t && "tabindex" in t && "ariaSelected" in t)).toBe(true);
    expect("panelIdentityActive" in ctx).toBe(true);
    expect("panelTraitsActive" in ctx).toBe(true);
    expect("panelPowerEquipmentActive" in ctx).toBe(true);
    expect("displayPage" in ctx.powerEquipment.backgrounds).toBe(true);
    expect("hasPager" in ctx.powerEquipment.backgrounds).toBe(true);
    expect("inventoryEmpty" in ctx.powerEquipment).toBe(true);

    const traits = shapeTraits(fixture);
    expect(traits.health.boxes[0].markChar).toBe("X"); // "lethal" -> "X"

    // Per-trait specialtiesJson: pick any row
    const fixture2 = {
      ...fixture,
      system: { ...fixture.system, attributes: { physical: { Strength: { value: 3, specialties: ["Lifting"] } } } },
    };
    const t2 = shapeTraits(fixture2);
    const str = t2.attributes.physical.find((r) => r.name === "Strength");
    expect(str.specialtiesJson).toBe('["Lifting"]');
  });
});
