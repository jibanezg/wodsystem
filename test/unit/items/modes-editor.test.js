import { describe, it, expect } from "vitest";
import {
  editorView, applyEdit, toItemUpdate, editorPart, changeProposalPatch, EDITOR_FEATURES, itemLevelFeatures,
} from "../../../module/items/modes-editor.js";
import { featuresOf, featureEntries, areaOf } from "../../../module/items/feature-registry.js";
import { effectiveSystem } from "../../../module/combat/domain/weapon-profiles.js";

const STATUSES = [{ id: "immobilized", name: "Immobilized" }, { id: "gassed", name: "Gassed" }];
let n = 0;
const newId = () => `m${++n}`;

/** Apply a list of edits the way a host does (patch laid over the system). */
const run = (system, edits, itemType = "weapon") => edits.reduce(
  (sys, e) => ({ ...sys, ...applyEdit(sys, e, { itemType, newId }) }), structuredClone(system));

const row = (rows, id) => rows.find(r => r.id === id);
const param = (r, key, i = 0) => r.entries[i].params.find(p => p.key === key);

describe("STORY-13.10 modes & features editor — view-model", () => {
  it("offers item features only on weapons, and only those without their own box", () => {
    expect(itemLevelFeatures("weapon")).toEqual(EDITOR_FEATURES);
    expect(itemLevelFeatures("armor")).toEqual([]);
    expect(editorView({}, { itemType: "gear" }).itemFeatures).toBeNull();
    const ids = editorView({}, { itemType: "weapon" }).itemFeatures.map(r => r.id);
    expect(ids).not.toContain("auto");
    expect(ids).not.toContain("grips");
    expect(ids).toContain("area");
  });

  it("shows a feature read from an old field (strength_minimum) as ticked with its value", () => {
    const view = editorView({ strength_minimum: 3 }, { itemType: "weapon" });
    const r = row(view.itemFeatures, "strengthMinimum");
    expect(r.on).toBe(true);
    expect(param(r, "value").value).toBe(3);
  });

  it("lists statuses in the status select, keeping an unknown current one", () => {
    const sys = { features: [{ id: "causesStatus", params: { status: "dazed" } }] };
    const r = row(editorView(sys, { statuses: STATUSES }).itemFeatures, "causesStatus");
    const opts = param(r, "status").options.map(o => o.value);
    expect(opts).toEqual(["", "immobilized", "gassed", "dazed"]);
    expect(param(r, "status").options.find(o => o.selected).value).toBe("dazed");
  });

  it("hides params that don't apply (min successes unless 'with enough successes'; duration when per success)", () => {
    const sys = { features: [{ id: "causesStatus", params: { status: "gassed", perSuccess: true } }] };
    const keys = row(editorView(sys).itemFeatures, "causesStatus").entries[0].params.map(p => p.key);
    expect(keys).not.toContain("minSuccesses");
    expect(keys).not.toContain("duration");
    expect(keys).not.toContain("resistDifficulty");
  });

  it("shows mode stats for armor/gear modes and new weapon modes on the sheet, all modes in the library", () => {
    const sys = { profiles: [{ id: "p1", name: "Shotgun" }, { id: "p2", name: "New" }], modes: [{ id: "x", name: "Spikes" }] };
    const sheet = editorView(sys, { showModeStats: "modes", knownProfileIds: ["p1"] }).modes;
    expect(sheet.map(m => !!m.stats)).toEqual([false, true, true]);
    const lib = editorView(sys, { showModeStats: "all" }).modes;
    expect(lib.every(m => m.stats)).toBe(true);
  });
});

