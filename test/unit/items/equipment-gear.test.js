import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { gearEntryToItemData, gearSummary, CATALOGS, groupCatalog } from '../../../module/items/equipment-catalog.js';
import { libraryItemData, libraryInfo } from '../../../module/items/equipment-library.js';
import { GEAR_SUBTYPES } from '../../../module/items/item-schema.js';

const teflon = { id: "ammo-teflon-bullets", name: "Teflon Bullets", group: "Special Ammunition",
  system: { subtype: "ammo", damage_override: { rating: null, type: "L" }, armor_reduction: 1, usable_in: [] } };
const scope = { id: "sight-sniper-scope", name: "Sniper Scope", group: "Gun Sights",
  system: { subtype: "sight", difficulty_mod: -2, aim_turns: 2, first_shot_dice: 2 } };
const frag = { id: "explosive-fragmentation-grenade", name: "Fragmentation Grenade", group: "Explosives",
  system: { subtype: "explosive", blast_area: 3, blast_power: 12, blast_area_text: "3", blast_power_text: "12 dice", burn: false, damage_type: "L" } };
const cyanide = { id: "toxin-cyanide", name: "Cyanide", group: "Poisons & Drugs",
  system: { subtype: "toxin", toxin_rating: 7, toxin_difficulty: 9, damage_type: "L" } };
const jeep = { id: "vehicle-jeep", name: "Jeep", group: "Vehicles — Cars",
  system: { subtype: "vehicle", safe_speed: 60, max_speed: 80, maneuver: 6, durability: 4, structure: 6, weapons_notes: "Civilian vehicles have no weapons..." } };

describe("Gear catalog entries (STORY-13.2)", () => {
  it("become gear items with their subtype fields, unequipped", () => {
    const item = gearEntryToItemData(frag);
    expect(item).toMatchObject({ name: "Fragmentation Grenade", type: "gear" });
    expect(item.system).toMatchObject({ subtype: "explosive", blast_area: 3, blast_power: 12, quantity: 1, equipped: false });
  });

  it("one-line summaries per subtype", () => {
    expect(gearSummary(teflon)).toBe("damage L · armor −1");
    expect(gearSummary(scope)).toBe("diff −2 · aim 2 turns · +2 dice first shot");
    expect(gearSummary(frag)).toBe("area 3 · 12 dice");
    expect(gearSummary(cyanide)).toBe("toxin 7 · diff 9 · L");
    expect(gearSummary(jeep)).toBe("speed 60/80 · maneuver 6 · durability 4 · armed");
  });

  it("gear is a catalog kind and the library imports it with the M20 tag", () => {
    expect(CATALOGS.gear.path).toMatch(/datasource\/M20\/gear\.json$/);
    const lib = libraryItemData("gear", cyanide);
    expect(lib.type).toBe("gear");
    expect(libraryInfo(lib)).toEqual({ source: "M20", sourceId: "gear:toxin-cyanide", group: "Poisons & Drugs" });
  });

  it("search finds gear by subtype", () => {
    expect(groupCatalog([teflon, scope, frag], "sight")[0].entries.map(e => e.name)).toEqual(["Sniper Scope"]);
  });
});

// The local M20 list (ADR-018: not in a public checkout — skipped there)
const gearFile = path.resolve(__dirname, '../../../datasource/M20/gear.json');
describe.skipIf(!fs.existsSync(gearFile))("datasource/M20/gear.json matches the M20 tables", () => {
  const gear = fs.existsSync(gearFile) ? JSON.parse(fs.readFileSync(gearFile, 'utf8')).gear : [];
  const count = (group) => gear.filter(e => e.group === group || e.group.startsWith(group)).length;

  it("has every table row, unique ids, valid subtypes", () => {
    expect(count("Special Ammunition")).toBe(8);
    expect(count("Gun Sights")).toBe(4);
    expect(count("Explosives")).toBe(18);
    expect(count("Diseases")).toBe(16);
    expect(count("Poisons & Drugs")).toBe(19);
    expect(count("Vehicles")).toBe(50);
    expect(new Set(gear.map(e => e.id)).size).toBe(gear.length);
    for (const e of gear) expect(GEAR_SUBTYPES).toContain(e.system.subtype);
  });

  it("book values spot-check", () => {
    const by = (id) => gear.find(e => e.id === id).system;
    expect(by("ammo-incendiary-rounds")).toMatchObject({ damage_override: { rating: 4, type: "A" }, after_hit: { dice: 2, type: "A", turns: 1 } });
    expect(by("ammo-teflon-bullets").armor_reduction).toBe(1);
    expect(by("sight-computer-targeting")).toMatchObject({ difficulty_mod: -3, aim_turns: 1 });
    expect(by("explosive-concussion-grenade")).toMatchObject({ blast_area: 3, blast_power: 8, damage_type: "B", dodge_difficulty: 6 });
    expect(by("explosive-molotov-cocktail")).toMatchObject({ burn: true, damage_type: "A" });
    expect(by("toxin-sarin")).toMatchObject({ toxin_rating: 7, toxin_difficulty: 9, damage_type: "L" });
    expect(by("toxin-alcohol").drugConditionId).toBe("intoxicated");
    expect(by("vehicle-heavy-tank")).toMatchObject({ maneuver: 2, structure: 25 });
    expect(by("vehicle-unicycle").safe_speed).toBe("1 x Str");
  });

  it("every entry becomes a valid library item with a summary", () => {
    for (const e of gear) {
      const item = libraryItemData("gear", e);
      expect(item.type).toBe("gear");
      expect(typeof gearSummary(e)).toBe("string");
    }
  });
});
