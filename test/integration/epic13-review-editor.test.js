/**
 * Code review of Epic 13, group 4 — STORY-13.10 Modes & features editor, the sheet / library
 * wiring (2026-12-12). User decisions: (1) the editor sets custom ammunition's own fields;
 * (2) players change a weapon's modes only through the editor (sent to the GM — it changes
 * the item in their inventory, never the library); (3) the Library footer button stays.
 *
 * The sheet path runs the sheet's own handlers (`_onModesEdit`, `_sendModesProposal`, the profile
 * row handlers) on a sheet object, and the GM's approval through EquipmentProposals.approve.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

globalThis.ActorSheet ??= class {};
globalThis.Application ??= class {};
globalThis.FormApplication ??= class {};
globalThis.Dialog ??= class {};
foundry.applications ??= {};
foundry.applications.api ??= {};
foundry.applications.api.ApplicationV2 ??= class { render() {} };
foundry.applications.api.HandlebarsApplicationMixin ??= (c) => c;
foundry.applications.api.DialogV2 ??= class {};
foundry.utils ??= {};
let idSeq = 0;
foundry.utils.randomID = () => `r${++idSeq}`;

const { WodActorSheet } = await import('../../module/actor/template/wod-actor-sheet.js');
const { EquipmentProposals } = await import('../../module/items/equipment-proposals-service.js');
const { editorView, applyEdit, changeProposalPatch, describeChange } = await import('../../module/items/modes-editor.js');
const { effectiveSystem, weaponOptions } = await import('../../module/combat/domain/weapon-profiles.js');
const { roundEffects, ammoFits, ammoTags } = await import('../../module/items/ammunition.js');

/** An item whose update() writes "system.x" keys / { system } the way Foundry does. */
function makeItem(id, type, system, name = id) {
  const item = { id, _id: id, type, name, system: structuredClone(system) };
  item.update = vi.fn(async (changes) => {
    await Promise.resolve(); // a round trip: the next click lands before this one is applied
    if (changes.system) Object.assign(item.system, structuredClone(changes.system));
    for (const [k, v] of Object.entries(changes)) if (k.startsWith("system.")) item.system[k.slice(7)] = structuredClone(v);
  });
  return item;
}
function makeActor(items) {
  const actor = {
    id: "a1", name: "Raiden", isOwner: true, flags: { wodsystem: {} },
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
function makeSheet(actor) {
  const sheet = Object.create(WodActorSheet.prototype);
  Object.assign(sheet, { actor, render: vi.fn(), isEditable: true });
  return sheet;
}
const asGM = () => { game.user = { id: "gm", name: "GM", isGM: true }; };
const asPlayer = () => { game.user = { id: "u1", name: "Ana", isGM: false }; };
const pending = (actor) => Object.values(actor.flags.wodsystem.equipmentProposalsById ?? {}).filter(p => p.status === "pending");

let taser, actor, sheet;
beforeEach(() => {
  idSeq = 0;
  taser = makeItem("w1", "weapon", {
    weapon_category: "ranged-gun", damage: "4/B", difficulty: 8, clip: "6", ammo: 6,
    features: [{ id: "flatDamage", params: {} }],
    profiles: [{ id: "p1", name: "Bayonet", weapon_category: "melee-blade", damage: "1/L", ammo: null }],
  });
  actor = makeActor([taser]);
  sheet = makeSheet(actor);
  game.actors = { contents: [actor], get: (id) => (id === actor.id ? actor : null) };
  game.i18n = { localize: (k) => k, format: (k) => k };
  game.wod = { equipmentProposals: EquipmentProposals };
  game.packs = { get: () => null };
  global.ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
  asPlayer();
});

describe("The sheet: GM edits at once, a player's go to the GM", () => {
  it("GM: an edit changes the item at once; two quick clicks both land", async () => {
    asGM();
    sheet._onModesEdit("w1", { op: "addMode" });
    await sheet._onModesEdit("w1", { op: "addMode" });
    expect(taser.system.profiles.map(p => p.name)).toHaveLength(3);
  });

  it("player: the edit is a working copy; sent, the GM approves it onto the item in THEIR inventory", async () => {
    await sheet._onModesEdit("w1", { op: "toggleFeature", featureId: "sight", value: true });
    expect(taser.update).not.toHaveBeenCalled();
    expect(sheet._modesDrafts.w1.system.features.map(f => f.id)).toEqual(["flatDamage", "sight"]);

    await sheet._onModesEdit("w1", { op: "sendProposal" });
    const [p] = pending(actor);
    expect(p).toMatchObject({ kind: "change", itemId: "w1" });
    expect(p.base.features).toEqual([{ id: "flatDamage", params: {} }]);

    asGM();
    expect(await EquipmentProposals.approve("a1", p.id)).toEqual({ ok: true });
    expect(taser.system.features.map(f => f.id)).toEqual(["flatDamage", "sight"]);
    expect(game.packs.get()).toBeNull(); // nothing written to the library
  });

  it("approval applies only what the player changed: the GM's later edits and shots fired stay", async () => {
    await sheet._onModesEdit("w1", { op: "modeField", modeId: "p1", field: "damage", value: "2/L" });
    await sheet._onModesEdit("w1", { op: "sendProposal" });
    // meanwhile: the GM adds a mode and turns flat damage off; the bayonet's clip changes
    asGM();
    await sheet._onModesEdit("w1", { op: "addMode" });
    await sheet._onModesEdit("w1", { op: "toggleFeature", featureId: "flatDamage", value: false });
    taser.system.profiles[0].ammo = 3;
    const [p] = pending(actor);
    expect(describeChange(p.data.system, p.base)).toEqual(['Mode "Bayonet" changed']);
    await EquipmentProposals.approve("a1", p.id);
    expect(taser.system.profiles).toHaveLength(2);
    expect(taser.system.profiles[0]).toMatchObject({ id: "p1", damage: "2/L", ammo: 3 });
    expect(taser.system.features).toEqual([]);
  });

  it("a second edit while a change waits adds to it (the first isn't lost)", async () => {
    await sheet._onModesEdit("w1", { op: "toggleFeature", featureId: "sight", value: true });
    await sheet._onModesEdit("w1", { op: "sendProposal" });
    // the editor shows the waiting change
    sheet._modesOpen = new Set(["w1"]);
    const ctx = sheet._modesEditorContext(taser);
    expect(ctx.modesEditor.proposal).toEqual({ dirty: false, waiting: true });
    expect(ctx.modesEditor.itemFeatures.find(r => r.id === "sight").on).toBe(true);

    await sheet._onModesEdit("w1", { op: "addMode" });
    await sheet._onModesEdit("w1", { op: "sendProposal" });
    const list = pending(actor);
    expect(list).toHaveLength(1);
    asGM();
    await EquipmentProposals.approve("a1", list[0].id);
    expect(taser.system.features.map(f => f.id)).toContain("sight");
    expect(taser.system.profiles).toHaveLength(2);
  });

  it("player: the mode row is the GM's (stats), but AMMO / SPARE stay the player's", async () => {
    const ev = (field, value) => ({ preventDefault() {}, currentTarget: { type: "text", value, dataset: { itemId: "w1", profileId: "p1", profileField: field } } });
    await sheet._onWeaponProfileFieldChange(ev("damage", "9/L"));
    await sheet._onAddWeaponProfile({ preventDefault() {}, currentTarget: { dataset: { itemId: "w1" } } });
    await sheet._onDeleteWeaponProfile({ preventDefault() {}, currentTarget: { dataset: { itemId: "w1", profileId: "p1" } } });
    expect(taser.update).not.toHaveBeenCalled();
    await sheet._onWeaponProfileFieldChange(ev("ammo", "2"));
    expect(taser.system.profiles[0]).toMatchObject({ damage: "1/L", ammo: 2 });
  });

  it("player: an armor / gear mode's own clip is theirs to set (no proposal)", async () => {
    const rig = makeItem("g1", "gear", { subtype: "gear", modes: [{ id: "m1", name: "Dart", weapon_category: "ranged-gun", clip: "4", ammo: 4 }] });
    actor.items.set("g1", rig);
    await sheet._onModesEdit("g1", { op: "modeField", modeId: "m1", field: "ammo", value: "1" });
    expect(rig.system.modes[0].ammo).toBe(1);
    expect(pending(actor)).toHaveLength(0);
  });

  it("sending with no proposals service tells the player", async () => {
    await sheet._onModesEdit("w1", { op: "addMode" });
    game.wod = {};
    await sheet._onModesEdit("w1", { op: "sendProposal" });
    expect(ui.notifications.warn).toHaveBeenCalledWith("WODSYSTEM.ModesEditor.NoProposals");
  });

  it("modes stored as an object (older data) don't break the sheet", () => {
    taser.system.profiles = { 0: { id: "p1", name: "Bayonet" }, 1: { id: "p2", name: "Butt" } };
    sheet._modesOpen = new Set(["w1"]);
    const ctx = sheet._modesEditorContext(taser);
    expect(ctx.modesCount).toBe(2);
    expect(ctx.modesEditor.modes).toHaveLength(2);
  });
});

describe("Editor rules — review fixes", () => {
  it("decision 1: custom ammunition's own fields; the round then does what they say", () => {
    let sys = { subtype: "ammo", usable_in: [], quantity: 10 };
    const edit = (e) => { sys = { ...sys, ...applyEdit(sys, e, { itemType: "gear" }) }; };
    for (let i = 0; i < 6; i++) edit({ op: "roundStep", key: "damageRating", step: 1 });
    edit({ op: "roundField", key: "damageType", value: "B" });
    edit({ op: "roundStep", key: "armorReduction", step: 1 });
    edit({ op: "roundStep", key: "afterHitDice", step: 1 });
    edit({ op: "roundField", key: "afterHitType", value: "B" });
    edit({ op: "roundStep", key: "afterHitTurns", step: 1 });
    edit({ op: "toggleTag", list: "usable_in", tag: "shotgun", value: true });
    edit({ op: "toggleFeature", featureId: "causesStatus", value: true });
    edit({ op: "param", featureId: "causesStatus", index: 0, key: "status", value: "stunned" });
    expect(sys).toMatchObject({ damage_override: { rating: 6, type: "B" }, armor_reduction: 1,
      after_hit: { dice: 1, type: "B", turns: 2 }, usable_in: ["shotgun"] });

    const shotgun = { weapon_category: "ranged-gun", ammo_tags: ["shotgun"], loaded_ammo: "r1" };
    expect(ammoFits(sys, ammoTags(shotgun))).toBe(true);
    expect(ammoFits(sys, ammoTags({ weapon_category: "ranged-gun" }))).toBe(false);
    const round = roundEffects([{ id: "r1", type: "gear", name: "Rubber", system: sys }], shotgun);
    expect(round).toMatchObject({ damageRating: 6, damageType: "B", armorReduction: 1, effects: { afterHit: { dice: 1 } } });
    expect(round.causes[0].status).toBe("stunned");
  });

  it("a round's old area (Tear Gas Rounds' 2 m cloud) shows in the editor and stays an area when edited", () => {
    const tg = { subtype: "ammo", area: { size: 2, sizeUnit: "m", power: 0, falloff: 0 } };
    const row = editorView(tg, { itemType: "gear" }).itemFeatures.find(r => r.id === "area");
    expect(row.on).toBe(true);
    expect(row.entries[0].params.find(p => p.key === "size").label).toBe("Blast area (m)");
    const next = { ...tg, ...applyEdit(tg, { op: "step", featureId: "area", index: 0, key: "size", step: 1 }, { itemType: "gear" }) };
    expect(next.area).toBeNull();
    expect(roundEffects([{ id: "r", type: "gear", system: next }], { weapon_category: "ranged-gun", loaded_ammo: "r" }).area)
      .toMatchObject({ size: 3, sizeUnit: "m" });
  });

  it("a weapon mode can turn off a feature it gets from the weapon (the bayonet isn't 'flat damage')", () => {
    const sys = taser.system;
    const view = editorView(sys).modes[0].features.find(r => r.id === "flatDamage");
    expect(view).toMatchObject({ on: true, inherited: true });
    const next = { ...sys, ...applyEdit(sys, { op: "toggleFeature", modeId: "p1", featureId: "flatDamage", value: false }) };
    expect(effectiveSystem(next, "p1").features.map(f => f.id)).not.toContain("flatDamage");
    expect(editorView(next).modes[0].features.find(r => r.id === "flatDamage")).toMatchObject({ on: false, turnedOff: true });
    const back = { ...next, ...applyEdit(next, { op: "toggleFeature", modeId: "p1", featureId: "flatDamage", value: true }) };
    expect(effectiveSystem(back, "p1").features.map(f => f.id)).toContain("flatDamage");
  });

  it("a mode's old blast stats show as its area; turning it off really turns it off", () => {
    const sys = { weapon_category: "ranged-military", profiles: [{ id: "g", name: "Grenade", blast_area: 3, blast_power: 12 }] };
    expect(editorView(sys).modes[0].features.find(r => r.id === "area").on).toBe(true);
    const next = { ...sys, ...applyEdit(sys, { op: "toggleFeature", modeId: "g", featureId: "area", value: false }) };
    expect(next.profiles[0]).toMatchObject({ blast_area: 0, blast_power: 0 });
  });

  it("an armor / gear mode is an attack from the start, and may get full auto and a reload kind", () => {
    let sys = { subtype: "gear" };
    sys = { ...sys, ...applyEdit(sys, { op: "addMode" }, { itemType: "gear", newId: () => "m1" }) };
    sys.modes[0].damage = "2/L";
    expect(weaponOptions([{ id: "g", type: "gear", name: "Rig", system: { ...sys, equipped: true } }])).toHaveLength(1);
    const ids = editorView(sys, { itemType: "gear" }).modes[0].features.map(r => r.id);
    expect(ids).toEqual(expect.arrayContaining(["auto", "burst", "reload"]));
    expect(editorView(sys, { itemType: "gear" }).modes[0].stats.map(s => s.key)).toEqual(expect.arrayContaining(["ammo", "spare_clips"]));
  });

  it("difficulty: the first click starts from the weapon's, and it can go back to the weapon's", () => {
    const sys = { difficulty: 8, profiles: [{ id: "p", name: "A" }] };
    const a = { ...sys, ...applyEdit(sys, { op: "modeStep", modeId: "p", field: "difficulty", step: 1 }) };
    expect(a.profiles[0].difficulty).toBe(9);
    const b = { ...a, ...applyEdit(a, { op: "modeField", modeId: "p", field: "difficulty", value: "" }) };
    expect(b.profiles[0].difficulty).toBe("");
  });

  it("new modes get a free name; modes without an id are kept", () => {
    const sys = { profiles: [{ name: "Mode 1" }, { id: "x", name: "Mode 3" }] };
    const next = applyEdit(sys, { op: "addMode" }, { newId: () => "n" });
    expect(next.profiles.map(m => m.name)).toEqual(["Mode 1", "Mode 3", "Mode 4"]);
    expect(next.profiles[0].id).toBeTruthy();
  });

  it("'Causes a status' can't be ticked when no statuses are installed", () => {
    const row = editorView({}, { statuses: [] }).itemFeatures.find(r => r.id === "causesStatus");
    expect(row.unavailable).toBe(true);
  });

  it("labels come from the translation file when it has them", () => {
    game.i18n = { localize: (k) => (k === "WODSYSTEM.ModesEditor.Feature.sight.Label" ? "Visor" : k), format: (k) => k };
    expect(editorView({}).itemFeatures.find(r => r.id === "sight").label).toBe("Visor");
  });

  it("an older proposal with no base still replaces modes / features whole", () => {
    expect(changeProposalPatch({ features: [{ id: "a" }] }, { features: [] })).toEqual({ features: [] });
    expect(describeChange({ features: [] }, null)).toEqual(["Replaces the item's modes and features"]);
  });
});
