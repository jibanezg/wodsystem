/**
 * STORY 10-2 — Specialty Detection in Combat
 * Tests detectSpecialtyFromPool — 2026-04-24 amended to consume specialties as string[].
 */
import { describe, it, expect } from "vitest";
import { detectSpecialtyFromPool } from "../../../module/combat/domain/specialty-detector.js";

// ── Helper: build a mock snapshot with canonical array-shape specialties ────

function makeSnapshot(overrides = {}) {
  return {
    system: {
      attributes: { dexterity: 4, strength: 3, stamina: 2, perception: 3, ...(overrides.attributes ?? {}) },
      abilities: { brawl: 2, melee: 5, firearms: 1, athletics: 4, "martial arts": 3, ...(overrides.abilities ?? {}) },
      specialties: { melee: ["Swords"], athletics: ["Dodging"], ...(overrides.specialties ?? {}) },
      health: { derived: { currentPenalty: 0 } },
      ...(overrides.system ?? {}),
    },
  };
}

describe("detectSpecialtyFromPool", () => {

  it("returns specialty when trait has 4+ dots and a specialty in its array", () => {
    const snap = makeSnapshot();
    const result = detectSpecialtyFromPool(snap, ["dexterity", "melee"]);
    expect(result.specialty).toBe(true);
    expect(result.source).toBe("melee");
    expect(result.specialtyText).toBe("Swords");
  });

  it("returns no specialty when trait is below 4", () => {
    const snap = makeSnapshot();
    const result = detectSpecialtyFromPool(snap, ["dexterity", "brawl"]);
    expect(result.specialty).toBe(false);
  });

  it("returns no specialty when specialties map is empty for the trait", () => {
    const snap = {
      system: {
        attributes: { dexterity: 4, strength: 3 },
        abilities: { melee: 5 },
        specialties: {},
      },
    };
    const result = detectSpecialtyFromPool(snap, ["dexterity", "melee"]);
    expect(result.specialty).toBe(false);
  });

  it("returns no specialty when the trait's array is empty", () => {
    const snap = makeSnapshot({ specialties: { melee: [] } });
    const result = detectSpecialtyFromPool(snap, ["melee"]);
    expect(result.specialty).toBe(false);
  });

  it("returns specialty if ANY pool trait qualifies", () => {
    const snap = makeSnapshot();
    const result = detectSpecialtyFromPool(snap, ["dexterity", "athletics"]);
    expect(result.specialty).toBe(true);
    expect(result.source).toBe("athletics");
    expect(result.specialtyText).toBe("Dodging");
  });

  it("returns the first array entry as specialtyText when multiple specialties exist", () => {
    const snap = makeSnapshot({
      specialties: { melee: ["Swords", "Knives", "Axes"] },
    });
    const result = detectSpecialtyFromPool(snap, ["melee"]);
    expect(result.specialty).toBe(true);
    expect(result.specialtyText).toBe("Swords");
  });

  it("first qualifying pool trait wins", () => {
    const snap = makeSnapshot({
      attributes: { dexterity: 5 },
      specialties: { dexterity: ["Fast Draw"], melee: ["Swords"] },
    });
    const result = detectSpecialtyFromPool(snap, ["dexterity", "melee"]);
    expect(result.specialty).toBe(true);
    expect(result.source).toBe("dexterity");
  });

  it("returns no specialty for empty / null / undefined poolAbilities", () => {
    const snap = makeSnapshot();
    expect(detectSpecialtyFromPool(snap, []).specialty).toBe(false);
    expect(detectSpecialtyFromPool(snap, null).specialty).toBe(false);
    expect(detectSpecialtyFromPool(snap, undefined).specialty).toBe(false);
  });

  it("handles missing snapshot data gracefully", () => {
    expect(detectSpecialtyFromPool({}, ["dexterity"]).specialty).toBe(false);
    expect(detectSpecialtyFromPool({ system: {} }, ["melee"]).specialty).toBe(false);
    expect(detectSpecialtyFromPool(null, ["melee"]).specialty).toBe(false);
  });

  it("detects specialty from attributes", () => {
    const snap = makeSnapshot({
      attributes: { dexterity: 5 },
      specialties: { dexterity: ["Fast Draw"] },
    });
    const result = detectSpecialtyFromPool(snap, ["dexterity", "firearms"]);
    expect(result.specialty).toBe(true);
    expect(result.source).toBe("dexterity");
    expect(result.specialtyText).toBe("Fast Draw");
  });

  it("detects specialty for defense pools", () => {
    const snap = makeSnapshot();
    const result = detectSpecialtyFromPool(snap, ["dexterity", "athletics"]);
    expect(result.specialty).toBe(true);
    expect(result.source).toBe("athletics");
  });

  // ── Backwards compatibility (transition window only) ────────────────

  it("accepts legacy single-string specialties input (backwards compat)", () => {
    // During the migration window, older data may pass a single string instead of an array.
    const snap = makeSnapshot({
      specialties: { melee: "Swords" },
    });
    const result = detectSpecialtyFromPool(snap, ["melee"]);
    expect(result.specialty).toBe(true);
    expect(result.specialtyText).toBe("Swords");
  });

  it("ignores empty strings in specialties array", () => {
    const snap = makeSnapshot({ specialties: { melee: ["", "", ""] } });
    expect(detectSpecialtyFromPool(snap, ["melee"]).specialty).toBe(false);
  });
});
