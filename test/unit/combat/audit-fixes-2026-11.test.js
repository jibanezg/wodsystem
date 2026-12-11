/**
 * Regression tests for the 2026-11 code audit fixes:
 *  - weapon/armor stats read from sheet fields (system.damage text, system.rating)
 *  - autoFail modifiers cancel successes
 *  - specialty popover keeps the dot value on flat (unmigrated) traits
 *  - declared pool/difficulty/damageType survive CombatResolver (maneuvers, split pools, Aim)
 *  - ranged validator: non-numeric clip ("-") doesn't block bows/thrown weapons
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { parseWeaponDamage, armorSoak, defaultDamageType, isMeleeCategory } from "../../../module/combat/actions/weapon-stats.js";
import { AttackMeleeAction } from "../../../module/combat/actions/attack-melee-action.js";
import { WodDicePool } from "../../../module/dice/wod-dice-pool.js";
import { persistSpecialties } from "../../../module/actor/template/specialty-popover.js";
import { getSecondaryEntrySpecialties } from "../../../module/migration/specialty-migration.js";

vi.mock("../../../module/settings/wod-settings.js", () => ({
  WodSettings: { get swiftMode() { return true; }, get cinematicDamage() { return false; } },
}));

describe("parseWeaponDamage", () => {
  it.each([
    [{ damage: "2" }, { bonus: 2, type: null, addsStrength: false }],
    [{ damage: "+3" }, { bonus: 3, type: null, addsStrength: false }],
    [{ damage: "Str+2" }, { bonus: 2, type: null, addsStrength: true }],
    [{ damage: "Str+2/L" }, { bonus: 2, type: "L", addsStrength: true }],
    [{ damage: "4L" }, { bonus: 4, type: "L", addsStrength: false }],
    [{ damage: "Str B" }, { bonus: 0, type: "B", addsStrength: true }],
    [{ damage_rating: 5, damage_type: "A" }, { bonus: 5, type: "A", addsStrength: false }],
    [{}, { bonus: 0, type: null, addsStrength: false }],
  ])("%o → %o", (system, expected) => {
    expect(parseWeaponDamage(system)).toEqual(expected);
  });

  it("defaults clubs to bashing, everything else lethal", () => {
    expect(defaultDamageType("melee-club")).toBe("B");
    expect(defaultDamageType("melee-blade")).toBe("L");
  });

  it("recognises every melee- category", () => {
    expect(isMeleeCategory("melee-whip")).toBe(true);
    expect(isMeleeCategory("ranged-firearm")).toBe(false);
    expect(isMeleeCategory(undefined)).toBe(false);
  });
});

describe("armorSoak", () => {
  it("reads sheet `rating` and schema `soak_rating`", () => {
    expect(armorSoak({ rating: 3 })).toBe(3);
    expect(armorSoak({ rating: "2" })).toBe(2);
    expect(armorSoak({ soak_rating: 4, rating: 1 })).toBe(4);
    expect(armorSoak({})).toBe(0);
  });
});

describe("AttackMeleeAction weapon damage", () => {
  const snap = (weaponSystem) => ({
    system: { attributes: { dexterity: 3, strength: 4 }, abilities: { melee: 2 } },
    items: [{ type: "weapon", name: "Sword", system: { equipped: true, ...weaponSystem } }],
  });

  it("uses the sheet damage text and adds Strength when it says Str", () => {
    const ctx = AttackMeleeAction.buildAttackContext(snap({ weapon_category: "melee-blade", damage: "Str+2" }));
    expect(ctx.damageBase).toBe(6);
    expect(ctx.damageType).toBe("L");
  });

  it("finds whips and clubs (any melee- category) and types clubs as bashing", () => {
    const ctx = AttackMeleeAction.buildAttackContext(snap({ weapon_category: "melee-club", damage: "1" }));
    expect(ctx.weaponName).toBe("Sword");
    expect(ctx.damageBase).toBe(5); // Strength 4 + club 1: melee weapons always add Strength
    expect(ctx.damageType).toBe("B");
  });
});

describe("WodDicePool autoFail", () => {
  afterEach(() => { delete global.Roll; });
  it("auto-fails cancel successes without counting toward a botch", async () => {
    global.Roll = class { async evaluate() { this.dice = [{ results: [7, 8, 3].map(r => ({ result: r })) }]; return this; } get total() { return 18; } };
    const r = await WodDicePool.roll({ pool: 3, difficulty: 6, extraModifiers: [{ type: "autoFail", value: 1 }] });
    expect(r.successes).toBe(1);
    expect(r.botch).toBe(false);
  });
});

describe("persistSpecialties on flat traits", () => {
  it("writes the full { value, specialties } shape instead of wiping the dots", async () => {
    const actor = { system: { attributes: { physical: { Dexterity: 4 } } }, update: vi.fn(async () => {}) };
    await persistSpecialties({ actor, traitType: "attribute", category: "physical", traitKey: "Dexterity" }, ["Quick"]);
    expect(actor.update).toHaveBeenCalledWith({
      "system.attributes.physical.Dexterity": { value: 4, specialties: ["Quick"] },
    });
  });

  it("keeps dot-notation for already-migrated traits", async () => {
    const actor = { system: { attributes: { physical: { Dexterity: { value: 4, specialties: [] } } } }, update: vi.fn(async () => {}) };
    await persistSpecialties({ actor, traitType: "attribute", category: "physical", traitKey: "Dexterity" }, ["Quick"]);
    expect(actor.update).toHaveBeenCalledWith({ "system.attributes.physical.Dexterity.specialties": ["Quick"] });
  });
});

describe("getSecondaryEntrySpecialties", () => {
  it("reads arrays and the legacy single string", () => {
    expect(getSecondaryEntrySpecialties({ specialties: ["Hard Style"] })).toEqual(["Hard Style"]);
    expect(getSecondaryEntrySpecialties({ specialty: "Foil" })).toEqual(["Foil"]);
    expect(getSecondaryEntrySpecialties({})).toEqual([]);
  });
});
