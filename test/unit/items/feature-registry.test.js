import { describe, it, expect } from 'vitest';
import { featuresOf, featureParams, hasFeature, reloadKind, areaOf, mergeFeatures, FEATURES } from '../../../module/items/feature-registry.js';
import { effectiveSystem } from '../../../module/combat/domain/weapon-profiles.js';
import { reload, quickShot } from '../../../module/combat/domain/ranged-weapon.js';
import { computeFireModes } from '../../../module/combat/ui/fire-mode-gate.js';
import { isTwoHanded, gripModifiers, shieldStats, isShield } from '../../../module/items/shield.js';
import fs from 'fs';
import path from 'path';

describe("Feature registry + adapter (STORY-13.7)", () => {
  it("today's fields are read as features", () => {
    const ids = (sys) => featuresOf(sys).map(f => f.id);
    expect(ids({ auto_capable: true, rate: 3 })).toEqual(["auto", "burst"]);
    expect(ids({ rate: 2 })).toEqual([]);
    expect(featureParams({ weapon_category: "ranged-bow" }, "reload")).toEqual({ kind: "nock" });
    expect(featureParams({ weapon_category: "ranged-bow", crossbow: true }, "reload")).toEqual({ kind: "crossbow" });
    expect(featureParams({ revolver: true }, "reload")).toEqual({ kind: "revolver" });
    expect(featureParams({ two_handed: true, two_hand_damage: 1 }, "grips")).toMatchObject({ twoHanded: true, twoHandDamage: 1 });
    expect(featureParams({ armor_type: "shield", shield_rating: 2, shield_difficulty: 2 }, "shield")).toEqual({ rating: 2, difficulty: 2 });
    expect(areaOf({ blast_area: 3, blast_power: 12 })).toMatchObject({ size: 3, power: 12, fire: false });
    expect(hasFeature({ grantsEffects: [{ id: "x" }] }, "grantsEffects")).toBe(true);
  });

  it("explicit features win, and get the registry defaults", () => {
    const sys = { rate: 3, revolver: true, features: [{ id: "reload", params: { kind: "bulletByBullet" } }, { id: "area", params: { size: 2 } }] };
    expect(reloadKind(sys)).toBe("bulletByBullet");
    expect(areaOf(sys)).toMatchObject({ size: 2, power: 6, falloff: 1 });
    expect(hasFeature(sys, "burst")).toBe(true);
    expect(reloadKind({ clip: "17" })).toBe("clip");
    expect(Object.keys(FEATURES)).toEqual(["auto", "burst", "reload", "grips", "area", "shield", "launcher", "expends", "causesStatus", "strengthMinimum", "sight", "flatDamage", "grantsEffects"]);
  });

  it("item features apply to every mode unless the mode has its own", () => {
    expect(mergeFeatures([{ id: "a", params: { x: 1 } }, { id: "b" }], [{ id: "a", params: { x: 2 } }]))
      .toEqual([{ id: "b" }, { id: "a", params: { x: 2 } }]);
    const weapon = { weapon_category: "ranged-military", clip: "50", features: [{ id: "grips", params: { twoHanded: true } }],
      profiles: [{ id: "gl", name: "Launcher", clip: "1", features: [{ id: "reload", params: { kind: "bulletByBullet" } }, { id: "area", params: { size: 3, power: 12 } }] }] };
    const gl = effectiveSystem(weapon, "gl");
    expect(reloadKind(gl)).toBe("bulletByBullet");
    expect(areaOf(gl)).toMatchObject({ size: 3, power: 12 });
    expect(hasFeature(gl, "grips")).toBe(true);
    expect(areaOf(effectiveSystem(weapon, null))).toBeNull();
    // armor / gear item features never become a mode's
    const shieldMode = effectiveSystem({ armor_type: "shield", shield_rating: 2, features: [{ id: "grantsEffects" }],
      modes: [{ id: "bash", weapon_category: "melee-club", damage: "Str/B" }] }, "bash", { isWeapon: false });
    expect(hasFeature(shieldMode, "shield")).toBe(false);
    expect(hasFeature(shieldMode, "grantsEffects")).toBe(false);
  });
});

