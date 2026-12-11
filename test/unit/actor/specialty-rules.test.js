import { describe, it, expect } from "vitest";
import {
  SPECIALTY_REQUIRED_TRAITS,
  isSpecialtyRequired,
  computeSpecialtyFlags,
  hasSpecialty,
  hasExactSpecialty,
} from "../../../module/actor/data/specialty-rules.js";

describe("SPECIALTY_REQUIRED_TRAITS constant", () => {
  it("exposes the M20 specialty-required-from-dot-1 trait list", () => {
    expect(SPECIALTY_REQUIRED_TRAITS).toEqual({
      talents: ["Art"],
      skills: ["Crafts", "Martial Arts"],
      knowledges: ["Science"],
    });
  });

  it("is frozen to prevent mutation", () => {
    expect(Object.isFrozen(SPECIALTY_REQUIRED_TRAITS)).toBe(true);
    expect(Object.isFrozen(SPECIALTY_REQUIRED_TRAITS.skills)).toBe(true);
  });
});

describe("isSpecialtyRequired(traitKey, category)", () => {
  it("returns true for required talents", () => {
    expect(isSpecialtyRequired("Art", "talents")).toBe(true);
  });

  it("returns true for required skills", () => {
    expect(isSpecialtyRequired("Crafts", "skills")).toBe(true);
    expect(isSpecialtyRequired("Martial Arts", "skills")).toBe(true);
  });

  it("returns true for required knowledges", () => {
    expect(isSpecialtyRequired("Science", "knowledges")).toBe(true);
  });

  it("returns false for non-required traits in same category", () => {
    expect(isSpecialtyRequired("Athletics", "talents")).toBe(false);
    expect(isSpecialtyRequired("Brawl", "talents")).toBe(false);
    expect(isSpecialtyRequired("Melee", "skills")).toBe(false);
    expect(isSpecialtyRequired("Academics", "knowledges")).toBe(false);
  });

  it("returns false when trait exists but in wrong category", () => {
    expect(isSpecialtyRequired("Science", "talents")).toBe(false);
    expect(isSpecialtyRequired("Art", "skills")).toBe(false);
    expect(isSpecialtyRequired("Crafts", "knowledges")).toBe(false);
  });

  it("returns false for attribute categories (attributes never require specialty)", () => {
    expect(isSpecialtyRequired("Strength", "physical")).toBe(false);
    expect(isSpecialtyRequired("Charisma", "social")).toBe(false);
    expect(isSpecialtyRequired("Intelligence", "mental")).toBe(false);
  });

  it("matches case-insensitively so user-typed secondary names are forgiving", () => {
    expect(isSpecialtyRequired("art", "talents")).toBe(true);
    expect(isSpecialtyRequired("ART", "talents")).toBe(true);
    expect(isSpecialtyRequired("martial arts", "skills")).toBe(true);
    expect(isSpecialtyRequired("MARTIAL ARTS", "skills")).toBe(true);
    expect(isSpecialtyRequired("Martial ARTS", "skills")).toBe(true);
    expect(isSpecialtyRequired("science", "knowledges")).toBe(true);
  });

  it("trims surrounding whitespace before matching", () => {
    expect(isSpecialtyRequired("  Martial Arts  ", "skills")).toBe(true);
    expect(isSpecialtyRequired("\tCrafts\n", "skills")).toBe(true);
  });

  it("still rejects non-matching names regardless of casing", () => {
    expect(isSpecialtyRequired("athletics", "talents")).toBe(false);
    expect(isSpecialtyRequired("ACADEMICS", "knowledges")).toBe(false);
    expect(isSpecialtyRequired("brawl", "skills")).toBe(false);
  });

  it("returns false for null / undefined / empty inputs", () => {
    expect(isSpecialtyRequired(null, "talents")).toBe(false);
    expect(isSpecialtyRequired(undefined, "skills")).toBe(false);
    expect(isSpecialtyRequired("", "talents")).toBe(false);
    expect(isSpecialtyRequired("Art", null)).toBe(false);
    expect(isSpecialtyRequired("Art", undefined)).toBe(false);
    expect(isSpecialtyRequired("Art", "")).toBe(false);
  });

  it("returns false for unknown category", () => {
    expect(isSpecialtyRequired("Art", "disciplines")).toBe(false);
    expect(isSpecialtyRequired("Crafts", "spheres")).toBe(false);
  });
});

