import { describe, it, expect, vi, beforeEach } from 'vitest';

// The window extends Foundry's ApplicationV2 — stub just enough to import and drive it
vi.stubGlobal("foundry", { applications: { api: {
  ApplicationV2: class { render() { this.rendered = true; } }, HandlebarsApplicationMixin: (c) => c,
  DialogV2: { confirm: vi.fn(async () => true) },
} } });

const { WodEquipmentLibraryApp } = await import('../../module/apps/wod-equipment-library-app.js');
const { libraryItemData, LIBRARY_PACK_ID } = await import('../../module/items/equipment-library.js');
const { _resetCatalogCache } = await import('../../module/items/equipment-catalog.js');

const glock = libraryItemData("weapon", { id: "glock-17", name: "Glock 17", group: "Conventional Guns",
  system: { weapon_category: "ranged-gun", damage: "4/L", difficulty: 6, clip: "17+1", rate: 3 } });
const vest = libraryItemData("armor", { id: "kevlar-vest", name: "Kevlar Vest", group: "Armor", system: { rating: 3, penalty: -1 } });
const teflon = libraryItemData("gear", { id: "ammo-teflon", name: "Teflon Bullets", group: "Special Ammunition",
  system: { subtype: "ammo", armor_reduction: 1, damage_override: { rating: null, type: "L" } } });

let docs, ItemClass, deletedM20;
beforeEach(() => {
  _resetCatalogCache();
  docs = [glock, vest, teflon].map((d, i) => ({ ...structuredClone(d), _id: `i${i}` }));
  const asDoc = (d) => ({ id: d._id, toObject: () => structuredClone(d) });
  ItemClass = {
    updateDocuments: vi.fn(async (list) => { for (const u of list) {
      const doc = docs.find(d => d._id === u._id);
      for (const [k, v] of Object.entries(u)) {
        if (k === "_id") continue;
        const path = k.split("."); let o = doc;
        while (path.length > 1) o = o[path.shift()];
        o[path[0]] = v;
      }
    } }),
    deleteDocuments: vi.fn(async (ids) => { docs = docs.filter(d => !ids.includes(d._id)); }),
  };
  global.game = {
    user: { isGM: true },
    packs: { get: (id) => (id === LIBRARY_PACK_ID ? { getDocuments: async () => docs.map(asDoc) } : null) },
    i18n: { localize: (k) => k, format: (k) => k },
    settings: { get: () => deletedM20, set: vi.fn(async (_s, _k, v) => { deletedM20 = v; }) },
  };
  deletedM20 = [];
  global.CONFIG = { Item: { documentClass: ItemClass } };
  global.ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
  global.fetch = async () => ({ ok: false });
});

const action = (name) => WodEquipmentLibraryApp.DEFAULT_OPTIONS.actions[name];

