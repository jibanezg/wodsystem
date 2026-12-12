/**
 * Item modes and features — pure rules (STORY-13.6 / 13.7), plus the code review of 2026-12-12.
 * Moved here from test/integration/item-modes.test.js: they call domain helpers directly.
 */
import { weaponOptions, effectiveSystem, clipUpdate, selectWeapon } from '../../../module/combat/domain/weapon-profiles.js';
import { capacityOf, reload, roundsForShot } from '../../../module/combat/domain/ranged-weapon.js';
import { ActionValidator } from '../../../module/combat/domain/action-validator.js';
import { reloadKind, featureParams, areaOf, withDefaults, FEATURES, hasFeature } from '../../../module/items/feature-registry.js';
import { isTwoHanded, gripModifiers, equippedShield } from '../../../module/items/shield.js';
import { blastSuccessesAt } from '../../../module/combat/domain/area-attack.js';
import { editorView } from '../../../module/items/modes-editor.js';

const spikedArmor = { id: "spiked", name: "Spiked Armor", type: "armor",
  system: { equipped: true, rating: 2, penalty: -1, armor_type: "armor",
    modes: [{ id: "spikes", name: "Spikes", weapon_category: "melee-blade", damage: "Str+1/L", difficulty: 7 }] } };
const tank = { id: "tank", name: "Light Tank", type: "gear",
  system: { equipped: true, subtype: "vehicle", durability: 18, structure: 18,
    modes: [
      { id: "cannon105", name: "105 mm cannon", weapon_category: "ranged-military", damage: "20/L", difficulty: 7, range: "1200", rate: 1, clip: "1", ammo: null, spare_clips: "" },
      { id: "mg50", name: ".50 cal machine gun ×2", weapon_category: "ranged-military", damage: "12/L", difficulty: 7, range: "1000", rate: 5, clip: "200", ammo: null, spare_clips: "" },
    ] } };

describe("Item modes — rules (STORY-13.6)", () => {
  it("only modes of armor / gear are attacks; they don't inherit the item's own fields", () => {
    const opts = weaponOptions([spikedArmor, tank, { id: "vest", name: "Vest", type: "armor", system: { equipped: true, rating: 3 } }]);
    expect(opts.map(o => o.label)).toEqual(["Spiked Armor — Spikes", "Light Tank — 105 mm cannon", "Light Tank — .50 cal machine gun ×2"]);
    const spikes = effectiveSystem(spikedArmor.system, "spikes", { isWeapon: false });
    expect(spikes).toMatchObject({ weapon_category: "melee-blade", damage: "Str+1/L", difficulty: 7 });
    expect(spikes.rating).toBeUndefined();
    expect(spikes.penalty).toBeUndefined();
  });

  it("an unequipped vehicle has no attacks", () => {
    expect(weaponOptions([{ ...tank, system: { ...tank.system, equipped: false } }])).toEqual([]);
  });

  it("a mode's clip is written back into system.modes; profiles stay in system.profiles", () => {
    expect(Object.keys(clipUpdate(tank.system, "mg50", { ammo: 150 }))).toEqual(["system.modes"]);
    expect(clipUpdate(tank.system, "mg50", { ammo: 150 })["system.modes"][1].ammo).toBe(150);
    expect(Object.keys(clipUpdate({ profiles: [{ id: "gl" }] }, "gl", { ammo: 1 }))).toEqual(["system.profiles"]);
  });

  it("the ranged attack is valid when the only gun is a vehicle mode", () => {
    const registry = { getAll: () => [{ id: "attack-ranged" }] };
    expect(ActionValidator.getValidActions({ items: [tank], effects: [], system: {} }, registry)).toContain("attack-ranged");
  });
});

