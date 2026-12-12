import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.stubGlobal("foundry", { applications: { api: {
  ApplicationV2: class { render() { this.rendered = true; } }, HandlebarsApplicationMixin: (c) => c,
  DialogV2: { confirm: vi.fn(async () => true) },
} } });

const { EquipmentProposals } = await import('../../module/items/equipment-proposals-service.js');
const { WodEquipmentLibraryApp } = await import('../../module/apps/wod-equipment-library-app.js');
const { LIBRARY_PACK_ID } = await import('../../module/items/equipment-library.js');
const { _resetCatalogCache } = await import('../../module/items/equipment-catalog.js');

// An actor whose update() writes dotted keys the way Foundry does ("a.b.c", "a.b.-=c" deletes)
function makeActor(id, name, items = []) {
  const actor = {
    id, name, isOwner: true, flags: { wodsystem: {} },
    items: new Map(items.map(i => [i.id, i])),
    getFlag: (scope, key) => actor.flags[scope]?.[key],
    update: vi.fn(async (changes) => {
      for (const [k, v] of Object.entries(changes)) {
        const path = k.split(".");
        let o = actor;
        while (path.length > 1) o = (o[path[0]] ??= {}), path.shift();
        if (path[0].startsWith("-=")) delete o[path[0].slice(2)];
        else o[path[0]] = structuredClone(v);
      }
    }),
  };
  return actor;
}
const pendingOf = (actor) => Object.values(actor.flags.wodsystem.equipmentProposalsById ?? {});

let library, raiden, vera, pipe;
beforeEach(() => {
  _resetCatalogCache();
  library = [];
  pipe = { id: "it1", name: "Pipe gun", update: vi.fn(async () => {}) };
  raiden = makeActor("a1", "Raiden", [pipe]);
  vera = makeActor("a2", "Vera");
  const actors = [raiden, vera];
  global.game = {
    user: { id: "u1", name: "Ana", isGM: false, character: raiden },
    actors: { contents: actors, get: (id) => actors.find(a => a.id === id) },
    packs: { get: (id) => (id === LIBRARY_PACK_ID ? { locked: false, collection: LIBRARY_PACK_ID,
      getDocuments: async () => library.map(d => ({ id: d._id, toObject: () => structuredClone(d) })) } : null) },
    i18n: { localize: (k) => k, format: (k) => k },
  };
  global.CONFIG = { Item: { documentClass: {
    createDocuments: vi.fn(async (list) => list.map(d => { const doc = { _id: `L${library.length + 1}`, ...structuredClone(d) }; library.push(doc); return { id: doc._id }; })),
  } } };
  global.ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
  global.fetch = async () => ({ ok: false });
});

const asGM = () => { game.user = { id: "gm", name: "GM", isGM: true }; };