describe("Equipment Library window (STORY-13.3)", () => {
  it("lists the library grouped, filtered by type and search", async () => {
    const app = new WodEquipmentLibraryApp();
    let ctx = await app._prepareContext();
    expect(ctx.total).toBe(3);
    expect(ctx.groups.map(g => g.group)).toEqual(["Conventional Guns", "Armor", "Special Ammunition"]);
    expect(ctx.groups[0].items[0]).toMatchObject({ name: "Glock 17", summary: expect.stringContaining("4/L") });

    app._type = "gear";
    ctx = await app._prepareContext();
    expect(ctx.groups.map(g => g.group)).toEqual(["Special Ammunition"]);
    expect(ctx.groups[0].items[0].summary).toBe("damage L · armor −1");

    app._type = "all"; app._query = "kevlar";
    ctx = await app._prepareContext();
    expect(ctx.shown).toBe(1);
  });

  it("details show the stats and the ammunition properties", async () => {
    const app = new WodEquipmentLibraryApp();
    app._selectedId = "i2";
    const ctx = await app._prepareContext();
    expect(ctx.selected).toMatchObject({ name: "Teflon Bullets", typeLabel: "Gear", group: "Special Ammunition", source: "M20" });
    expect(ctx.selected.stats.find(s => s.key === "armor_reduction")).toMatchObject({ label: "Armor reduction", value: 1 });
    expect(ctx.selected.extras).toContainEqual(expect.objectContaining({ label: "Damage (ammo)", value: "as the gun, L" }));
  });

  it("GM edits a library item: stats keep their kind", async () => {
    const app = new WodEquipmentLibraryApp();
    app._selectedId = "i0";
    await app._prepareContext();
    const inputs = { name: "Glock 17 (custom)", description: "Tuned.", "system.difficulty": "5", "system.damage": "5/L", "system.rate": "abc" };
    app.element = { querySelector: (sel) => (sel.startsWith(".wod-lib-edit")
      ? { querySelector: (q) => { const n = q.match(/name="([^"]+)"/)?.[1]; return n in inputs ? { value: inputs[n], checked: false } : null; } }
      : null) };
    action("edit").call(app); // STORY-13.10: Edit opens a working copy; Save reads the form into it
    await action("save").call(app);
    const saved = docs.find(d => d._id === "i0");
    expect(saved.name).toBe("Glock 17 (custom)");
    expect(saved.system).toMatchObject({ difficulty: 5, damage: "5/L", rate: 3, description: "Tuned." });
  });

  it("players can't edit or delete; GM delete removes the item", async () => {
    const app = new WodEquipmentLibraryApp();
    app._selectedId = "i1";
    await app._prepareContext();
    game.user.isGM = false;
    await action("delete").call(app);
    expect(ItemClass.deleteDocuments).not.toHaveBeenCalled();
    game.user.isGM = true;
    await action("delete").call(app);
    expect(docs.map(d => d.name)).not.toContain("Kevlar Vest");
  });

  it("opened from a sheet: Add to <character> copies the item unequipped with a full clip", async () => {
    const actor = { name: "Raiden", isOwner: true, createEmbeddedDocuments: vi.fn(async () => []) };
    const app = new WodEquipmentLibraryApp();
    app._actor = actor;
    app._selectedId = "i0";
    const ctx = await app._prepareContext();
    expect(ctx.actorName).toBe("Raiden");
    await action("addToActor").call(app);
    const [type, [data]] = actor.createEmbeddedDocuments.mock.calls[0];
    expect(type).toBe("Item");
    expect(data).toMatchObject({ name: "Glock 17", type: "weapon", system: { equipped: false, ammo: null } });
    expect(data.flags.wodsystem.library.sourceId).toBe("weapon:glock-17");
  });

  it("not the character's owner: no Add button", async () => {
    const app = new WodEquipmentLibraryApp();
    app._actor = { name: "NPC", isOwner: false };
    expect((await app._prepareContext()).actorName).toBeNull();
  });
});

// ── STORY-13.10: the Modes & features editor in the library window ──
describe("Equipment Library window — modes & features editor (STORY-13.10)", () => {
  /** A fake window element: forms by selector, and the editor's delegated listeners. */
  function fakeElement(forms = {}) {
    const listeners = {};
    return {
      dataset: {},
      listeners,
      contains: () => true,
      addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); },
      querySelector: (sel) => forms[sel] ?? null,
    };
  }
  /** Fire an editor control: a button (click) or an input (change). */
  function fire(el, data, { tag = "BUTTON", type = "button", value, checked } = {}) {
    const control = { tagName: tag, type, value, checked, dataset: data, closest: (s) => (s === "[data-me-op]" ? control : { dataset: { itemId: "x" } }) };
    for (const fn of el.listeners[tag === "BUTTON" ? "click" : "change"] ?? []) fn({ target: control, preventDefault() {}, stopPropagation() {} });
  }
  const noForm = { querySelector: () => null };

  beforeEach(() => {
    global.Hooks = { on: vi.fn(() => 1), off: vi.fn() };
    global.foundry.utils = { randomID: () => "newMode1" };
  });

  it("GM: Edit → add a mode, tick Area attack, step its size → Save writes the mode and its feature", async () => {
    const app = new WodEquipmentLibraryApp();
    app._selectedId = "i0";
    await app._prepareContext();
    app.element = fakeElement({ ".wod-lib-edit:not(.wod-lib-draft)": noForm });
    action("edit").call(app);
    app._onRender({}, {});

    fire(app.element, { meOp: "addMode" });
    fire(app.element, { meOp: "toggleFeature", modeId: "newMode1", featureId: "area" }, { tag: "INPUT", type: "checkbox", checked: true });
    fire(app.element, { meOp: "step", modeId: "newMode1", featureId: "area", index: "0", key: "size", step: "1" });

    const ctx = await app._prepareContext();
    const mode = ctx.selected.modesEditor.modes[0];
    expect(mode.features.find(f => f.id === "area").on).toBe(true);

    await action("save").call(app);
    const saved = docs.find(d => d._id === "i0");
    expect(saved.system.profiles).toHaveLength(1);
    expect(saved.system.profiles[0].features).toEqual([{ id: "area", params: expect.objectContaining({ size: 2 }) }]);
  });

  it("player: the proposal form carries the modes and features they set", async () => {
    game.user.isGM = false;
    const actor = { id: "a1", name: "Raiden", isOwner: true, flags: { wodsystem: {} }, update: vi.fn(async function (u) {
      for (const [k, v] of Object.entries(u)) { const id = k.split(".").pop(); (this.flags.wodsystem.equipmentProposalsById ??= {})[id] = v; }
    }) };
    game.user.character = actor;
    const app = new WodEquipmentLibraryApp();
    app._actor = actor;
    await app._prepareContext();
    action("newItem").call(app);
    app.element = fakeElement({ ".wod-lib-draft": { querySelector: (q) => (q === '[name="name"]' ? { value: "Bolas" } : null) } });
    app._onRender({}, {});

    fire(app.element, { meOp: "toggleFeature", featureId: "causesStatus" }, { tag: "INPUT", type: "checkbox", checked: true });
    fire(app.element, { meOp: "param", featureId: "causesStatus", index: "0", key: "status" }, { tag: "SELECT", type: "select-one", value: "immobilized" });

    await action("submitDraft").call(app);
    const sent = Object.values(actor.flags.wodsystem.equipmentProposalsById)[0];
    expect(sent).toMatchObject({ kind: "new", data: { name: "Bolas", type: "weapon" } });
    expect(sent.data.system.features).toEqual([{ id: "causesStatus", params: expect.objectContaining({ status: "immobilized", when: "hit" }) }]);
  });
});