describe("computeSpecialtyFlags — AC8 specialty-required warning + AC4 button visibility", () => {
  it("shows button for a non-required trait once value reaches 4", () => {
    expect(computeSpecialtyFlags({ value: 3, specialties: [], required: false }))
      .toEqual({ showButton: false, warning: false });
    expect(computeSpecialtyFlags({ value: 4, specialties: [], required: false }))
      .toEqual({ showButton: true, warning: false });
    expect(computeSpecialtyFlags({ value: 5, specialties: ["A"], required: false }))
      .toEqual({ showButton: true, warning: false });
  });

  it("shows button for a required trait from value 1", () => {
    expect(computeSpecialtyFlags({ value: 1, specialties: [], required: true }))
      .toEqual({ showButton: true, warning: true });
    expect(computeSpecialtyFlags({ value: 2, specialties: ["Aikido"], required: true }))
      .toEqual({ showButton: true, warning: false });
  });

  it("hides button for a required trait at value 0 (not yet learned)", () => {
    expect(computeSpecialtyFlags({ value: 0, specialties: [], required: true }))
      .toEqual({ showButton: false, warning: false });
  });

  it("warns only when required AND value >= 1 AND no specialties", () => {
    // required, value >= 1, empty specs → warn
    expect(computeSpecialtyFlags({ value: 1, specialties: [], required: true }).warning).toBe(true);
    expect(computeSpecialtyFlags({ value: 3, specialties: [], required: true }).warning).toBe(true);

    // required, value >= 1, has spec → no warn
    expect(computeSpecialtyFlags({ value: 1, specialties: ["Aikido"], required: true }).warning).toBe(false);

    // not required → no warn regardless
    expect(computeSpecialtyFlags({ value: 5, specialties: [], required: false }).warning).toBe(false);

    // required but value 0 → no warn (trait not owned)
    expect(computeSpecialtyFlags({ value: 0, specialties: [], required: true }).warning).toBe(false);
  });

  it("coerces non-array specialties to empty (warns instead of crashing)", () => {
    expect(computeSpecialtyFlags({ value: 2, specialties: null, required: true }).warning).toBe(true);
    expect(computeSpecialtyFlags({ value: 2, specialties: undefined, required: true }).warning).toBe(true);
    expect(computeSpecialtyFlags({ value: 2, specialties: "Aikido", required: true }).warning).toBe(true);
  });

  it("coerces non-numeric value to 0", () => {
    expect(computeSpecialtyFlags({ value: null, specialties: [], required: true }))
      .toEqual({ showButton: false, warning: false });
    expect(computeSpecialtyFlags({ value: "3", specialties: [], required: true }))
      .toEqual({ showButton: true, warning: true });
  });

  it("treats truthy but non-true `required` inputs as false", () => {
    expect(computeSpecialtyFlags({ value: 2, specialties: [], required: "yes" }).warning).toBe(false);
    expect(computeSpecialtyFlags({ value: 2, specialties: [], required: 1 }).warning).toBe(false);
  });
});

describe("hasSpecialty — case-insensitive, substring match", () => {
  it("matches whole-string regardless of casing and whitespace", () => {
    expect(hasSpecialty(["Hard Style"], "hard style")).toBe(true);
    expect(hasSpecialty(["HARD STYLE"], "Hard Style")).toBe(true);
    expect(hasSpecialty([" Hard Style "], "hard style")).toBe(true);
    expect(hasSpecialty(["hard style"], "  HARD STYLE  ")).toBe(true);
  });

  it("matches as a substring (keyword 'Hard' hits 'Hard Style')", () => {
    expect(hasSpecialty(["Hard Style"], "hard")).toBe(true);
    expect(hasSpecialty(["Leatherworking"], "leather")).toBe(true);
  });

  it("works across multiple entries in a list", () => {
    expect(hasSpecialty(["Soft Style", "Hard Style"], "hard")).toBe(true);
    expect(hasSpecialty(["Aikido", "Judo", "Krav Maga"], "KRAV")).toBe(true);
  });

  it("returns false when no entry contains the keyword", () => {
    expect(hasSpecialty(["Aikido"], "Hard")).toBe(false);
    expect(hasSpecialty(["Chemistry", "Physics"], "biology")).toBe(false);
  });

  it("accepts a legacy single string instead of an array", () => {
    expect(hasSpecialty("Hard Style", "hard")).toBe(true);
    expect(hasSpecialty("Soft Style", "hard")).toBe(false);
  });

  it("returns false for empty or nullish input", () => {
    expect(hasSpecialty(null, "x")).toBe(false);
    expect(hasSpecialty(undefined, "x")).toBe(false);
    expect(hasSpecialty([], "x")).toBe(false);
    expect(hasSpecialty("", "x")).toBe(false);
    expect(hasSpecialty(["Aikido"], "")).toBe(false);
    expect(hasSpecialty(["Aikido"], "   ")).toBe(false);
    expect(hasSpecialty(["Aikido"], null)).toBe(false);
  });

  it("ignores non-string entries in the list", () => {
    expect(hasSpecialty([null, 42, { x: 1 }, "Hard Style"], "hard")).toBe(true);
    expect(hasSpecialty([null, 42, { x: 1 }], "hard")).toBe(false);
  });
});

describe("hasExactSpecialty — case-insensitive, equality match", () => {
  it("matches only when the full entry equals the keyword (case-insensitive)", () => {
    expect(hasExactSpecialty(["Hard Style"], "Hard Style")).toBe(true);
    expect(hasExactSpecialty(["Hard Style"], "hard style")).toBe(true);
    expect(hasExactSpecialty(["Hard Style"], "HARD STYLE")).toBe(true);
  });

  it("does NOT match on substring — 'hard' does not equal 'Hard Style'", () => {
    expect(hasExactSpecialty(["Hard Style"], "Hard")).toBe(false);
    expect(hasExactSpecialty(["Hardball"], "Hard")).toBe(false);
  });

  it("trims whitespace before comparing", () => {
    expect(hasExactSpecialty(["  Hard Style  "], "hard style")).toBe(true);
    expect(hasExactSpecialty(["Hard Style"], "\tHARD STYLE\n")).toBe(true);
  });

  it("returns false for empty or nullish input", () => {
    expect(hasExactSpecialty(null, "x")).toBe(false);
    expect(hasExactSpecialty([], "x")).toBe(false);
    expect(hasExactSpecialty(["Aikido"], "")).toBe(false);
  });

  it("accepts a legacy single string instead of an array", () => {
    expect(hasExactSpecialty("Hard Style", "hard style")).toBe(true);
    expect(hasExactSpecialty("Hard Style", "hard")).toBe(false);
  });
});
