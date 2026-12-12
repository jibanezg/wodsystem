import { describe, it, expect } from 'vitest';
import {
  libraryItemData, planImport, groupLibrary, libraryInfo, m20SourceId, LIBRARY_PACK_ID,
} from '../../../module/items/equipment-library.js';

const glock = { id: "glock-17", name: "Glock 17", group: "Conventional Guns",
  system: { weapon_category: "ranged-gun", damage: "4/L", difficulty: 6, range: "20", rate: 3, clip: "17+1" } };
const vest = { id: "kevlar-vest", name: "Kevlar Vest", group: "Armor", system: { rating: 3, penalty: -1 } };
const bolan = { id: "technocracy-bolan-mk-13-weapons-system", name: "Bolan Mk.13 Weapons System", group: "Technocracy",
  system: { weapon_category: "ranged-military", damage: "7/L", clip: "50", auto_capable: true,
    profiles: [{ id: "grenade", name: "Grenade launcher", damage: "6/L", clip: "6" }] } };

describe("Equipment Library — entry → library item", () => {
  it("weapons and armor get the sheet's stats, a resource tier and the M20 tag", () => {
    const w = libraryItemData("weapon", glock);
    expect(w).toMatchObject({ name: "Glock 17", type: "weapon" });
    expect(w.system).toMatchObject({ damage: "4/L", clip: "17+1", equipped: false, ammo: null, resource_tier: 0 });
    expect(libraryInfo(w)).toEqual({ source: "M20", sourceId: "weapon:glock-17", group: "Conventional Guns" });

    const a = libraryItemData("armor", vest);
    expect(a).toMatchObject({ name: "Kevlar Vest", type: "armor" });
    expect(libraryInfo(a).sourceId).toBe("armor:kevlar-vest");
  });

  it("the Bolan keeps its modes (profiles) with their own clips", () => {
    const b = libraryItemData("weapon", bolan);
    expect(b.system.profiles).toHaveLength(1);
    expect(b.system.profiles[0]).toMatchObject({ id: "grenade", clip: "6", ammo: null });
  });

  it("the pack id is the world compendium", () => {
    expect(LIBRARY_PACK_ID).toBe("world.wod-equipment-library");
    expect(m20SourceId("armor", vest)).toBe("armor:kevlar-vest");
  });
});

describe("Equipment Library — import plan", () => {
  const stored = (data, id) => ({ _id: id, ...structuredClone(data),
    system: { ...structuredClone(data.system), spent_clips: 0, crossbow: false } }); // + template defaults

  it("first import creates everything", () => {
    const plan = planImport([], [libraryItemData("weapon", glock), libraryItemData("armor", vest)]);
    expect(plan.create).toHaveLength(2);
    expect(plan.update).toHaveLength(0);
  });

  it("importing again: unchanged entries are left alone (template defaults don't count as changes)", () => {
    const g = libraryItemData("weapon", glock);
    const plan = planImport([stored(g, "a1")], [g]);
    expect(plan).toMatchObject({ create: [], update: [], unchanged: 1, custom: 0 });
  });

  it("a changed M20 entry is updated in place", () => {
    const g = libraryItemData("weapon", glock);
    const changed = libraryItemData("weapon", { ...glock, system: { ...glock.system, damage: "5/L" } });
    const plan = planImport([stored(g, "a1")], [changed]);
    expect(plan.update).toHaveLength(1);
    expect(plan.update[0]._id).toBe("a1");
    expect(plan.update[0].system.damage).toBe("5/L");
  });

  it("items the GM or players added are never touched", () => {
    const custom = { _id: "c1", name: "Pulse Rifle", type: "weapon", system: {}, flags: { wodsystem: { library: { source: "custom" } } } };
    const plain = { _id: "c2", name: "Rope", type: "gear", system: {}, flags: {} };
    const plan = planImport([custom, plain], [libraryItemData("weapon", glock)]);
    expect(plan.custom).toBe(2);
    expect(plan.create).toHaveLength(1);
    expect(plan.update).toHaveLength(0);
  });

  it("a duplicate id in a list is imported once", () => {
    const plan = planImport([], [libraryItemData("weapon", glock), libraryItemData("weapon", glock)]);
    expect(plan.create).toHaveLength(1);
  });
});