// ── Code review of Epic 13, group 1 (2026-12-11) ──
describe("Equipment Library window — review fixes", () => {
  it("typed text in an open form survives a re-render (search, list refresh)", async () => {
    game.user.isGM = true;
    const app = new WodEquipmentLibraryApp();
    await app._prepareContext();
    action("newItem").call(app);
    await app._prepareContext(); // first render of the new form
    app.element = { querySelector: (sel) => (sel === ".wod-lib-draft"
      ? { dataset: { formKey: String(app._draft.key) }, querySelector: (q) => (q === '[name="name"]' ? { value: "Half-typed" } : null) }
      : null) };
    app._query = "glock"; // e.g. the search box re-renders the window
    const ctx = await app._prepareContext();
    expect(ctx.draft.name).toBe("Half-typed");
  });

  it("GM: saving an M20 entry tags it edited; deleting one remembers it for the import", async () => {
    const app = new WodEquipmentLibraryApp();
    app._selectedId = "i0";
    await app._prepareContext();
    app.element = { querySelector: () => null };
    action("edit").call(app);
    await action("save").call(app);
    expect(ItemClass.updateDocuments.mock.calls.at(-1)[0][0]["flags.wodsystem.library.edited"]).toBe(true);
    app._selectedId = "i1";
    await action("delete").call(app);
    expect(deletedM20).toEqual(["armor:kevlar-vest"]);
  });

  it("GM's new item form offers the Resources rating; a player's proposal form doesn't", async () => {
    const app = new WodEquipmentLibraryApp();
    await app._prepareContext();
    action("newItem").call(app);
    expect((await app._prepareContext()).draft.stats.map(s => s.key)).toContain("resource_tier");
    game.user.isGM = false;
    game.user.character = { name: "Raiden", isOwner: true, flags: {} };
    action("newItem").call(app);
    expect((await app._prepareContext()).draft.stats.map(s => s.key)).not.toContain("resource_tier");
  });
});