describe("Reload per weapon / mode (STORY-13.7)", () => {
  it("the reload feature decides, same results as today for the old fields", () => {
    expect(reload({ clip: "6", ammo: 0, revolver: true, spare_clips: "" })).toEqual({ ammo: 6, fullTurn: true });
    expect(reload({ clip: "6", ammo: 0, revolver: true, spare_clips: "1" })).toMatchObject({ speedLoader: true });
    expect(reload({ weapon_category: "ranged-bow", clip: "1", ammo: 0, spare_clips: "" })).toEqual({ ammo: 1, nock: true });
    expect(reload({ weapon_category: "ranged-bow", crossbow: true, clip: "1", ammo: 0, spare_clips: "" })).toMatchObject({ fullTurn: true, crossbow: true });
    expect(reload({ clip: "17", ammo: 0, spare_clips: "" })).toEqual({ ammo: 17 });
  });
  it("bullet by bullet takes the whole turn; a crossbow-reload mode on any weapon too", () => {
    expect(reload({ clip: "4", ammo: 0, features: [{ id: "reload", params: { kind: "bulletByBullet" } }] })).toEqual({ ammo: 4, fullTurn: true, byHand: true });
    expect(reload({ weapon_category: "ranged-bow", clip: "1", ammo: 0, features: [{ id: "reload", params: { kind: "crossbow" } }] }).crossbow).toBe(true);
    expect(quickShot({ weapon_category: "ranged-bow", clip: "1", ammo: 0, features: [{ id: "reload", params: { kind: "crossbow" } }] }, 4)).toBeNull();
  });
  it("fire modes read the auto / burst features", () => {
    const gun = { id: "g", type: "weapon", name: "G", system: { equipped: true, weapon_category: "ranged-gun", clip: "30", ammo: 30, rate: 1,
      features: [{ id: "auto" }, { id: "burst" }] } };
    expect(computeFireModes({ items: [gun] }).fireModes).toEqual(["single", "burst", "autofire", "strafe"]);
  });
});

// The M20 lists through the adapter: nothing changes for the existing data (ADR-018: local only)
const weaponsFile = path.resolve(__dirname, '../../../datasource/M20/weapons.json');
describe.skipIf(!fs.existsSync(weaponsFile))("Adapter over the M20 weapon list", () => {
  it("every weapon's reload / fire modes match its old fields", () => {
    const weapons = JSON.parse(fs.readFileSync(weaponsFile, 'utf8')).weapons;
    for (const w of weapons) {
      const s = w.system;
      expect(hasFeature(s, "auto")).toBe(s.auto_capable === true);
      expect(hasFeature(s, "burst")).toBe((Number(s.rate) || 0) >= 3);
      const expected = s.weapon_category === "ranged-bow" ? (s.crossbow ? "crossbow" : "nock") : s.revolver ? "revolver" : "clip";
      expect(reloadKind(s)).toBe(expected);
      // grips / area read the same numbers as the old fields (review 2026-12-12)
      expect(isTwoHanded(s)).toBe(s.two_handed === true);
      expect(gripModifiers(s, null).damage).toBe(Math.max(0, Number(s.two_hand_damage) || 0));
      expect(gripModifiers(s, { occupiesHand: true }).difficulty).toBe(Math.max(0, Number(s.one_hand_difficulty) || 0));
      const area = areaOf(s);
      if ((Number(s.blast_area) || 0) > 0) expect(area).toMatchObject({ size: Number(s.blast_area), power: Number(s.blast_power) || 0 });
      else expect(hasFeature(s, "area")).toBe(false);
    }
  });
});

// Same check on a representative set of old-style items — runs on every install (no M20 data)
describe("Adapter over old-style fields (every install)", () => {
  const items = [
    { weapon_category: "ranged-gun", clip: "17+1", rate: 3, auto_capable: true },
    { weapon_category: "ranged-gun", clip: "6", revolver: true },
    { weapon_category: "ranged-bow", clip: "1", crossbow: true },
    { weapon_category: "melee-blade", two_handed: true, two_hand_damage: 1 },
    { weapon_category: "melee-club", one_hand_difficulty: 2 },
    { weapon_category: "ranged-thrown", blast_area: 3, blast_power: 12, burn: true, damage_type: "A" },
    { armor_type: "shield", shield_rating: 2, shield_difficulty: 1 },
  ];
  it("each old field reads the same through its feature", () => {
    for (const s of items) {
      expect(hasFeature(s, "auto")).toBe(s.auto_capable === true);
      expect(hasFeature(s, "burst")).toBe((Number(s.rate) || 0) >= 3);
      expect(reloadKind(s)).toBe(s.weapon_category === "ranged-bow" ? (s.crossbow ? "crossbow" : "nock") : s.revolver ? "revolver" : "clip");
      expect(isTwoHanded(s)).toBe(s.two_handed === true);
      expect(gripModifiers(s, null).damage).toBe(Number(s.two_hand_damage) || 0);
      expect(gripModifiers(s, { occupiesHand: true }).difficulty).toBe(Number(s.one_hand_difficulty) || 0);
      expect(!!areaOf(s)).toBe((Number(s.blast_area) || 0) > 0);
      if (s.armor_type === "shield") {
        expect(isShield(s)).toBe(true);
        expect(featureParams(s, "shield")).toMatchObject({ rating: shieldStats(s).rating, difficulty: shieldStats(s).difficulty });
      }
    }
    expect(areaOf(items[5])).toMatchObject({ size: 3, power: 12, fire: true });
  });
});