describe("Equipment Library — search and groups", () => {
  const items = [libraryItemData("weapon", glock), libraryItemData("armor", vest), libraryItemData("weapon", bolan)];
  it("groups by the M20 group, filters by type and words", () => {
    expect(groupLibrary(items).map(g => g.group)).toEqual(["Conventional Guns", "Armor", "Technocracy"]);
    expect(groupLibrary(items, { type: "armor" }).map(g => g.group)).toEqual(["Armor"]);
    expect(groupLibrary(items, { query: "bolan" })[0].items[0].name).toMatch(/Bolan/);
    expect(groupLibrary(items, { query: "ranged-gun glock" })).toHaveLength(1);
    expect(groupLibrary(items, { query: "nothing-like-this" })).toEqual([]);
  });
});

import { libraryStats, libraryExtras, parseLibraryField, libraryTypeFromSheetFilter, libraryItemToActorData } from '../../../module/items/equipment-library.js';

describe("Equipment Library window helpers (STORY-13.3)", () => {
  it("stats: simple fields only, ordered, readable labels; empties hidden unless editing", () => {
    const item = { system: { damage: "4/L", difficulty: 6, equipped: true, ammo: 3, revolver: false, range: "", profiles: [{}], description: "x" } };
    expect(libraryStats(item).map(s => s.key)).toEqual(["damage", "difficulty"]);
    expect(libraryStats(item, { forEdit: true }).map(s => s.key)).toEqual(["damage", "difficulty", "range", "revolver"]);
    expect(libraryStats(item)[1]).toEqual({ key: "difficulty", label: "Difficulty", value: 6, kind: "number" });
  });
  it("extras: Bolan modes, ammo damage / area / after-hit", () => {
    expect(libraryExtras({ system: { profiles: [{ name: "Grenade launcher", damage: "6/L", clip: "6" }] } }))
      .toEqual([expect.objectContaining({ key: "mode", label: "Mode: Grenade launcher", value: "6/L · clip 6" })]);
    const inc = libraryExtras({ system: { damage_override: { rating: 4, type: "A" }, after_hit: { dice: 2, type: "A", turns: 1 } } });
    expect(inc).toEqual([expect.objectContaining({ label: "Damage (ammo)", value: "4/A" }), expect.objectContaining({ label: "After a hit", value: "2 A for 1 turn" })]);
  });
  it("edit parsing keeps the field's kind", () => {
    expect(parseLibraryField("number", "7", 6)).toBe(7);
    expect(parseLibraryField("number", "x", 6)).toBe(6);
    expect(parseLibraryField("boolean", true, false)).toBe(true);
    expect(parseLibraryField("text", 5, "")).toBe("5");
  });
  it("sheet tab → library type", () => {
    expect(libraryTypeFromSheetFilter("armor")).toBe("armor");
    expect(libraryTypeFromSheetFilter("gear")).toBe("gear");
    expect(libraryTypeFromSheetFilter(undefined)).toBe("weapon");
  });
  it("copy for a character: unequipped, clips full, source kept", () => {
    const data = libraryItemToActorData({ ...libraryItemData("weapon", bolan), _id: "x", system: { ...libraryItemData("weapon", bolan).system, equipped: true, ammo: 2 } });
    expect(data._id).toBeUndefined();
    expect(data.system).toMatchObject({ equipped: false, ammo: null });
    expect(data.system.profiles[0].ammo).toBeNull();
    expect(libraryInfo(data).sourceId).toBe("weapon:technocracy-bolan-mk-13-weapons-system");
  });
});