describe("STORY-13.10 modes & features editor — edits round-trip", () => {
  it("adds a weapon mode as a profile, an armor / gear mode under modes", () => {
    const w = run({}, [{ op: "addMode" }], "weapon");
    expect(w.profiles).toHaveLength(1);
    expect(w.profiles[0]).toMatchObject({ name: "Mode 1", features: [], ammo: null });
    const g = run({}, [{ op: "addMode" }], "gear");
    expect(g.modes).toHaveLength(1);
    expect(g.profiles).toBeUndefined();
  });

  it("Area attack: one tick reveals its settings; steppers change them; the engine reads it", () => {
    let sys = run({ weapon_category: "ranged-thrown", damage: "L" }, [{ op: "addMode" }], "gear");
    const modeId = sys.modes[0].id;
    sys = run(sys, [
      { op: "modeField", modeId, field: "weapon_category", value: "ranged-thrown" },
      { op: "toggleFeature", modeId, featureId: "area", value: true },
      { op: "step", modeId, featureId: "area", index: 0, key: "size", step: 1 },
      { op: "step", modeId, featureId: "area", index: 0, key: "power", step: -2 },
      { op: "param", modeId, featureId: "area", index: 0, key: "fire", value: true },
      { op: "toggleFeature", modeId, featureId: "expends", value: true },
    ], "gear");
    const view = editorView(sys, { itemType: "gear" }).modes[0];
    const area = row(view.features, "area");
    expect(area.on).toBe(true);
    expect(param(area, "size").value).toBe(2);
    expect(param(area, "power").value).toBe(4);
    expect(row(view.features, "expends").on).toBe(true);
    // what combat sees
    const eff = effectiveSystem(sys, modeId, { isWeapon: false });
    expect(areaOf(eff)).toMatchObject({ size: 2, power: 4, fire: true });
  });

  it("steppers stop at their limits", () => {
    let sys = run({}, [{ op: "toggleFeature", featureId: "sight", value: true }]);
    for (let i = 0; i < 6; i++) sys = run(sys, [{ op: "step", featureId: "sight", index: 0, key: "difficulty", step: -1 }]);
    expect(featuresOf(sys).find(f => f.id === "sight").params.difficulty).toBe(-3);
  });

  it("causes status: several entries, each with its own status / when / duration / resist", () => {
    const sys = run({}, [
      { op: "toggleFeature", featureId: "causesStatus", value: true },
      { op: "param", featureId: "causesStatus", index: 0, key: "status", value: "immobilized" },
      { op: "addEntry", featureId: "causesStatus" },
      { op: "param", featureId: "causesStatus", index: 1, key: "status", value: "gassed" },
      { op: "param", featureId: "causesStatus", index: 1, key: "perSuccess", value: true },
      { op: "param", featureId: "causesStatus", index: 1, key: "resistAttribute", value: "stamina" },
      { op: "step", featureId: "causesStatus", index: 1, key: "resistDifficulty", step: 2 },
    ]);
    const entries = featureEntries(sys, "causesStatus");
    expect(entries.map(e => e.status)).toEqual(["immobilized", "gassed"]);
    expect(entries[1]).toMatchObject({ perSuccess: true, resistAttribute: "stamina", resistDifficulty: 8 });
    // the view reads back the same thing
    const r = row(editorView(sys, { statuses: STATUSES }).itemFeatures, "causesStatus");
    expect(r.entries).toHaveLength(2);
    expect(r.canAdd).toBe(true);
    // removing the first keeps the second
    const after = run(sys, [{ op: "removeEntry", featureId: "causesStatus", index: 0 }]);
    expect(featureEntries(after, "causesStatus").map(e => e.status)).toEqual(["gassed"]);
  });

  it("editing a feature read from an old field writes it as a feature and clears the old field", () => {
    const sys = run({ strength_minimum: 3 }, [{ op: "step", featureId: "strengthMinimum", index: 0, key: "value", step: 1 }]);
    expect(sys.strength_minimum).toBe(0);
    expect(featuresOf(sys).filter(f => f.id === "strengthMinimum")).toEqual([{ id: "strengthMinimum", params: { value: 4, perDot: 1 } }]);
    const off = run({ strength_minimum: 3 }, [{ op: "toggleFeature", featureId: "strengthMinimum", value: false }]);
    expect(featuresOf(off).some(f => f.id === "strengthMinimum")).toBe(false);
  });

  it("unticking removes only that feature; other features and modes stay", () => {
    let sys = run({}, [
      { op: "toggleFeature", featureId: "flatDamage", value: true },
      { op: "toggleFeature", featureId: "sight", value: true },
      { op: "addMode" },
    ]);
    sys = run(sys, [{ op: "toggleFeature", featureId: "flatDamage", value: false }]);
    expect(sys.features.map(f => f.id)).toEqual(["sight"]);
    expect(sys.profiles).toHaveLength(1);
  });

  it("mode name, stats and difficulty stepper; removing a mode", () => {
    let sys = run({}, [{ op: "addMode" }, { op: "addMode" }], "armor");
    const [a, b] = sys.modes.map(m => m.id);
    sys = run(sys, [
      { op: "modeField", modeId: a, field: "name", value: "Spikes" },
      { op: "modeField", modeId: a, field: "damage", value: " Str+1/L " },
      { op: "modeStep", modeId: a, field: "difficulty", step: 1 },
      { op: "modeField", modeId: a, field: "equipped", value: true }, // not a mode stat: ignored
      { op: "removeMode", modeId: b },
    ], "armor");
    expect(sys.modes).toHaveLength(1);
    expect(sys.modes[0]).toMatchObject({ name: "Spikes", damage: "Str+1/L", difficulty: 7 });
    expect(sys.modes[0].equipped).toBeUndefined();
  });

  it("ignores item-level features on armor / gear and unknown modes", () => {
    expect(applyEdit({}, { op: "toggleFeature", featureId: "sight", value: true }, { itemType: "armor" })).toEqual({});
    expect(applyEdit({}, { op: "removeMode", modeId: "nope" })).toEqual({});
  });

  it("turns a patch into an item update", () => {
    expect(toItemUpdate({ features: [], strength_minimum: 0 })).toEqual({ "system.features": [], "system.strength_minimum": 0 });
  });
});

describe("STORY-13.10 player change proposals", () => {
  it("a player's working copy holds only the editor's fields", () => {
    const part = editorPart({ damage: "5/L", ammo: 3, features: [{ id: "flatDamage" }], profiles: [], strength_minimum: 3 });
    expect(Object.keys(part).sort()).toEqual(["features", "profiles", "strength_minimum"]);
  });

  it("approving keeps each mode's clip as it is now on the sheet", () => {
    const now = { ammo: 2, profiles: [{ id: "p1", name: "Shotgun", ammo: 1, spare_clips: 0, loaded_ammo: "slug" }] };
    const proposed = { profiles: [{ id: "p1", name: "Shotgun", ammo: 8, spare_clips: 3, features: [{ id: "flatDamage", params: {} }] }, { id: "p2", name: "Net" }] };
    const patch = changeProposalPatch(now, proposed);
    expect(patch.profiles[0]).toMatchObject({ ammo: 1, spare_clips: 0, loaded_ammo: "slug", features: [{ id: "flatDamage", params: {} }] });
    expect(patch.profiles[1]).toEqual({ id: "p2", name: "Net" });
    expect("ammo" in patch).toBe(false);
  });
});