describe("Equipment proposals (STORY-13.4)", () => {
  it("player proposes → stored on their own character; GM sees it; approve → library only", async () => {
    const { proposal } = await EquipmentProposals.propose(raiden, { name: "Zip gun", type: "weapon", system: { damage: "3/L" } });
    expect(pendingOf(raiden)).toHaveLength(1);

    asGM();
    const pending = EquipmentProposals.pending();
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ actorName: "Raiden", proposal: { data: { name: "Zip gun" }, byName: "Ana" } });

    expect(await EquipmentProposals.approve("a1", proposal.id)).toEqual({ ok: true });
    expect(library).toHaveLength(1);
    expect(library[0]).toMatchObject({ name: "Zip gun", type: "weapon", flags: { wodsystem: { library: { source: "custom", proposedBy: "Ana" } } } });
    expect(pendingOf(raiden)).toEqual([]);
    expect(raiden.flags.wodsystem.equipmentProposalHistory[0]).toMatchObject({ name: "Zip gun", status: "approved" });
    expect(raiden.items.get("it1").update).not.toHaveBeenCalled(); // library only, not the sheet
  });

  it("GM can edit before approving", async () => {
    const { proposal } = await EquipmentProposals.propose(raiden, { name: "Zip gun", type: "weapon", system: { damage: "6/L" } });
    asGM();
    await EquipmentProposals.approve("a1", proposal.id, { name: "Zip gun (nerfed)", type: "weapon", system: { damage: "3/L" } });
    expect(library[0]).toMatchObject({ name: "Zip gun (nerfed)", system: { damage: "3/L" } });
    expect(raiden.flags.wodsystem.equipmentProposalHistory[0].name).toBe("Zip gun (nerfed)");
  });

  it("deny: nothing goes in the library, the player sees the decision", async () => {
    const { proposal } = await EquipmentProposals.propose(raiden, { name: "Death ray", type: "weapon", system: {} });
    asGM();
    await EquipmentProposals.deny("a1", proposal.id);
    expect(library).toEqual([]);
    expect(EquipmentProposals.mine(raiden)).toMatchObject({ pending: [], history: [{ name: "Death ray", status: "denied" }] });
  });

  it("a change proposal updates the player's own item when approved", async () => {
    // STORY-13.10: a change proposal carries the modes / features the player edited — nothing else
    const features = [{ id: "flatDamage", params: {} }];
    const { proposal } = await EquipmentProposals.propose(raiden, { name: "Pipe gun", type: "weapon", system: { damage: "5/L", features } }, { kind: "change", itemId: "it1" });
    asGM();
    await EquipmentProposals.approve("a1", proposal.id);
    expect(pipe.update).toHaveBeenCalledWith({ system: { features } }); // the item keeps its current name
    expect(library).toEqual([]);
  });

  it("players can't approve; withdraw removes their own proposal; no name → refused", async () => {
    const { proposal } = await EquipmentProposals.propose(raiden, { name: "Zip gun", type: "weapon", system: {} });
    expect((await EquipmentProposals.approve("a1", proposal.id)).error).toBeTruthy();
    await EquipmentProposals.withdraw(raiden, proposal.id);
    expect(EquipmentProposals.mine(raiden).history[0].status).toBe("withdrawn");
    expect((await EquipmentProposals.propose(raiden, { name: "", type: "weapon" })).error).toBe("WODSYSTEM.EquipmentLibrary.NeedName".split(".").pop());
    vera.isOwner = false;
    expect((await EquipmentProposals.propose(vera, { name: "X", type: "gear" })).error).toBeTruthy();
  });
});

