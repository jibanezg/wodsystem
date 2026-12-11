/**
 * Weapon catalog (2026-12-03): weapons picked from the M20 lists come out ready to fight with.
 * The catalog file is local M20 data (datasource/, gitignored — ADR-018): its own checks skip
 * when it isn't there.
 */
import { existsSync, readFileSync } from "fs";
import { resolve } from "path";
import {
  catalogEntryToItemData, groupCatalog, catalogSummary, loadWeaponCatalog, _resetWeaponCatalogCache,
  armorEntryToItemData, armorSummary, loadCatalog,
} from "../../../module/items/equipment-catalog.js";
import { WEAPON_CATEGORIES } from "../../../module/items/item-schema.js";
import { parseWeaponDamage } from "../../../module/combat/actions/weapon-stats.js";
import { weaponOptions, effectiveSystem } from "../../../module/combat/domain/weapon-profiles.js";
import { computeFireModes } from "../../../module/combat/ui/fire-mode-gate.js";
import { clipCapacity } from "../../../module/combat/domain/ranged-weapon.js";
import { SoakCalculator } from "../../../module/combat/domain/soak-calculator.js";
import { armorSoak, armorDexPenalty } from "../../../module/combat/actions/weapon-stats.js";

vi.mock("../../../module/settings/wod-settings.js", () => ({
  WodSettings: { get swiftMode() { return false; }, get cinematicDamage() { return false; } },
}));

const ak = { id: "guns-assault-rifle", name: "Assault Rifle", group: "Guns",
  system: { weapon_category: "ranged-gun", damage: "7/L", difficulty: 6, range: "150", rate: 3, clip: "42+1", auto_capable: true, concealment: "N", description: "AK-47 (7.62x39mm). Full-auto capable" } };
const katana = { id: "melee-blades-katana", name: "Katana", group: "Melee — Blades",
  system: { weapon_category: "melee-blade", damage: "Str+3/L", difficulty: 6, range: "-", rate: 1, clip: "-", auto_capable: false, concealment: "T", description: "May be used two-handed for +1 damage die" } };
const bolan = { id: "technocracy-bolan", name: "Bolan Mk.13 Weapons System", group: "Technocracy",
  system: { weapon_category: "ranged-military", damage: "7/L", difficulty: 6, range: "150", rate: 3, clip: "50", auto_capable: true, concealment: "N",
    profiles: [{ id: "shotgun", name: "Auto-shotgun", damage: "8/L", range: "50", rate: "3", clip: "20", auto_capable: true },
               { id: "grenade", name: "Grenade launcher", damage: "6/L", range: "400", rate: "1", clip: "6", auto_capable: false }] } };

describe("Catalog entry → new weapon item", () => {
  it("fills every stat, unequipped, clip full", () => {
    const data = catalogEntryToItemData(ak);
    expect(data).toMatchObject({ name: "Assault Rifle", type: "weapon" });
    expect(data.system).toMatchObject({ weapon_category: "ranged-gun", damage: "7/L", range: "150", rate: 3, clip: "42+1", auto_capable: true, equipped: false, ammo: null });
    expect(data.system.profiles).toEqual([]);
    // a fresh clip counts as full: all fire modes available once equipped
    const item = { _id: "x", type: "weapon", ...data, system: { ...data.system, equipped: true } };
    expect(computeFireModes({ items: [item] }).fireModes).toEqual(["single", "burst", "autofire", "strafe"]);
  });

  it("the Bolan comes with its two extra modes, each with its own clip", () => {
    const data = catalogEntryToItemData(bolan);
    const item = { _id: "b", type: "weapon", ...data, system: { ...data.system, equipped: true } };
    expect(weaponOptions([item], "ranged").map(o => o.label))
      .toEqual(["Bolan Mk.13 Weapons System", "Bolan Mk.13 Weapons System — Auto-shotgun", "Bolan Mk.13 Weapons System — Grenade launcher"]);
    const gl = effectiveSystem(item.system, "grenade");
    expect(gl).toMatchObject({ damage: "6/L", clip: "6", ammo: null, auto_capable: false, weapon_category: "ranged-military", difficulty: 6 });
    expect(computeFireModes({ items: [item] }, "b:shotgun").fireModes).toContain("autofire");
  });

  it("does not share profile objects with the catalog (editing one weapon can't change another)", () => {
    const a = catalogEntryToItemData(bolan);
    a.system.profiles[0].ammo = 3;
    expect(bolan.system.profiles[0].ammo).toBeUndefined();
  });
});

describe("Searching the catalog", () => {
  const all = [ak, katana, bolan];
  it("groups in catalog order; matches name, group, type and notes; every word must match", () => {
    expect(groupCatalog(all).map(g => g.group)).toEqual(["Guns", "Melee — Blades", "Technocracy"]);
    expect(groupCatalog(all, "kat").flatMap(g => g.entries.map(e => e.name))).toEqual(["Katana"]);
    expect(groupCatalog(all, "blade").flatMap(g => g.entries.map(e => e.name))).toEqual(["Katana"]);
    expect(groupCatalog(all, "full-auto").flatMap(g => g.entries.map(e => e.name))).toEqual(["Assault Rifle"]);
    expect(groupCatalog(all, "rifle melee")).toEqual([]);
  });
  it("summary line", () => {
    expect(catalogSummary(ak)).toBe("7/L · diff 6 · rng 150 · rate 3 · clip 42+1 · auto");
    expect(catalogSummary(katana)).toBe("Str+3/L · diff 6");
    expect(catalogSummary(bolan)).toMatch(/\+2 modes$/);
  });
});

