/**
 * Code review of Epic 13, group 3 (2026-12-12) — rules: sights, fire, blast units, local data.
 */
import { sightsFor, sightModifiers, describeSights } from '../../../module/items/item-effects.js';
import { areaOf } from '../../../module/items/feature-registry.js';
import { blastRadiusYards, blastSuccessesAt } from '../../../module/combat/domain/area-attack.js';
import { reloadWith, canReloadNow } from '../../../module/items/ammunition.js';
import fs from 'fs';
import path from 'path';

const gun = { _id: "g", name: "Rifle", system: { weapon_category: "ranged-gun" } };
const sight = (name, difficulty_mod, aim_turns, extra = {}) =>
  ({ type: "gear", name, system: { subtype: "sight", equipped: true, difficulty_mod, aim_turns, first_shot_dice: 0, dark_only: false, ...extra } });

describe("Sights — review fixes", () => {
  it("the best sight that works now: a night scope in daylight doesn't hide the laser", () => {
    const all = sightsFor([sight("Laser", -1, 1), sight("Night scope", -2, 0, { dark_only: true })], gun);
    expect(sightModifiers(all, { aimedTurns: 1, isDark: false })).toEqual([{ label: "Laser", type: "difficulty", value: -1 }]);
    expect(sightModifiers(all, { aimedTurns: 1, isDark: true })).toEqual([{ label: "Night scope", type: "difficulty", value: -2 }]);
  });

  it("a sniper scope not aimed long enough leaves the laser to work", () => {
    const all = sightsFor([sight("Laser", -1, 1), sight("Sniper", -2, 2)], gun);
    expect(sightModifiers(all, { aimedTurns: 1 })).toEqual([{ label: "Laser", type: "difficulty", value: -1 }]);
    expect(sightModifiers(all, { aimedTurns: 3 })[0]).toMatchObject({ label: "Sniper", value: -2 });
  });

  it("a sight entered as +2 still lowers the difficulty", () => {
    const [s] = sightsFor([sight("Typo", 2, 0)], gun);
    expect(sightModifiers([s], {})).toEqual([{ label: "Typo", type: "difficulty", value: -2 }]);
  });

  it("the round review describes what each sight would give", () => {
    expect(describeSights(sightsFor([sight("Laser", -1, 1), sight("NV", -1, 0, { dark_only: true })], gun)))
      .toBe("Laser -1 diff after 1 turn aiming; NV -1 diff, dark only");
  });
});

describe("Fire, blast units, reload switching — review fixes", () => {
  it("decision 3 (M20 'fire / napalm'): fire only when it burns AND is aggravated", () => {
    expect(areaOf({ blast_area: 2, blast_power: 8, burn: true, damage_type: "A" }).fire).toBe(true);   // Molotov
    expect(areaOf({ blast_area: 3, blast_power: 6, burn: true, damage_type: "L" }).fire).toBe(false);  // dynamite
    expect(areaOf({ blast_area: 3, blast_power: 6, burn: true }).fire).toBe(false);                    // unknown type
  });

  it("an area may be given in metres or yards (Tear Gas Rounds: 2 m)", () => {
    expect(blastRadiusYards(3)).toBe(10);
    expect(blastRadiusYards(2, "m")).toBeCloseTo(2.19, 2);
    expect(blastRadiusYards(4, "yd")).toBe(4);
    expect(blastSuccessesAt(1, 3, { size: 2, sizeUnit: "m", falloff: 0 })).toBe(0);
    expect(blastSuccessesAt(1, 2, { size: 2, sizeUnit: "m", falloff: 0 })).toBe(1);
  });

  it("swapping a full clip needs a spare to put in; the one taken out goes back", () => {
    const full = { weapon_category: "ranged-gun", clip: "10", ammo: 10, spare_clips: "0", loaded_ammo: "a" };
    expect(reloadWith(full, null)).toEqual({ error: "no-spares" });
    expect(reloadWith({ ...full, spare_clips: "1", spent_clips: 2 }, null)).toMatchObject({ ammo: 10, spare_clips: 1, spent_clips: 2 });
    expect(canReloadNow({ ...full, spare_clips: "1" }, [])).toBe(true); // back to standard
    expect(canReloadNow({ ...full, spare_clips: "1", loaded_ammo: null }, [])).toBe(false);
  });
});

// The local M20 data (ADR-018: skipped on public installs)
const dir = path.resolve(__dirname, '../../../datasource/M20');
describe.skipIf(!fs.existsSync(path.join(dir, 'weapons.json')))("Local data — decisions 2 and 4", () => {
  it("the flamethrower is 3/A and sets its target On Fire on a hit", () => {
    const w = JSON.parse(fs.readFileSync(path.join(dir, 'weapons.json'), 'utf8')).weapons.find(x => x.name === "Flamethrower");
    expect(w.system.damage).toBe("3/A");
    expect(w.system.features).toContainEqual({ id: "causesStatus", params: expect.objectContaining({ status: "onFire", when: "hit" }) });
  });

  it("Tear Gas Rounds cause Gassed for 1 turn per success", () => {
    const g = JSON.parse(fs.readFileSync(path.join(dir, 'gear.json'), 'utf8')).gear.find(x => x.name === "Tear Gas Rounds");
    expect(g.system.features).toContainEqual({ id: "causesStatus", params: expect.objectContaining({ status: "gassed", perSuccess: true }) });
    expect(g.system.area).toMatchObject({ size: 2, sizeUnit: "m" });
  });
});
