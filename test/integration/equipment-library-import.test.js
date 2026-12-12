import { describe, it, expect, beforeEach, vi } from 'vitest';
import { EquipmentLibrary } from '../../module/items/equipment-library-service.js';
import { _resetCatalogCache } from '../../module/items/equipment-catalog.js';
import { LIBRARY_PACK_ID } from '../../module/items/equipment-library.js';

// A world compendium in memory: createDocuments / updateDocuments write into it
function makeWorld() {
  const docs = [];
  let pack = null;
  const ItemClass = {
    createDocuments: vi.fn(async (list) => {
      for (const d of list) docs.push({ _id: `id${docs.length + 1}`, ...structuredClone(d),
        system: { spent_clips: 0, crossbow: false, ...structuredClone(d.system) } });
    }),
    updateDocuments: vi.fn(async (list) => {
      for (const u of list) {
        const doc = docs.find(x => x._id === u._id);
        Object.assign(doc, structuredClone({ ...u, system: { ...doc.system, ...u.system } }));
      }
    }),
  };
  const createCompendium = vi.fn(async (meta) => {
    pack = { collection: `world.${meta.name}`, metadata: meta, locked: false,
      getDocuments: async () => docs.map(d => structuredClone(d)), configure: vi.fn() };
    return pack;
  });
  return { docs, ItemClass, createCompendium, getPack: () => pack };
}

const lists = {
  "systems/wodsystem/datasource/M20/weapons.json": { weapons: [
    { id: "glock-17", name: "Glock 17", group: "Conventional Guns", system: { weapon_category: "ranged-gun", damage: "4/L", clip: "17+1" } },
    { id: "bolan", name: "Bolan Mk.13 Weapons System", group: "Technocracy", system: { weapon_category: "ranged-military", damage: "7/L", clip: "50",
      profiles: [{ id: "grenade", name: "Grenade launcher", clip: "6" }] } },
  ] },
  "systems/wodsystem/datasource/M20/armor.json": { armor: [
    { id: "kevlar-vest", name: "Kevlar Vest", group: "Armor", system: { rating: 3, penalty: -1 } },
  ] },  "systems/wodsystem/datasource/M20/gear.json": { gear: [
    { id: "ammo-teflon-bullets", name: "Teflon Bullets", group: "Special Ammunition", system: { subtype: "ammo", armor_reduction: 1 } },
  ] },
};
const fetcher = async (path) => (lists[path] ? { ok: true, json: async () => structuredClone(lists[path]) } : { ok: false });

let world, deletedM20;
beforeEach(() => {
  _resetCatalogCache();
  world = makeWorld();
  global.game = {
    user: { isGM: true },
    packs: { get: (id) => (id === LIBRARY_PACK_ID ? world.getPack() : null) },
    i18n: { localize: (k) => k, format: (k) => k },
    settings: { get: () => deletedM20, set: async (_s, _k, v) => { deletedM20 = v; } },
  };
  deletedM20 = [];
  global.foundry = { documents: { collections: { CompendiumCollection: { createCompendium: world.createCompendium } } } };
  global.CONFIG = { Item: { documentClass: world.ItemClass } };
  global.ui = { notifications: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } };
});

describe("Equipment Library import (GM)", () => {
  it("creates the world compendium once and fills it from the M20 lists", async () => {
    const first = await EquipmentLibrary.importM20({ fetcher });
    expect(first).toEqual({ created: 4, updated: 0, unchanged: 0, custom: 0, kept: 0, skipped: 0 });
    expect(world.createCompendium).toHaveBeenCalledTimes(1);
    expect(world.createCompendium.mock.calls[0][0]).toMatchObject({ type: "Item", name: "wod-equipment-library", packageType: "world" });
    expect(world.docs.map(d => d.name)).toEqual(["Glock 17", "Bolan Mk.13 Weapons System", "Kevlar Vest", "Teflon Bullets"]);
    expect(world.docs.find(d => d.name === "Teflon Bullets")).toMatchObject({ type: "gear", system: { subtype: "ammo", armor_reduction: 1 } });
  });

  it("importing again adds no duplicates and leaves custom items alone", async () => {
    await EquipmentLibrary.importM20({ fetcher });
    world.docs.push({ _id: "custom1", name: "Jury-rigged Shotgun", type: "weapon", system: {}, flags: {} });
    const again = await EquipmentLibrary.importM20({ fetcher });
    expect(again).toEqual({ created: 0, updated: 0, unchanged: 4, custom: 1, kept: 0, skipped: 0 });
    expect(world.createCompendium).toHaveBeenCalledTimes(1);
    expect(world.docs).toHaveLength(5);
    expect(world.docs.find(d => d._id === "custom1").name).toBe("Jury-rigged Shotgun");
  });

  it("a changed M20 entry is updated, not duplicated", async () => {
    await EquipmentLibrary.importM20({ fetcher });
    lists["systems/wodsystem/datasource/M20/armor.json"].armor[0].system.rating = 4;
    _resetCatalogCache();
    const again = await EquipmentLibrary.importM20({ fetcher });
    expect(again).toMatchObject({ created: 0, updated: 1 });
    expect(world.docs.find(d => d.name === "Kevlar Vest").system.rating).toBe(4);
    lists["systems/wodsystem/datasource/M20/armor.json"].armor[0].system.rating = 3;
  });

  it("players can't import; a public install without M20 data has nothing to import", async () => {
    game.user.isGM = false;
    expect((await EquipmentLibrary.importM20({ fetcher })).error).toBeTruthy();
    game.user.isGM = true;
    _resetCatalogCache();
    expect((await EquipmentLibrary.importM20({ fetcher: async () => ({ ok: false }) })).error).toBeTruthy();
    expect(world.createCompendium).not.toHaveBeenCalled();
  });
});

// ── Code review of Epic 13, group 1 (2026-12-11) — decision 1a ──
describe("Equipment Library import — GM edits and deletions survive", () => {
  it("an M20 entry the GM edited is kept; one the GM deleted isn't brought back", async () => {
    await EquipmentLibrary.importM20({ fetcher });
    const glock = world.docs.find(d => d.name === "Glock 17");
    glock.name = "Glock 17 (house)";
    glock.flags.wodsystem.library.edited = true;
    const vest = world.docs.find(d => d.name === "Kevlar Vest");
    await EquipmentLibrary.rememberDeleted([vest]);
    world.docs.splice(world.docs.indexOf(vest), 1);

    const again = await EquipmentLibrary.importM20({ fetcher });
    expect(again).toMatchObject({ created: 0, kept: 1, skipped: 1 });
    expect(world.docs.map(d => d.name)).toContain("Glock 17 (house)");
    expect(world.docs.map(d => d.name)).not.toContain("Kevlar Vest");
  });

  it("a locked library is unlocked for the import and locked again after", async () => {
    await EquipmentLibrary.importM20({ fetcher });
    const pack = world.getPack();
    pack.locked = true;
    pack.configure.mockImplementation(async ({ locked }) => { pack.locked = locked; });
    await EquipmentLibrary.importM20({ fetcher });
    expect(pack.configure.mock.calls.map(c => c[0].locked)).toEqual([false, true]);
    expect(pack.locked).toBe(true);
  });

  it("two imports at once run once (no duplicate entries, one compendium)", async () => {
    const [a, b] = await Promise.all([EquipmentLibrary.importM20({ fetcher }), EquipmentLibrary.importM20({ fetcher })]);
    expect(a).toBe(b);
    expect(world.createCompendium).toHaveBeenCalledTimes(1);
    expect(world.docs).toHaveLength(4);
  });
});