describe("Review fixes 2026-12-12 — rules", () => {
  it("writing a mode's clip keeps half-filled modes without an id", () => {
    const sys = { modes: [{ id: "a", ammo: 1 }, { name: "half-filled" }] };
    expect(clipUpdate(sys, "a", { ammo: 0 })["system.modes"]).toEqual([{ id: "a", ammo: 0 }, { name: "half-filled" }]);
  });

  it("a chosen key that's gone isn't silently another weapon (resolution checks it)", () => {
    const items = [{ id: "p", name: "P", type: "weapon", system: { equipped: true, weapon_category: "ranged-gun" } }];
    // the palette still defaults to the first weapon when nothing valid is chosen…
    expect(selectWeapon(items, "ranged", "gone")?.key).toBe("p");
  });

  it("full auto and the blast stay with their own mode; other features pass to every mode", () => {
    const sys = { weapon_category: "ranged-gun", clip: "30", blast_area: 2, blast_power: 6,
      features: [{ id: "auto", params: {} }, { id: "strengthMinimum", params: { value: 3 } }],
      profiles: [{ id: "m", name: "Mode" }] };
    const mode = effectiveSystem(sys, "m");
    expect(hasFeature(mode, "auto")).toBe(false);
    expect(areaOf(mode)).toBeNull();
    expect(hasFeature(mode, "strengthMinimum")).toBe(true);
    expect(hasFeature(sys, "auto")).toBe(true);
  });

  it("reload spellings from PROP-010 work: speed-loader → revolver, bullet by bullet", () => {
    expect(reloadKind({ features: [{ id: "reload", params: { kind: "speedLoader" } }] })).toBe("revolver");
    expect(reloadKind({ features: [{ id: "reload", params: { kind: "speed-loader" } }] })).toBe("revolver");
    expect(reloadKind({ features: [{ id: "reload", params: { kind: "bullet-by-bullet" } }] })).toBe("bulletByBullet");
  });

  it("a blank feature param takes its default (a blank blast size doesn't turn the blast off)", () => {
    expect(withDefaults("area", { size: null, power: "" })).toMatchObject({ size: 1, power: 6 });
    expect(areaOf({ features: [{ id: "area", params: { size: "", power: 8 } }] })).toMatchObject({ size: 1, power: 8 });
  });

  it("decision 1a: an area has no shape / 'keeps burning' settings", () => {
    expect(Object.keys(FEATURES.area.params).sort()).toEqual(["falloff", "fire", "power", "size"]);
    expect(featureParams({ blast_area: 3, blast_power: 12 }, "area")).not.toHaveProperty("shape");
  });

  it("the editor labels the blast size in 10-foot steps, as the engine counts it", () => {
    const view = editorView({ modes: [{ id: "m", name: "M", features: [{ id: "area", params: { size: 3 } }] }] });
    const area = view.modes[0].features.find(f => f.id === "area");
    const labels = area.entries[0].params.map(p => p.label);
    expect(labels).toContain("Blast area (10-ft steps)");
    expect(labels).not.toContain("Shape");
  });

  it("falloff 0 stops the blast at the edge of its area", () => {
    expect(blastSuccessesAt(5, 10, { size: 3, falloff: 0 })).toBe(5);
    expect(blastSuccessesAt(5, 11, { size: 3, falloff: 0 })).toBe(0);
  });

  it("a bow / crossbow at CLP '-' holds one; thrown weapons stay untracked", () => {
    expect(capacityOf({ weapon_category: "ranged-bow", clip: "-" })).toBe(1);
    expect(capacityOf({ weapon_category: "ranged-thrown", clip: "-" })).toBeNull();
    expect(roundsForShot({ weapon_category: "ranged-bow", clip: "-", ammo: 0 })).toEqual({ error: "empty" });
    expect(reload({ weapon_category: "ranged-bow", clip: "-", ammo: 0, crossbow: true, spare_clips: "2" }))
      .toMatchObject({ ammo: 1, spare_clips: 1, fullTurn: true, crossbow: true });
  });

  it("'grips' and 'shield' features count like the sheet's boxes (the feature wins)", () => {
    expect(isTwoHanded({ features: [{ id: "grips", params: { twoHanded: true } }] })).toBe(true);
    expect(isTwoHanded({ two_handed: true, features: [{ id: "grips", params: { twoHanded: false } }] })).toBe(false);
    expect(gripModifiers({ features: [{ id: "grips", params: { oneHandDifficulty: 2 } }] }, { occupiesHand: true }).difficulty).toBe(2);
    const gear = { type: "gear", name: "Buckler", system: { equipped: true, features: [{ id: "shield", params: { rating: 2, difficulty: 1 } }] } };
    expect(equippedShield([gear])).toMatchObject({ name: "Buckler", rating: 2, difficulty: 1 });
    expect(equippedShield([{ type: "gear", name: "Rope", system: { equipped: true } }])).toBeNull();
  });

  it("the ammo picker escapes item names in its buttons", async () => {
    foundry.applications.api.HandlebarsApplicationMixin ??= (c) => c; // the palette window, outside Foundry
    const { WodActionPalettePanel } = await import('../../../module/combat/ui/wod-action-palette-panel.js');
    let cfg = null;
    foundry.applications.api.DialogV2 = { wait: async (c) => { cfg = c; return null; } };
    foundry.utils.escapeHTML = (v) => String(v).replace(/</g, "&lt;").replace(/>/g, "&gt;");
    try {
      await WodActionPalettePanel.pickAmmo("Gun", [{ id: "x", name: "<img src=x onerror=alert(1)>" }]);
      expect(cfg.buttons[1].label).not.toContain("<img");
      expect(cfg.buttons[1].label).toContain("&lt;img");
    } finally {
      delete foundry.applications.api.DialogV2;
      delete foundry.utils.escapeHTML;
    }
  });
});