describe("Equipment Library window — proposals (STORY-13.4)", () => {
  const action = (name) => WodEquipmentLibraryApp.DEFAULT_OPTIONS.actions[name];
  const formFrom = (values) => ({ querySelector: (sel) => (sel === ".wod-lib-draft"
    ? { querySelector: (q) => { const n = q.match(/name="([^"]+)"/)?.[1]; return n in values ? { value: values[n], checked: !!values[n] } : null; } }
    : null) });

  it("player: Propose item → form → Send to GM", async () => {
    const app = new WodEquipmentLibraryApp();
    app._type = "gear";
    action("newItem").call(app);
    let ctx = await app._prepareContext();
    expect(ctx.draft).toMatchObject({ isGear: true, proposerName: "Raiden" });
    expect(ctx.draft.gearKinds.map(k => k.value)).toContain("ammo");
    app.element = formFrom({ name: "Silver bullets", "system.quantity": "12", description: "Blessed." });
    await action("submitDraft").call(app);
    const sent = pendingOf(raiden)[0];
    expect(sent.data).toMatchObject({ name: "Silver bullets", type: "gear", system: { quantity: 12, description: "Blessed." } });
    expect(app._draft).toBeNull();
    ctx = await app._prepareContext();
    expect(ctx.pendingCount).toBe(1);
    expect(ctx.myProposals.pending[0].name).toBe("Silver bullets");
  });

  it("GM: Proposals view lists them; Approve puts the item in the library", async () => {
    await EquipmentProposals.propose(raiden, { name: "Zip gun", type: "weapon", system: { damage: "3/L" } });
    asGM();
    const app = new WodEquipmentLibraryApp();
    action("setView").call(app, null, { dataset: { view: "proposals" } });
    let ctx = await app._prepareContext();
    expect(ctx.pendingCount).toBe(1);
    const row = ctx.gmProposals[0];
    action("selectProposal").call(app, null, { dataset: { actorId: row.actorId, id: row.id } });
    ctx = await app._prepareContext();
    expect(ctx.proposal).toMatchObject({ name: "Zip gun", who: "Ana (Raiden)" });
    await action("approveProposal").call(app, null, { dataset: { actorId: row.actorId, id: row.id } });
    expect(library.map(i => i.name)).toEqual(["Zip gun"]);
    expect((await app._prepareContext()).pendingCount).toBe(0);
  });

  it("GM: New item goes straight into the library", async () => {
    asGM();
    const app = new WodEquipmentLibraryApp();
    action("newItem").call(app);
    expect(app._draft.mode).toBe("gmNew");
    app.element = formFrom({ name: "Rail spike", "system.damage": "Str+1/L" });
    await action("submitDraft").call(app);
    expect(library[0]).toMatchObject({ name: "Rail spike", system: { damage: "Str+1/L" }, flags: { wodsystem: { library: { source: "custom" } } } });
  });
});

// ── Code review of Epic 13, group 1 (2026-12-11) ──
describe("Equipment proposals — review fixes", () => {
  it("double-clicked Approve puts the item in the library once", async () => {
    const { proposal } = await EquipmentProposals.propose(raiden, { name: "Zip gun", type: "weapon", system: {} });
    asGM();
    const [a, b] = await Promise.all([EquipmentProposals.approve("a1", proposal.id), EquipmentProposals.approve("a1", proposal.id)]);
    expect(library).toHaveLength(1);
    expect([a, b].filter(r => r.ok)).toHaveLength(1);
  });

  it("deciding one proposal only removes that one (each has its own key)", async () => {
    const { proposal: p1 } = await EquipmentProposals.propose(raiden, { name: "One", type: "weapon", system: {} });
    await EquipmentProposals.propose(raiden, { name: "Two", type: "gear", system: {} });
    asGM();
    await EquipmentProposals.deny("a1", p1.id);
    const written = raiden.update.mock.calls.at(-1)[0];
    expect(Object.keys(written)).toEqual(["flags.wodsystem.equipmentProposalHistory", `flags.wodsystem.equipmentProposalsById.-=${p1.id}`]);
    expect(pendingOf(raiden).map(p => p.data.name)).toEqual(["Two"]);
  });

  it("a second change for the same item replaces the one still waiting", async () => {
    await EquipmentProposals.propose(raiden, { name: "Pipe gun", type: "weapon", system: { features: [] } }, { kind: "change", itemId: "it1" });
    await EquipmentProposals.propose(raiden, { name: "Pipe gun", type: "weapon", system: { features: [{ id: "flatDamage", params: {} }] } }, { kind: "change", itemId: "it1" });
    expect(pendingOf(raiden)).toHaveLength(1);
    expect(pendingOf(raiden)[0].data.system.features).toHaveLength(1);
  });

  it("proposals stored by the first version (an array) are still listed and decided", async () => {
    raiden.flags.wodsystem.equipmentProposals = [{ id: "old1", kind: "new", data: { name: "Old", type: "gear", system: {} }, by: "u1", byName: "Ana", at: 1, status: "pending" }];
    asGM();
    expect(EquipmentProposals.pending().map(e => e.proposal.id)).toEqual(["old1"]);
    await EquipmentProposals.approve("a1", "old1");
    expect(library.map(i => i.name)).toEqual(["Old"]);
    expect(raiden.flags.wodsystem.equipmentProposals).toEqual([]);
  });

  it("unlinked token actors' proposals reach the GM (found by UUID)", async () => {
    const goon = makeActor("a1", "Goon (token)");
    goon.isToken = true;
    goon.uuid = "Scene.s1.Token.t1.Actor.a1";
    game.scenes = { contents: [{ tokens: { contents: [{ actorLink: false, actor: goon }] } }] };
    globalThis.fromUuidSync = (uuid) => (uuid === goon.uuid ? goon : null);
    await EquipmentProposals.propose(goon, { name: "Shiv", type: "weapon", system: {} });
    asGM();
    const [entry] = EquipmentProposals.pending();
    expect(entry).toMatchObject({ actorId: goon.uuid, actorName: "Goon (token)" });
    expect((await EquipmentProposals.approve(entry.actorId, entry.proposal.id)).ok).toBe(true);
    expect(library.map(i => i.name)).toEqual(["Shiv"]);
    delete globalThis.fromUuidSync;
  });

  it("the GM is told only when a proposal arrives — not when one is withdrawn", () => {
    const handlers = {};
    global.Hooks = { on: (name, fn) => { handlers[name] = fn; }, callAll: vi.fn() };
    EquipmentProposals.registerHooks();
    asGM();
    raiden.flags.wodsystem.equipmentProposalsById = { n1: { id: "n1", data: { name: "X", type: "gear" }, at: 1, status: "pending" } };
    handlers.updateActor(raiden, { flags: { wodsystem: { equipmentProposalsById: { n1: { id: "n1" } } } } }, {}, "u1");
    expect(ui.notifications.info).toHaveBeenCalledTimes(1);
    handlers.updateActor(raiden, { flags: { wodsystem: { equipmentProposalsById: { "-=n2": null } } } }, {}, "u1");
    expect(ui.notifications.info).toHaveBeenCalledTimes(1);
  });
});
