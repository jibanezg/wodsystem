/**
 * STORY-13.8 — ammunition rules (pure) and the M20 data (skipped when datasource/ is absent).
 */
import fs from "node:fs";
import { ammoTags, ammoFits, compatibleAmmo, roundEffects, shotDamage, shotArea, armorTotalAgainst, reloadWith, canReloadNow }
  from "../../../module/items/ammunition.js";
import { effectiveSystem, weaponOptions } from "../../../module/combat/domain/weapon-profiles.js";

const gun = { weapon_category: "ranged-gun", damage: "4/L", clip: "17", ammo: 17, spare_clips: "2" };
const shotgun = { ...gun, damage: "8/L", ammo_tags: ["shotgun"] };
const launcher = { weapon_category: "ranged-military", clip: "1", ammo: 1,
  features: [{ id: "launcher", params: { loads: "grenade", roundName: "Frag", size: 3, power: 12, damageType: "L" } }] };
const ammo = (usable_in = [], extra = {}) => ({ subtype: "ammo", usable_in, ...extra });

describe("Ammunition rules", () => {
  it("what a gun takes: any-firearm ammo, plus its tags; a launcher only its rounds; a bow nothing", () => {
    expect(ammoTags(gun)).toEqual(["firearm"]);
    expect(ammoTags(shotgun)).toEqual(expect.arrayContaining(["shotgun", "firearm"]));
    expect(ammoTags(launcher)).toEqual(["round:grenade"]);
    expect(ammoTags({ weapon_category: "ranged-bow" })).toEqual([]);
    expect(ammoFits(ammo(), ammoTags(gun))).toBe(true);
    expect(ammoFits(ammo(["shotgun"]), ammoTags(gun))).toBe(false);
    expect(ammoFits(ammo(["shotgun"]), ammoTags(shotgun))).toBe(true);
    expect(ammoFits(ammo(), ammoTags(launcher))).toBe(false);
    expect(ammoFits({ subtype: "explosive", round_of: "grenade" }, ammoTags(launcher))).toBe(true);
    expect(ammoFits({ subtype: "explosive", round_of: "rocket" }, ammoTags(launcher))).toBe(false);
  });

  it("only carried ammo (quantity > 0) is offered", () => {
    const items = [{ id: "a", type: "gear", name: "Teflon", system: ammo([], { quantity: 0 }) },
      { id: "b", type: "gear", name: "Rubber", system: ammo() }, { id: "c", type: "weapon", name: "x", system: gun }];
    expect(compatibleAmmo(items, gun).map(a => a.id)).toEqual(["b"]);
  });

  it("the round's damage replaces the gun's; null rating keeps the gun's", () => {
    const items = [{ id: "r", type: "gear", name: "Rubber", system: ammo([], { damage_override: { rating: null, type: "B" } }) }];
    expect(shotDamage(gun, roundEffects(items, { ...gun, loaded_ammo: "r" }))).toMatchObject({ bonus: 4, type: "B" });
    expect(shotDamage(gun, roundEffects(items, gun))).toMatchObject({ bonus: 4, type: "L" });
    expect(roundEffects([], { ...gun, loaded_ammo: "gone" }).name).toBeNull(); // removed from the sheet: standard
  });

  it("a launcher's area: its loaded round, else its standard round", () => {
    expect(shotArea(launcher, roundEffects([], launcher))).toMatchObject({ size: 3, power: 12 });
    const items = [{ id: "c", type: "gear", name: "Concussion", system: { subtype: "explosive", round_of: "grenade", blast_area: 3, blast_power: 8, damage_type: "B" } }];
    const r = roundEffects(items, { ...launcher, loaded_ammo: "c" });
    expect(r).toMatchObject({ name: "Concussion", damageType: "B" });
    expect(shotArea(launcher, r)).toMatchObject({ size: 3, power: 8 });
  });

  it("armor vs the round: Teflon −1 off the total; Flechettes −2 modern, old armor double", () => {
    const soak = (s) => s.rating;
    expect(armorTotalAgainst([{ rating: 3 }], soak, null)).toBe(3);
    expect(armorTotalAgainst([{ rating: 3 }], soak, { reduction: 1 })).toBe(2);
    expect(armorTotalAgainst([{ rating: 1 }], soak, { reduction: 2 })).toBe(0);
    expect(armorTotalAgainst([{ rating: 4, old_style: true }], soak, { reduction: 2, oldDouble: true })).toBe(8);
  });

  it("reload: a full clip of another round is swapped; same round, still full", () => {
    expect(reloadWith(gun, null).error).toBe("full");
    expect(reloadWith(gun, "teflon")).toMatchObject({ ammo: 17 });
    expect(canReloadNow(gun, [])).toBe(false);
    expect(canReloadNow(gun, [{ id: "t", type: "gear", name: "T", system: ammo() }])).toBe(true);
  });

  it("each mode has its own loaded round; modes inherit the gun's ammo tags", () => {
    const bolan = { ...gun, ammo_tags: ["technocratic"], loaded_ammo: "x",
      profiles: [{ id: "sg", name: "Shotgun", ammo_tags: ["shotgun", "technocratic"], loaded_ammo: "y" }, { id: "smg2", name: "Other" }] };
    expect(effectiveSystem(bolan, "sg")).toMatchObject({ loaded_ammo: "y", ammo_tags: ["shotgun", "technocratic"] });
    expect(effectiveSystem(bolan, "smg2")).toMatchObject({ loaded_ammo: null, ammo_tags: ["technocratic"] });
  });
});