describe("Loading", () => {
  beforeEach(() => _resetWeaponCatalogCache());
  it("no catalog file (public install): empty — Add weapon makes a blank one as before", async () => {
    expect(await loadWeaponCatalog(async () => ({ ok: false }))).toEqual([]);
    _resetWeaponCatalogCache();
    expect(await loadWeaponCatalog(async () => { throw new Error("offline"); })).toEqual([]);
  });
  it("reads weapons[] once", async () => {
    const fetcher = vi.fn(async () => ({ ok: true, json: async () => ({ weapons: [ak] }) }));
    expect(await loadWeaponCatalog(fetcher)).toEqual([ak]);
    await loadWeaponCatalog(fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

const FILE = resolve(__dirname, "../../../datasource/M20/weapons.json");
describe.skipIf(!existsSync(FILE))("The local catalog file (datasource/M20/weapons.json)", () => {
  const { weapons } = JSON.parse(readFileSync(FILE, "utf-8"));
  it("has unique ids and names every weapon", () => {
    expect(weapons.length).toBeGreaterThan(50);
    expect(new Set(weapons.map(w => w.id)).size).toBe(weapons.length);
  });
  it("every weapon has a valid type, parseable damage, and guns have a usable clip", () => {
    for (const w of weapons) {
      const s = w.system;
      expect(WEAPON_CATEGORIES, w.name).toContain(s.weapon_category);
      const dmg = parseWeaponDamage(s);
      expect(["B", "L", "A"], `${w.name} damage type`).toContain(dmg.type);
      expect(Number.isInteger(s.difficulty), w.name).toBe(true);
      expect(["P", "J", "T", "N"], w.name).toContain(s.concealment);
      if (["ranged-gun", "ranged-military"].includes(s.weapon_category)) {
        expect(clipCapacity(s.clip), `${w.name} clip`).toBeGreaterThan(0);
      }
    }
  });
});

const kevlar = { id: "armor-kevlar-vest", name: "Kevlar Vest", group: "Armor",
  system: { rating: 3, penalty: -1, soaks_lethal: true, soaks_aggravated: false, no_dex_penalty: false, description: "" } };
const riotShield = { id: "shield-riot-shield", name: "Riot Shield", group: "Shields",
  system: { rating: 0, penalty: -1, soaks_lethal: true, soaks_aggravated: false, no_dex_penalty: false,
    description: "Shield, Rating 5, block +2. Not automated: ...", shield_rating: 5, shield_block_bonus: 2 } };

describe("Armor from the catalog", () => {
  const wearer = (piece) => ({
    type: "Mortal", system: { attributes: { stamina: 2 }, abilities: {}, modifiers: {} },
    items: [{ type: "armor", ...armorEntryToItemData(piece), system: { ...armorEntryToItemData(piece).system, equipped: true } }],
    capabilities: { soakRulesDefined: true },
  });

  it("a kevlar vest: unequipped when added; worn, it soaks lethal with RAT 3 and costs 1 Dex die", () => {
    const data = armorEntryToItemData(kevlar);
    expect(data).toMatchObject({ name: "Kevlar Vest", type: "armor" });
    expect(data.system).toMatchObject({ equipped: false, rating: 3, penalty: -1, soaks_lethal: true });
    expect(armorSoak(data.system)).toBe(3);
    expect(armorDexPenalty(data.system)).toBe(1);
    const soak = SoakCalculator.build(wearer(kevlar), "L", {});
    expect(soak.pool).toBe(2 + 3);
  });

  it("a shield never adds soak dice (M20: it isn't worn armor); its rule is in the notes", () => {
    const data = armorEntryToItemData(riotShield);
    expect(armorSoak(data.system)).toBe(0);
    expect(SoakCalculator.build(wearer(riotShield), "B", {}).pool).toBe(2);
    expect(data.system.description).toMatch(/Rating 5, block \+2/);
  });

  it("summary lines", () => {
    expect(armorSummary(kevlar)).toBe("RAT 3 · PEN -1");
    expect(armorSummary(riotShield)).toBe("Shield 5 · +2 diff to hit · PEN -1");
    expect(armorSummary({ system: { rating: 1, penalty: 0 } })).toBe("RAT 1 · no penalty");
  });

  it("loads armor[] from its own file, separately from weapons", async () => {
    _resetWeaponCatalogCache();
    const fetcher = vi.fn(async (path) => ({ ok: true, json: async () => (path.endsWith("armor.json") ? { armor: [kevlar] } : { weapons: [ak] }) }));
    expect(await loadCatalog("armor", fetcher)).toEqual([kevlar]);
    expect(await loadCatalog("weapon", fetcher)).toEqual([ak]);
    expect(await loadCatalog("nonsense", fetcher)).toEqual([]);
  });
});

const ARMOR_FILE = resolve(__dirname, "../../../datasource/M20/armor.json");
describe.skipIf(!existsSync(ARMOR_FILE))("The local armor file (datasource/M20/armor.json)", () => {
  const { armor } = JSON.parse(readFileSync(ARMOR_FILE, "utf-8"));
  it("unique ids; ratings and penalties in the sheet's ranges; shields add no soak", () => {
    expect(new Set(armor.map(a => a.id)).size).toBe(armor.length);
    for (const a of armor) {
      expect(a.system.rating, a.name).toBeGreaterThanOrEqual(0);
      expect(a.system.rating, a.name).toBeLessThanOrEqual(10);
      expect(a.system.penalty, a.name).toBeLessThanOrEqual(0);
      expect(a.system.penalty, a.name).toBeGreaterThanOrEqual(-5);
      if (a.group === "Shields") expect(armorSoak(a.system), a.name).toBe(0);
    }
  });
});

