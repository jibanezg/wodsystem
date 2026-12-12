import { describe, it, expect, vi, beforeEach } from 'vitest';
import { WodEquipmentCatalogDialog } from '../../module/apps/wod-equipment-catalog-dialog.js';
import { _resetCatalogCache } from '../../module/items/equipment-catalog.js';
import { libraryItemData, libraryPickEntries, LIBRARY_PACK_ID } from '../../module/items/equipment-library.js';

// STORY-13.5 — the Equipment tab's "+" reads the library; the M20 list only when the library is empty.
let library, offered;
const m20 = {
  "systems/wodsystem/datasource/M20/weapons.json": { weapons: [{ id: "colt", name: "Colt M1911", group: "Guns", system: { damage: "4/L" } }] },
  "systems/wodsystem/datasource/M20/gear.json": { gear: [{ id: "ammo-rubber", name: "Rubber Bullets", group: "Special Ammunition", system: { subtype: "ammo" } }] },
};

beforeEach(() => {
  _resetCatalogCache();
  offered = null;
  library = [];
  global.fetch = async (path) => (m20[path] ? { ok: true, json: async () => structuredClone(m20[path]) } : { ok: false });
  global.game = {
    packs: { get: (id) => (id === LIBRARY_PACK_ID ? { getDocuments: async () => library.map(d => ({ id: d._id, toObject: () => structuredClone(d) })) } : null) },
  };
  // Stand-in for the old-style Dialog: record what's offered, click the first entry
  vi.spyOn(WodEquipmentCatalogDialog, "pick").mockImplementation(async (kind, { entries = null } = {}) => {
    const { loadCatalog } = await import('../../module/items/equipment-catalog.js');
    const list = entries ?? await loadCatalog(kind);
    offered = list.map(e => e.name);
    return list[0] ?? "custom";
  });
});

describe("Equipment tab \"+\" pickers (STORY-13.5)", () => {
  it("library items of that type are offered and copied onto the sheet (unequipped, clip full, source kept)", async () => {
    library = [
      { _id: "L1", ...libraryItemData("weapon", { id: "glock", name: "Glock 17", group: "Guns", system: { damage: "4/L", clip: "17+1" } }) },
      { _id: "L2", ...libraryItemData("armor", { id: "vest", name: "Kevlar Vest", group: "Armor", system: { rating: 3 } }) },
    ];
    library[0].system.equipped = true; library[0].system.ammo = 5;
    const data = await WodEquipmentCatalogDialog.pickItemData("weapon");
    expect(offered).toEqual(["Glock 17"]);
    expect(data).toMatchObject({ name: "Glock 17", type: "weapon", system: { damage: "4/L", equipped: false, ammo: null } });
    expect(data.flags.wodsystem.library.sourceId).toBe("weapon:glock");
  });

  it("gear has a picker too, fed by the library", async () => {
    library = [{ _id: "L3", ...libraryItemData("gear", { id: "ammo-teflon", name: "Teflon Bullets", group: "Special Ammunition", system: { subtype: "ammo", armor_reduction: 1 } }) }];
    const data = await WodEquipmentCatalogDialog.pickItemData("gear");
    expect(data).toMatchObject({ name: "Teflon Bullets", type: "gear", system: { subtype: "ammo", armor_reduction: 1 } });
  });

  it("empty library → the M20 list; no library at all → the M20 list", async () => {
    expect(await WodEquipmentCatalogDialog.pickItemData("weapon")).toMatchObject({ name: "Colt M1911", type: "weapon" });
    expect(offered).toEqual(["Colt M1911"]);
    game.packs.get = () => null;
    expect(await WodEquipmentCatalogDialog.pickItemData("gear")).toMatchObject({ name: "Rubber Bullets", type: "gear", system: { subtype: "ammo" } });
  });

  it("nothing anywhere → custom (blank item), as before", async () => {
    expect(await WodEquipmentCatalogDialog.pickItemData("armor")).toBe("custom");
  });

  it("custom library entries are grouped under Custom", () => {
    const entries = libraryPickEntries([{ _id: "c", name: "Zip gun", type: "weapon", system: {}, flags: { wodsystem: { library: { source: "custom", group: "" } } } }], "weapon");
    expect(entries[0]).toMatchObject({ id: "c", name: "Zip gun", group: "Custom" });
  });
});

// ── Code review decision 2a (2026-12-11): until M20 is imported, the M20 list is offered too ──
describe("Equipment tab \"+\" pickers — library not imported yet", () => {
  it("a custom library weapon is offered alongside the M20 list; picking an M20 one copies it", async () => {
    library = [{ _id: "C1", name: "Rail spike", type: "weapon", system: { damage: "Str+1/L" }, flags: { wodsystem: { library: { source: "custom", group: "Custom" } } } }];
    vi.spyOn(WodEquipmentCatalogDialog, "pick").mockImplementation(async (kind, { entries }) => {
      offered = entries.map(e => e.name);
      return entries.find(e => e.name === "Colt M1911");
    });
    const data = await WodEquipmentCatalogDialog.pickItemData("weapon");
    expect(offered).toEqual(["Rail spike", "Colt M1911"]);
    expect(data).toMatchObject({ name: "Colt M1911", type: "weapon" });
  });
});