const GEAR = "datasource/M20/gear.json";
const WEAPONS = "datasource/M20/weapons.json";
const ARMOR = "datasource/M20/armor.json";
describe.skipIf(!fs.existsSync(GEAR) || !fs.existsSync(WEAPONS))("M20 data", () => {
  const gear = fs.existsSync(GEAR) ? JSON.parse(fs.readFileSync(GEAR, "utf8")).gear : [];
  const weapons = fs.existsSync(WEAPONS) ? JSON.parse(fs.readFileSync(WEAPONS, "utf8")).weapons : [];
  const byId = (list, id) => list.find(e => e.id === id);

  it("grenade launchers take grenades, the rocket launcher rockets; Frag / Small rocket by default", () => {
    for (const id of ["military-m-79-grenade-launcher", "military-m-19-grenade-launcher"]) {
      expect(ammoTags(byId(weapons, id).system)).toEqual(["round:grenade"]);
    }
    expect(ammoTags(byId(weapons, "military-rocket-launcher").system)).toEqual(["round:rocket"]);
    const bolan = byId(weapons, "technocracy-bolan-mk-13-weapons-system").system;
    expect(ammoTags(effectiveSystem(bolan, "grenade"))).toEqual(["round:grenade"]);
    expect(ammoTags(effectiveSystem(bolan, "shotgun"))).toEqual(expect.arrayContaining(["shotgun", "technocratic"]));
    expect(roundEffects([], effectiveSystem(bolan, "grenade")).name).toMatch(/Fragmentation/);
  });

  it("special ammo fits where M20 says: Flechettes in shotguns, not pistols", () => {
    const flech = byId(gear, "ammo-flechettes").system;
    expect(ammoFits(flech, ammoTags(byId(weapons, "guns-shotgun").system))).toBe(true);
    expect(ammoFits(flech, ammoTags(byId(weapons, "guns-semi-auto-pistol-lt").system))).toBe(false);
    expect(ammoFits(byId(gear, "ammo-teflon-bullets").system, ammoTags(byId(weapons, "guns-semi-auto-pistol-lt").system))).toBe(true);
  });

  it("grenades, Molotovs and dynamite can be thrown; the Molotov burns (difficulty 4)", () => {
    for (const id of ["explosive-fragmentation-grenade", "explosive-concussion-grenade", "explosive-molotov-cocktail", "explosive-dynamite"]) {
      const item = { id, type: "gear", name: id, system: { ...byId(gear, id).system, equipped: true } };
      expect(weaponOptions([item], "ranged").map(o => o.key)).toEqual([`${id}:throw`]);
    }
    const molotov = effectiveSystem(byId(gear, "explosive-molotov-cocktail").system, "throw", { isWeapon: false });
    expect(shotArea(molotov, null)).toMatchObject({ size: 2, power: 8, fire: true });
  });

  it.skipIf(!fs.existsSync(ARMOR))("old-style thick armor is marked (chainmail, plate)", () => {
    const armor = JSON.parse(fs.readFileSync(ARMOR, "utf8")).armor;
    expect(byId(armor, "armor-chainmail").system.old_style).toBe(true);
    expect(byId(armor, "armor-kevlar-vest").system.old_style).toBeUndefined();
  });
});
