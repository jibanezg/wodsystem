import { describe, it, expect } from 'vitest';
import { planImport, libraryItemData, libraryStats, parseLibraryField } from '../../../module/items/equipment-library.js';
import { approvedLibraryData, gmLibraryData, makeProposal, storedProposals } from '../../../module/items/equipment-proposals.js';
import { gearSummary } from '../../../module/items/equipment-catalog.js';

// Code review of Epic 13, group 1 (2026-12-11)
describe("Epic 13 review fixes — library & proposals rules", () => {
  const glock = libraryItemData("weapon", { id: "glock", name: "Glock 17", system: { damage: "4/L" } });
  const colt = libraryItemData("weapon", { id: "colt", name: "Colt", system: { damage: "4/L" } });

  it("import keeps M20 entries the GM edited and doesn't bring back deleted ones", () => {
    const edited = { _id: "e1", ...structuredClone(glock), name: "Glock 17 (house rules)" };
    edited.flags.wodsystem.library.edited = true;
    const plan = planImport([edited], [glock, colt], { deleted: ["weapon:colt"] });
    expect(plan).toMatchObject({ create: [], update: [], kept: 1, skipped: 1 });
    // without the edit tag the same change is put back to the book's values
    const plain = { _id: "e1", ...structuredClone(glock), name: "Glock 17 (house rules)" };
    expect(planImport([plain], [glock]).update).toHaveLength(1);
  });

  it("a player's approved proposal loses effects and per-character state; the GM's own item keeps them", () => {
    const system = { damage: "4/L", grantsEffects: ["x"], equipmentEffects: [{}], equipped: true, ammo: 3, loaded_ammo: "a",
      profiles: [{ id: "p", name: "Burst", ammo: 2, spare_clips: 1, loaded_ammo: "b" }] };
    const p = makeProposal({ data: { name: "Zip", type: "weapon", system }, by: "u", at: 1 });
    const fromPlayer = approvedLibraryData(p).system;
    expect(fromPlayer).not.toHaveProperty("grantsEffects");
    expect(fromPlayer).not.toHaveProperty("equipmentEffects");
    expect(fromPlayer).toMatchObject({ equipped: false, resource_tier: 0, profiles: [{ id: "p", name: "Burst", spare_clips: 1 }] });
    expect(fromPlayer.profiles[0]).not.toHaveProperty("ammo");
    const gm = gmLibraryData({ name: "Wonder", type: "gear", system: { grantsEffects: ["x"], resource_tier: 3 } }).system;
    expect(gm).toMatchObject({ grantsEffects: ["x"], resource_tier: 3, equipped: false });
  });

  it("pending proposals come from the per-id store and the first-version array", () => {
    const a = makeProposal({ data: { name: "A", type: "weapon" }, by: "u", at: 2, id: "a" });
    const b = makeProposal({ data: { name: "B", type: "gear" }, by: "u", at: 1, id: "b" });
    expect(storedProposals({ equipmentProposalsById: { a }, equipmentProposals: [b] }).map(p => p.id)).toEqual(["b", "a"]);
    expect(storedProposals({})).toEqual([]);
  });

  it("edit form shows the boxes of the weapon's type / armor or shield only", () => {
    const melee = { type: "weapon", system: { weapon_category: "melee-blade", damage: "Str+2/L", range: "-", rate: 1, clip: "-", auto_capable: false, two_hand_damage: 1 } };
    const keys = libraryStats(melee, { forEdit: true }).map(s => s.key);
    expect(keys).toEqual(expect.arrayContaining(["damage", "two_hand_damage"]));
    expect(keys).not.toEqual(expect.arrayContaining(["range"]));
    expect(keys).not.toContain("clip");
    expect(keys).not.toContain("auto_capable");
    const shield = { type: "armor", system: { armor_type: "shield", rating: 0, shield_rating: 2, penalty: 0 } };
    const sk = libraryStats(shield, { forEdit: true }).map(s => s.key);
    expect(sk).toContain("shield_rating");
    expect(sk).not.toContain("rating");
  });

  it("an empty (null) field stays null when saved blank", () => {
    expect(parseLibraryField("text", "", null)).toBeNull();
    expect(parseLibraryField("text", "x", null)).toBe("x");
    expect(parseLibraryField("text", "", "old")).toBe("");
  });

  it("gear summaries leave out what a half-filled item doesn't have", () => {
    expect(gearSummary({ system: { subtype: "vehicle" } })).toBe("");
    expect(gearSummary({ system: { subtype: "explosive", blast_area: 3 } })).toBe("area 3");
    expect(gearSummary({ system: { subtype: "toxin", damage_type: "B" } })).toBe("B");
    expect(gearSummary({ system: { subtype: "vehicle", safe_speed: 60 } })).toBe("speed 60/?");
  });
});
