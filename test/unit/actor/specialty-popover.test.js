import { describe, it, expect, vi } from "vitest";
import {
  SpecialtyListEditor,
  buildPrimaryTraitPath,
  persistSpecialties,
  readSpecialties,
} from "../../../module/actor/template/specialty-popover.js";

describe("SpecialtyListEditor", () => {
  it("starts empty by default", () => {
    const e = new SpecialtyListEditor();
    expect(e.length).toBe(0);
    expect(e.isEmpty).toBe(true);
    expect(e.toArray()).toEqual([]);
  });

  it("hydrates from an initial array, dropping non-strings and blanks", () => {
    const e = new SpecialtyListEditor(["Fast Draw", "", "  ", "Parkour", null, 42]);
    expect(e.toArray()).toEqual(["Fast Draw", "Parkour"]);
  });

  it("returns a defensive copy from toArray()", () => {
    const e = new SpecialtyListEditor(["A", "B"]);
    const a = e.toArray();
    a.push("X");
    expect(e.toArray()).toEqual(["A", "B"]);
  });

  describe("add()", () => {
    it("appends a trimmed specialty", () => {
      const e = new SpecialtyListEditor();
      expect(e.add("  Aikido ")).toEqual({ added: true });
      expect(e.toArray()).toEqual(["Aikido"]);
    });

    it("rejects empty or whitespace-only input", () => {
      const e = new SpecialtyListEditor();
      expect(e.add("")).toEqual({ added: false, reason: "empty" });
      expect(e.add("   ")).toEqual({ added: false, reason: "empty" });
      expect(e.toArray()).toEqual([]);
    });

    it("rejects non-string input", () => {
      const e = new SpecialtyListEditor();
      expect(e.add(null).added).toBe(false);
      expect(e.add(undefined).added).toBe(false);
      expect(e.add(42).added).toBe(false);
    });

    it("rejects duplicates case-insensitively", () => {
      const e = new SpecialtyListEditor(["Aikido"]);
      expect(e.add("aikido")).toEqual({ added: false, reason: "duplicate" });
      expect(e.add("AIKIDO")).toEqual({ added: false, reason: "duplicate" });
      expect(e.toArray()).toEqual(["Aikido"]);
    });

    it("rejects strings longer than 64 characters", () => {
      const e = new SpecialtyListEditor();
      const long = "x".repeat(65);
      expect(e.add(long)).toEqual({ added: false, reason: "too-long" });
      expect(e.add("x".repeat(64))).toEqual({ added: true });
    });
  });

  describe("remove()", () => {
    it("removes the specialty at the given index", () => {
      const e = new SpecialtyListEditor(["A", "B", "C"]);
      expect(e.remove(1)).toBe(true);
      expect(e.toArray()).toEqual(["A", "C"]);
    });

    it("returns false for out-of-range or non-integer indexes", () => {
      const e = new SpecialtyListEditor(["A"]);
      expect(e.remove(-1)).toBe(false);
      expect(e.remove(1)).toBe(false);
      expect(e.remove(1.5)).toBe(false);
      expect(e.remove("0")).toBe(false);
      expect(e.toArray()).toEqual(["A"]);
    });
  });
});

describe("buildPrimaryTraitPath", () => {
  it("builds the attribute path", () => {
    expect(buildPrimaryTraitPath({
      traitType: "attribute", category: "physical", traitKey: "Dexterity",
    })).toBe("system.attributes.physical.Dexterity.specialties");
  });

  it("builds the ability path, including keys with spaces", () => {
    expect(buildPrimaryTraitPath({
      traitType: "ability", category: "skills", traitKey: "Martial Arts",
    })).toBe("system.abilities.skills.Martial Arts.specialties");
  });

  it("throws on unsupported traitType", () => {
    expect(() => buildPrimaryTraitPath({ traitType: "secondary", category: "skills", traitKey: "X" }))
      .toThrow(/Unsupported traitType/);
  });
});

