/**
 * Weapon choice and weapon profiles (2026-12-02): a special weapon carries extra firing
 * profiles; blank profile stats use the weapon's own; each profile has its own clip.
 */
import {
  effectiveSystem, weaponOptions, selectWeapon, clipUpdate, strafeShare, weaponProfiles,
} from '../../../module/combat/domain/weapon-profiles.js';
import { equippedRangedWeapon, roundsForShot } from '../../../module/combat/domain/ranged-weapon.js';
import { computeFireModes } from '../../../module/combat/ui/fire-mode-gate.js';

const bolan = {
  _id: "bolan", name: "Bolan Mk.13", type: "weapon",
  system: {
    equipped: true, weapon_category: "ranged-military", damage: "7/L", difficulty: 6, range: "150",
    rate: 3, clip: "50", ammo: 50, spare_clips: 2, auto_capable: true,
    profiles: [
      { id: "gl", name: "Grenade", damage: "12/L", difficulty: "", range: "", rate: "1", clip: "4", ammo: 1, spare_clips: "", auto_capable: false },
      { id: "bay", name: "Bayonet", weapon_category: "melee-blade", damage: "Str+2/L", difficulty: "5" },
    ],
  },
};
const knife = { _id: "knife", name: "Knife", type: "weapon", system: { equipped: true, weapon_category: "melee-blade", damage: "Str+1/L" } };
const holstered = { _id: "pistol", name: "Pistol", type: "weapon", system: { equipped: false, weapon_category: "ranged-gun", clip: "17" } };

describe("Profiles: own stats over the weapon's, own clip", () => {
  it("blank stats fall back; ammo, spares and AUTO never do", () => {
    const gl = effectiveSystem(bolan.system, "gl");
    expect(gl.damage).toBe("12/L");
    expect(gl.difficulty).toBe(6);          // blank → weapon's
    expect(gl.range).toBe("150");           // blank → weapon's
    expect(gl.clip).toBe("4");
    expect(gl.ammo).toBe(1);                // own clip
    expect(gl.spare_clips).toBe("");        // not the weapon's 2 spares
    expect(gl.auto_capable).toBe(false);
    expect(gl.profiles).toBeUndefined();
    expect(effectiveSystem(bolan.system, null).damage).toBe("7/L");
  });

  it("choices per kind: the weapon row, then its profiles (a bayonet profile is melee)", () => {
    const items = [bolan, knife, holstered];
    expect(weaponOptions(items, "ranged").map(o => [o.key, o.label]))
      .toEqual([["bolan", "Bolan Mk.13"], ["bolan:gl", "Bolan Mk.13 — Grenade"]]);
    expect(weaponOptions(items, "melee").map(o => o.key)).toEqual(["bolan:bay", "knife"]);
    expect(selectWeapon(items, "melee", "knife").label).toBe("Knife");
    expect(selectWeapon(items, "ranged", "gone").key).toBe("bolan"); // stale choice → first
  });

  it("the ranged weapon an attack uses follows the key", () => {
    const w = equippedRangedWeapon([bolan], "bolan:gl");
    expect(w.name).toBe("Bolan Mk.13 — Grenade");
    expect(w.profileId).toBe("gl");
    expect(roundsForShot(w.system, "single")).toEqual({ rounds: 1 });
    expect(roundsForShot(w.system, "burst")).toEqual({ error: "burst" }); // 1 grenade loaded
  });

  it("writing a profile's clip rewrites only that profile", () => {
    const upd = clipUpdate(bolan.system, "gl", { ammo: 0 });
    expect(weaponProfiles({ profiles: upd["system.profiles"] }).find(p => p.id === "gl").ammo).toBe(0);
    expect(upd["system.profiles"].find(p => p.id === "bay").damage).toBe("Str+2/L");
    expect(clipUpdate(bolan.system, null, { ammo: 3, spare_clips: 1 })).toEqual({ "system.ammo": 3, "system.spare_clips": 1 });
  });

  it("fire modes follow the chosen profile", () => {
    const actor = { items: [bolan] };
    expect(computeFireModes(actor, "bolan").fireModes).toEqual(["single", "burst", "autofire", "strafe"]);
    expect(computeFireModes(actor, "bolan:gl").fireModes).toEqual(["single"]);
  });
});

describe("Strafing shares", () => {
  it("successes split evenly; leftovers go to the first targets picked", () => {
    expect([0, 1].map(i => strafeShare(5, 2, i))).toEqual([3, 2]);
    expect([0, 1, 2].map(i => strafeShare(2, 3, i))).toEqual([1, 1, 0]);
    expect(strafeShare(6, 3, 2)).toBe(2);
  });
});

import { ManeuverRegistry, registerManeuvers } from '../../../module/combat/domain/maneuver-registry.js';
import { fireModeReasons } from '../../../module/combat/ui/fire-mode-gate.js';

describe("Firing maneuvers in the picker (Burst / Full Auto / Strafing)", () => {
  const registry = new ManeuverRegistry();
  registerManeuvers(registry);
  const snap = { system: { attributes: { dexterity: 3 }, abilities: { firearms: 2 } }, items: [bolan], effects: [] };
  const ctxFor = (actor, key) => {
    const { isGun, reasons } = fireModeReasons(actor, key);
    return { weaponKey: key, isGun, fireModeReasons: reasons };
  };

  it("are offered for a gun, with its dice and difficulty, and carry their fire mode", () => {
    const ctx = ctxFor({ items: [bolan] }, "bolan");
    const ids = registry.getAvailable("attack-ranged", snap, ctx).map(m => m.id);
    expect(ids).toEqual(expect.arrayContaining(["ranged-fire", "ranged-burst", "ranged-autofire", "ranged-strafe", "aim"]));
    const auto = registry.compute("ranged-autofire", snap, ctx);
    expect(auto.fireMode).toBe("autofire");
    expect(auto.unavailable).toBeNull();
    expect(auto.pool).toBe(3 + 2 + 10);
    expect(auto.difficulty).toBe(6 + 2);
    expect(registry.compute("ranged-burst", snap, ctx).pool).toBe(3 + 2 + 3);
  });

  it("show greyed out with the reason when the gun can't do it", () => {
    const ctx = ctxFor({ items: [bolan] }, "bolan:gl"); // grenade profile: RAT 1, no AUTO
    expect(registry.compute("ranged-burst", snap, ctx).unavailable).toMatch(/RAT is below 3/);
    expect(registry.compute("ranged-autofire", snap, ctx).unavailable).toMatch(/AUTO isn't ticked/);
    const noClip = { _id: "g", name: "Gun", type: "weapon", system: { equipped: true, weapon_category: "ranged-gun", rate: 3, auto_capable: true } };
    expect(fireModeReasons({ items: [noClip] }).reasons.burst).toMatch(/set CLP/);
  });

  it("are not offered for a bow or thrown weapon", () => {
    const bow = { _id: "bow", name: "Bow", type: "weapon", system: { equipped: true, weapon_category: "ranged-bow" } };
    const ctx = ctxFor({ items: [bow] }, null);
    const ids = registry.getAvailable("attack-ranged", { ...snap, items: [bow] }, ctx).map(m => m.id);
    expect(ids).not.toContain("ranged-burst");
    expect(ids).toContain("ranged-fire");
  });
});
