import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  getTraitSpecialties,
  getTraitValue,
  migrateActorSpecialties,
  deepValidateSpecialtyMigration,
  computeTraitSums,
  runPlayerMigration,
  runGmValidationPass,
} from "../../../module/migration/specialty-migration.js";

// ── Fixtures ────────────────────────────────────────────────────────────────

function makeFlatActor(overrides = {}) {
  return new Actor({
    id: "actor-flat",
    name: "Flat Actor",
    type: "Mortal",
    system: {
      attributes: {
        physical: { Strength: 3, Dexterity: 4, Stamina: 2 },
        social: { Charisma: 2, Manipulation: 1, Appearance: 1 },
        mental: { Perception: 3, Intelligence: 2, Wits: 2 },
      },
      abilities: {
        talents: { Alertness: 0, Brawl: 4, Athletics: 2 },
        skills: { Firearms: 3, Melee: 5, "Martial Arts": 2 },
        knowledges: { Occult: 0, Science: 2, Academics: 1 },
      },
      secondaryAbilities: {
        talents: [{ name: "Carousing", value: 3 }],
        skills: [{ name: "Fencing", value: 4 }],
        knowledges: [],
      },
      attributeSpecialties: overrides.attributeSpecialties ?? {},
      abilitySpecialties: overrides.abilitySpecialties ?? {},
    },
  });
}

function makeLegacyNestedActor() {
  // Nested shape with old single `specialty: string` field
  return new Actor({
    id: "actor-legacy-nested",
    name: "Legacy Nested Actor",
    type: "Mortal",
    system: {
      attributes: {
        physical: {
          Strength: { value: 3, specialty: "" },
          Dexterity: { value: 4, specialty: "Fast Draw" },
          Stamina: { value: 2, specialty: "" },
        },
        social: {},
        mental: {},
      },
      abilities: {
        talents: { Brawl: { value: 4, specialty: "Grappling" } },
        skills: { Melee: { value: 5, specialty: "Swords" } },
        knowledges: {},
      },
      secondaryAbilities: {
        talents: [{ name: "Carousing", value: 3, specialty: "" }],
        skills: [{ name: "Fencing", value: 4, specialty: "Foil" }],
        knowledges: [],
      },
      attributeSpecialties: {},
      abilitySpecialties: {},
    },
  });
}

function makeCanonicalActor() {
  // Already in the final { value, specialties: [] } shape
  return new Actor({
    id: "actor-canonical",
    name: "Canonical Actor",
    type: "Mortal",
    system: {
      attributes: {
        physical: {
          Strength: { value: 3, specialties: [] },
          Dexterity: { value: 4, specialties: ["Fast Draw"] },
          Stamina: { value: 2, specialties: [] },
        },
        social: {
          Charisma: { value: 2, specialties: [] },
          Manipulation: { value: 1, specialties: [] },
          Appearance: { value: 1, specialties: [] },
        },
        mental: {
          Perception: { value: 3, specialties: [] },
          Intelligence: { value: 2, specialties: [] },
          Wits: { value: 2, specialties: [] },
        },
      },
      abilities: {
        talents: {
          Alertness: { value: 0, specialties: [] },
          Brawl: { value: 4, specialties: ["Grappling", "Throws"] },
          Athletics: { value: 2, specialties: [] },
        },
        skills: {
          Firearms: { value: 3, specialties: [] },
          Melee: { value: 5, specialties: ["Swords"] },
          "Martial Arts": { value: 2, specialties: ["Aikido"] },
        },
        knowledges: {
          Occult: { value: 0, specialties: [] },
          Science: { value: 2, specialties: ["Chemistry"] },
          Academics: { value: 1, specialties: [] },
        },
      },
      secondaryAbilities: {
        talents: [{ name: "Carousing", value: 3, specialties: [] }],
        skills: [{ name: "Fencing", value: 4, specialties: ["Foil", "Sabre"] }],
        knowledges: [],
      },
    },
  });
}

// ── Tests ───────────────────────────────────────────────────────────────────