describe("persistSpecialties", () => {
  it("calls actor.update with the correct dot-notation for attributes", async () => {
    const actor = { update: vi.fn(async () => {}) };
    await persistSpecialties(
      { actor, traitType: "attribute", category: "physical", traitKey: "Dexterity" },
      ["Fast Draw", "Parkour"],
    );
    expect(actor.update).toHaveBeenCalledWith({
      "system.attributes.physical.Dexterity.specialties": ["Fast Draw", "Parkour"],
    });
  });

  it("calls actor.update with the correct dot-notation for abilities", async () => {
    const actor = { update: vi.fn(async () => {}) };
    await persistSpecialties(
      { actor, traitType: "ability", category: "skills", traitKey: "Martial Arts" },
      ["Aikido"],
    );
    expect(actor.update).toHaveBeenCalledWith({
      "system.abilities.skills.Martial Arts.specialties": ["Aikido"],
    });
  });

  it("rewrites the whole secondary-ability array when modifying one entry", async () => {
    const actor = {
      system: {
        secondaryAbilities: {
          skills: [
            { name: "Fencing", value: 4, specialties: [] },
            { name: "Climbing", value: 2, specialties: [] },
          ],
        },
      },
      update: vi.fn(async () => {}),
    };
    await persistSpecialties(
      { actor, traitType: "secondary", category: "skills", secondaryIndex: 0, traitKey: "Fencing" },
      ["Foil"],
    );
    expect(actor.update).toHaveBeenCalledWith({
      "system.secondaryAbilities.skills": [
        { name: "Fencing", value: 4, specialties: ["Foil"] },
        { name: "Climbing", value: 2, specialties: [] },
      ],
    });
  });

  it("no-ops if the secondary ability category does not exist", async () => {
    const actor = { system: {}, update: vi.fn(async () => {}) };
    await persistSpecialties(
      { actor, traitType: "secondary", category: "skills", secondaryIndex: 0, traitKey: "X" },
      ["A"],
    );
    expect(actor.update).not.toHaveBeenCalled();
  });

  it("throws without an actor", async () => {
    await expect(persistSpecialties(
      { traitType: "attribute", category: "physical", traitKey: "Dexterity" },
      ["A"],
    )).rejects.toThrow(/actor required/);
  });
});

describe("readSpecialties", () => {
  it("reads canonical attribute specialties", () => {
    const actor = {
      system: {
        attributes: {
          physical: { Dexterity: { value: 4, specialties: ["Fast Draw", "Parkour"] } },
        },
      },
    };
    expect(readSpecialties({
      actor, traitType: "attribute", category: "physical", traitKey: "Dexterity",
    })).toEqual(["Fast Draw", "Parkour"]);
  });

  it("reads legacy single-specialty attribute shape", () => {
    const actor = {
      system: {
        attributes: {
          physical: { Dexterity: { value: 4, specialty: "Fast Draw" } },
        },
      },
    };
    expect(readSpecialties({
      actor, traitType: "attribute", category: "physical", traitKey: "Dexterity",
    })).toEqual(["Fast Draw"]);
  });

  it("reads from parallel maps as a fallback", () => {
    const actor = {
      system: {
        attributes: { physical: { Dexterity: 4 } },
        attributeSpecialties: { Dexterity: "Fast Draw" },
      },
    };
    expect(readSpecialties({
      actor, traitType: "attribute", category: "physical", traitKey: "Dexterity",
    })).toEqual(["Fast Draw"]);
  });

  it("reads canonical secondary-ability specialties", () => {
    const actor = {
      system: {
        secondaryAbilities: {
          skills: [
            { name: "Fencing", value: 4, specialties: ["Foil", "Sabre"] },
          ],
        },
      },
    };
    expect(readSpecialties({
      actor, traitType: "secondary", category: "skills", secondaryIndex: 0, traitKey: "Fencing",
    })).toEqual(["Foil", "Sabre"]);
  });

  it("reads legacy secondary-ability specialty string", () => {
    const actor = {
      system: {
        secondaryAbilities: {
          skills: [{ name: "Fencing", value: 4, specialty: "Foil" }],
        },
      },
    };
    expect(readSpecialties({
      actor, traitType: "secondary", category: "skills", secondaryIndex: 0, traitKey: "Fencing",
    })).toEqual(["Foil"]);
  });

  it("returns [] for missing or empty traits", () => {
    expect(readSpecialties({ actor: null, traitType: "attribute", category: "physical", traitKey: "X" })).toEqual([]);
    expect(readSpecialties({
      actor: { system: {} }, traitType: "attribute", category: "physical", traitKey: "Dexterity",
    })).toEqual([]);
  });

  it("returns a defensive copy", () => {
    const actor = {
      system: {
        attributes: { physical: { Dexterity: { value: 4, specialties: ["A", "B"] } } },
      },
    };
    const a = readSpecialties({
      actor, traitType: "attribute", category: "physical", traitKey: "Dexterity",
    });
    a.push("X");
    expect(readSpecialties({
      actor, traitType: "attribute", category: "physical", traitKey: "Dexterity",
    })).toEqual(["A", "B"]);
  });
});