describe("SpecialtyMigration — single-pass to canonical { value, specialties: [] }", () => {

  beforeEach(() => {
    if (globalThis.ui) {
      ui.notifications = { info: vi.fn(), warn: vi.fn() };
    } else {
      globalThis.ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    }
  });

  // ── Accessors ───────────────────────────────────────────────────────────

  describe("getTraitValue", () => {
    it("reads flat-number values", () => {
      const actor = makeFlatActor();
      expect(getTraitValue(actor, "physical", "Strength")).toBe(3);
      expect(getTraitValue(actor, "talents", "Brawl")).toBe(4);
      expect(getTraitValue(actor, "skills", "Melee")).toBe(5);
      expect(getTraitValue(actor, "knowledges", "Occult")).toBe(0);
    });

    it("reads legacy-nested values", () => {
      const actor = makeLegacyNestedActor();
      expect(getTraitValue(actor, "physical", "Strength")).toBe(3);
      expect(getTraitValue(actor, "talents", "Brawl")).toBe(4);
      expect(getTraitValue(actor, "skills", "Melee")).toBe(5);
    });

    it("reads canonical values", () => {
      const actor = makeCanonicalActor();
      expect(getTraitValue(actor, "physical", "Dexterity")).toBe(4);
      expect(getTraitValue(actor, "abilities", "Brawl")).toBe(0); // wrong category
      expect(getTraitValue(actor, "talents", "Brawl")).toBe(4);
    });

    it("returns 0 for unknown category or trait", () => {
      const actor = makeFlatActor();
      expect(getTraitValue(actor, "unknown", "Strength")).toBe(0);
      expect(getTraitValue(actor, "physical", "Ghostbusting")).toBe(0);
    });
  });

  describe("getTraitSpecialties", () => {
    it("returns empty array for flat trait with no specialty", () => {
      const actor = makeFlatActor();
      expect(getTraitSpecialties(actor, "Strength")).toEqual([]);
    });

    it("reads from parallel map", () => {
      const actor = makeFlatActor({
        attributeSpecialties: { Dexterity: "Fast Draw" },
        abilitySpecialties: { "Martial Arts": "Aikido" },
      });
      expect(getTraitSpecialties(actor, "Dexterity")).toEqual(["Fast Draw"]);
      expect(getTraitSpecialties(actor, "Martial Arts")).toEqual(["Aikido"]);
    });

    it("reads from legacy-nested { value, specialty } shape", () => {
      const actor = makeLegacyNestedActor();
      expect(getTraitSpecialties(actor, "Dexterity")).toEqual(["Fast Draw"]);
      expect(getTraitSpecialties(actor, "Brawl")).toEqual(["Grappling"]);
      expect(getTraitSpecialties(actor, "Melee")).toEqual(["Swords"]);
      expect(getTraitSpecialties(actor, "Strength")).toEqual([]);
    });

    it("reads from canonical { value, specialties: [] } shape", () => {
      const actor = makeCanonicalActor();
      expect(getTraitSpecialties(actor, "Brawl")).toEqual(["Grappling", "Throws"]);
      expect(getTraitSpecialties(actor, "Science")).toEqual(["Chemistry"]);
      expect(getTraitSpecialties(actor, "Alertness")).toEqual([]);
    });

    it("reads secondary ability specialties from canonical shape", () => {
      const actor = makeCanonicalActor();
      expect(getTraitSpecialties(actor, "Fencing")).toEqual(["Foil", "Sabre"]);
      expect(getTraitSpecialties(actor, "Carousing")).toEqual([]);
    });

    it("reads secondary ability specialties from legacy-nested shape", () => {
      const actor = makeLegacyNestedActor();
      expect(getTraitSpecialties(actor, "Fencing")).toEqual(["Foil"]);
      expect(getTraitSpecialties(actor, "Carousing")).toEqual([]);
    });

    it("returns empty array for unknown traits", () => {
      const actor = makeFlatActor();
      expect(getTraitSpecialties(actor, "Ghostbusting")).toEqual([]);
      expect(getTraitSpecialties(null, "Strength")).toEqual([]);
      expect(getTraitSpecialties(undefined, "Strength")).toEqual([]);
    });

    it("returns a new array per call (defensive copy)", () => {
      const actor = makeCanonicalActor();
      const a = getTraitSpecialties(actor, "Brawl");
      const b = getTraitSpecialties(actor, "Brawl");
      expect(a).not.toBe(b);
      a.push("mutated");
      expect(getTraitSpecialties(actor, "Brawl")).toEqual(["Grappling", "Throws"]);
    });
  });

  // ── Migration ───────────────────────────────────────────────────────────

  describe("migrateActorSpecialties", () => {
    it("converts flat numbers → canonical, empties specialties when no parallel entry", async () => {
      const actor = makeFlatActor();
      const result = await migrateActorSpecialties(actor);
      expect(result.migrated).toBe(true);

      expect(actor.system.attributes.physical.Strength).toEqual({ value: 3, specialties: [] });
      expect(actor.system.attributes.physical.Dexterity).toEqual({ value: 4, specialties: [] });
      expect(actor.system.abilities.talents.Brawl).toEqual({ value: 4, specialties: [] });
      expect(actor.system.abilities.skills["Martial Arts"]).toEqual({ value: 2, specialties: [] });
    });

    it("merges parallel-map strings into the specialties array", async () => {
      const actor = makeFlatActor({
        attributeSpecialties: { Dexterity: "Fast Draw" },
        abilitySpecialties: { Brawl: "Grappling", Melee: "Swords" },
      });
      await migrateActorSpecialties(actor);

      expect(actor.system.attributes.physical.Dexterity).toEqual({ value: 4, specialties: ["Fast Draw"] });
      expect(actor.system.abilities.talents.Brawl).toEqual({ value: 4, specialties: ["Grappling"] });
      expect(actor.system.abilities.skills.Melee).toEqual({ value: 5, specialties: ["Swords"] });
    });

    it("upgrades legacy-nested { value, specialty } → canonical { value, specialties: [] }", async () => {
      const actor = makeLegacyNestedActor();
      await migrateActorSpecialties(actor);

      expect(actor.system.attributes.physical.Dexterity).toEqual({ value: 4, specialties: ["Fast Draw"] });
      expect(actor.system.attributes.physical.Strength).toEqual({ value: 3, specialties: [] });
      expect(actor.system.abilities.talents.Brawl).toEqual({ value: 4, specialties: ["Grappling"] });
    });

    it("drops legacy `specialty` field after upgrading", async () => {
      const actor = makeLegacyNestedActor();
      await migrateActorSpecialties(actor);
      expect("specialty" in actor.system.attributes.physical.Dexterity).toBe(false);
      expect("specialty" in actor.system.abilities.talents.Brawl).toBe(false);
    });

    it("normalises secondary abilities with and without existing specialty fields", async () => {
      const actor = makeFlatActor();
      actor.system.secondaryAbilities.skills = [
        { name: "Fencing", value: 4, specialty: "Foil" },
        { name: "Climbing", value: 2 },
      ];
      await migrateActorSpecialties(actor);

      expect(actor.system.secondaryAbilities.skills[0]).toEqual({
        name: "Fencing", value: 4, specialties: ["Foil"],
      });
      expect(actor.system.secondaryAbilities.skills[1]).toEqual({
        name: "Climbing", value: 2, specialties: [],
      });
    });

    it("is idempotent on canonical actor (no writes)", async () => {
      const actor = makeCanonicalActor();
      const spy = vi.spyOn(actor, "update");
      const result = await migrateActorSpecialties(actor);
      expect(result.migrated).toBe(false);
      expect(result.changes).toBe(0);
      expect(spy).not.toHaveBeenCalled();
    });

    it("removes parallel maps after migration", async () => {
      const actor = makeFlatActor({
        attributeSpecialties: { Dexterity: "Fast Draw" },
        abilitySpecialties: { Brawl: "Grappling" },
      });
      await migrateActorSpecialties(actor);
      expect(actor.system.attributeSpecialties).toBeUndefined();
      expect(actor.system.abilitySpecialties).toBeUndefined();
    });

    it("does not touch parallel-map key if already empty", async () => {
      const actor = makeFlatActor();
      const spy = vi.spyOn(actor, "update");
      await migrateActorSpecialties(actor);
      const updateCall = spy.mock.calls[0]?.[0] ?? {};
      expect("system.-=attributeSpecialties" in updateCall).toBe(false);
      expect("system.-=abilitySpecialties" in updateCall).toBe(false);
    });

    it("preserves numeric sum (no data loss)", async () => {
      const actor = makeFlatActor({
        attributeSpecialties: { Dexterity: "Fast Draw" },
        abilitySpecialties: {},
      });
      const before = computeTraitSums(actor);
      await migrateActorSpecialties(actor);
      const after = computeTraitSums(actor);
      expect(after.attributeSum).toBe(before.attributeSum);
      expect(after.abilitySum).toBe(before.abilitySum);
    });

    it("handles partial actors (mixed shapes in the same category)", async () => {
      const actor = makeFlatActor();
      // Mix: Strength is flat, Dexterity is legacy-nested, Stamina is canonical
      actor.system.attributes.physical = {
        Strength: 3,
        Dexterity: { value: 4, specialty: "Fast Draw" },
        Stamina: { value: 2, specialties: ["Running"] },
      };
      await migrateActorSpecialties(actor);

      expect(actor.system.attributes.physical.Strength).toEqual({ value: 3, specialties: [] });
      expect(actor.system.attributes.physical.Dexterity).toEqual({ value: 4, specialties: ["Fast Draw"] });
      expect(actor.system.attributes.physical.Stamina).toEqual({ value: 2, specialties: ["Running"] });
    });
  });

  // ── Validation ──────────────────────────────────────────────────────────

  describe("deepValidateSpecialtyMigration", () => {
    it("passes for canonical actor", () => {
      const actor = makeCanonicalActor();
      const result = deepValidateSpecialtyMigration(actor);
      expect(result.passed).toBe(true);
      expect(result.errors).toEqual([]);
    });

    it("fails for flat-number actor", () => {
      const actor = makeFlatActor();
      const result = deepValidateSpecialtyMigration(actor);
      expect(result.passed).toBe(false);
      expect(result.errors.some(e => e.includes("not in canonical"))).toBe(true);
    });

    it("fails for legacy-nested actor (still has `specialty` field)", () => {
      const actor = makeLegacyNestedActor();
      const result = deepValidateSpecialtyMigration(actor);
      expect(result.passed).toBe(false);
    });

    it("fails when parallel maps are still populated", () => {
      const actor = makeCanonicalActor();
      actor.system.attributeSpecialties = { Dexterity: "leftover" };
      const result = deepValidateSpecialtyMigration(actor);
      expect(result.passed).toBe(false);
      expect(result.errors.some(e => e.includes("Legacy attributeSpecialties"))).toBe(true);
    });

    it("fails when a secondary-ability entry is missing specialties[]", () => {
      const actor = makeCanonicalActor();
      actor.system.secondaryAbilities.skills[0] = { name: "Fencing", value: 4 };
      const result = deepValidateSpecialtyMigration(actor);
      expect(result.passed).toBe(false);
      expect(result.errors.some(e => e.includes("missing specialties[]"))).toBe(true);
    });
  });

  // ── Drivers ─────────────────────────────────────────────────────────────

  describe("runPlayerMigration", () => {
    it("migrates owned actors and sets the migrated flag", async () => {
      const actor = makeFlatActor();
      await runPlayerMigration([actor]);
      expect(actor.getFlag("wodsystem", "_specialtyMigrated")).toBe(true);
      expect(deepValidateSpecialtyMigration(actor).passed).toBe(true);
    });

    it("skips already-migrated actors that pass validation", async () => {
      const actor = makeCanonicalActor();
      await actor.setFlag("wodsystem", "_specialtyMigrated", true);
      const spy = vi.spyOn(actor, "update");
      await runPlayerMigration([actor]);
      expect(spy).not.toHaveBeenCalled();
    });

    it("re-migrates if the flag is set but validation fails", async () => {
      const actor = makeFlatActor();
      await actor.setFlag("wodsystem", "_specialtyMigrated", true);
      await runPlayerMigration([actor]);
      expect(deepValidateSpecialtyMigration(actor).passed).toBe(true);
    });

    it("handles empty or missing input", async () => {
      await expect(runPlayerMigration([])).resolves.not.toThrow();
      await expect(runPlayerMigration(undefined)).resolves.not.toThrow();
    });
  });

  describe("runGmValidationPass", () => {
    it("migrates all unmigrated actors and emits success notification", async () => {
      const a1 = makeFlatActor();
      const a2 = makeLegacyNestedActor();
      await runGmValidationPass([a1, a2]);

      expect(deepValidateSpecialtyMigration(a1).passed).toBe(true);
      expect(deepValidateSpecialtyMigration(a2).passed).toBe(true);
      expect(ui.notifications.info).toHaveBeenCalledWith(
        expect.stringContaining("all 2 actors verified")
      );
    });

    it("emits warn notification if any actor still fails after retry", async () => {
      const a1 = makeFlatActor();
      // Break migration for a2 by stubbing update to no-op
      const a2 = makeFlatActor();
      a2.name = "Stubborn Actor";
      a2.update = vi.fn();

      await runGmValidationPass([a1, a2]);
      expect(ui.notifications.warn).toHaveBeenCalledWith(
        expect.stringContaining("Stubborn Actor")
      );
    });

    it("no-ops on empty list", async () => {
      await runGmValidationPass([]);
      expect(ui.notifications.info).not.toHaveBeenCalled();
      expect(ui.notifications.warn).not.toHaveBeenCalled();
    });
  });

  // ── Integrity ───────────────────────────────────────────────────────────

  describe("computeTraitSums", () => {
    it("sums flat actor", () => {
      const actor = makeFlatActor();
      const sums = computeTraitSums(actor);
      // phys: 3+4+2=9, soc: 2+1+1=4, ment: 3+2+2=7 → 20
      expect(sums.attributeSum).toBe(20);
      // tal: 0+4+2=6, skl: 3+5+2=10, knw: 0+2+1=3 → 19
      expect(sums.abilitySum).toBe(19);
    });

    it("sums canonical actor identically", () => {
      const actor = makeCanonicalActor();
      const sums = computeTraitSums(actor);
      expect(sums.attributeSum).toBe(20);
      // canonical has Martial Arts=2 so 3+5+2+0+2+1+0+4+2=19
      expect(sums.abilitySum).toBe(19);
    });
  });
});
