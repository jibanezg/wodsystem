import {
  BASE_FIELDS, WEAPON_FIELDS, AMMO_FIELDS, ARMOR_FIELDS, GEAR_FIELDS,
  WEAPON_CATEGORIES, ARMOR_TYPES, GEAR_SUBTYPES, CONCEALMENT_LEVELS,
  applyDefaults
} from '../../../module/items/item-schema.js';

describe('Item Schema', () => {

  describe('BASE_FIELDS', () => {
    it('has equipped, resource_tier, wonder, instrument', () => {
      expect(BASE_FIELDS.equipped).toBe(false);
      expect(BASE_FIELDS.resource_tier).toBe(0);
      expect(BASE_FIELDS.wonder.enabled).toBe(false);
      expect(BASE_FIELDS.instrument.isInstrument).toBe(false);
    });

    it('instrument has all required sub-fields', () => {
      expect(BASE_FIELDS.instrument).toHaveProperty("isInstrument");
      expect(BASE_FIELDS.instrument).toHaveProperty("sphereAffinity");
      expect(BASE_FIELDS.instrument).toHaveProperty("isUnique");
      expect(BASE_FIELDS.instrument).toHaveProperty("isPersonalized");
    });

    it('wonder has all required sub-fields', () => {
      expect(BASE_FIELDS.wonder).toHaveProperty("enabled");
      expect(BASE_FIELDS.wonder).toHaveProperty("rating");
      expect(BASE_FIELDS.wonder).toHaveProperty("effect_description");
    });
  });

  describe('WEAPON_FIELDS', () => {
    it('has all weapon fields', () => {
      expect(WEAPON_FIELDS.damage_rating).toBe(0);
      expect(WEAPON_FIELDS.damage_type).toBe("L");
      expect(WEAPON_FIELDS.weapon_category).toBe(""); // new weapons start with no type (ruling 2026-12-02)
      expect(WEAPON_FIELDS.auto_capable).toBe(false);
      expect(WEAPON_FIELDS.appliedToxin).toBeNull();
      expect(WEAPON_FIELDS.loadedAmmo).toBeNull();
    });
  });

  describe('AMMO_FIELDS', () => {
    it('has onHitEffects array', () => {
      expect(AMMO_FIELDS.onHitEffects).toEqual([]);
      expect(AMMO_FIELDS.ammo_type).toBe("standard");
    });
  });

  describe('ARMOR_FIELDS', () => {
    it('has soak_rating and armor_type', () => {
      expect(ARMOR_FIELDS.soak_rating).toBe(0);
      expect(ARMOR_FIELDS.armor_type).toBe("clothing");
      expect(ARMOR_FIELDS.shield_block_bonus).toBe(0);
    });
  });

  describe('GEAR_FIELDS', () => {
    it('has subtype and explosive/toxin/vehicle fields', () => {
      expect(GEAR_FIELDS.subtype).toBe("gear");
      expect(GEAR_FIELDS.blast_area).toBe(0);
      expect(GEAR_FIELDS.toxin_rating).toBe(0);
      expect(GEAR_FIELDS.safe_speed).toBe(0);
    });
  });

  describe('Enumerations', () => {
    it('WEAPON_CATEGORIES has 10 entries', () => {
      expect(WEAPON_CATEGORIES).toHaveLength(10);
      expect(WEAPON_CATEGORIES).toContain("melee-blade");
      expect(WEAPON_CATEGORIES).toContain("ranged-gun");
    });

    // STORY-11.10 (ADR-027): the "melee-" / "ranged-" prefix is load-bearing —
    // combat readers derive classification from the prefix. This assertion
    // prevents future additions from breaking that contract.
    it('every WEAPON_CATEGORIES entry matches /^(melee|ranged)-[a-z]+$/', () => {
      for (const cat of WEAPON_CATEGORIES) {
        expect(cat).toMatch(/^(melee|ranged)-[a-z]+$/);
      }
    });

    it('ARMOR_TYPES has 8 entries', () => {
      expect(ARMOR_TYPES).toHaveLength(8);
      expect(ARMOR_TYPES).toContain("shield");
    });

    it('GEAR_SUBTYPES has 6 entries (ammo, sight: STORY-13.2)', () => {
      expect(GEAR_SUBTYPES).toEqual(["gear", "ammo", "sight", "explosive", "toxin", "vehicle"]);
    });

    it('CONCEALMENT_LEVELS has 4 entries', () => {
      expect(CONCEALMENT_LEVELS).toEqual(["P", "J", "T", "N"]);
    });
  });

  describe('applyDefaults()', () => {
    it('adds missing base fields', () => {
      const result = applyDefaults({});
      expect(result.equipped).toBe(false);
      expect(result.resource_tier).toBe(0);
      expect(result.wonder.enabled).toBe(false);
      expect(result.instrument.isInstrument).toBe(false);
    });

    it('does not overwrite existing values', () => {
      const result = applyDefaults({ equipped: true, resource_tier: 3 });
      expect(result.equipped).toBe(true);
      expect(result.resource_tier).toBe(3);
    });

    it('does not overwrite existing wonder', () => {
      const result = applyDefaults({ wonder: { enabled: true, rating: 3, effect_description: "Fire" } });
      expect(result.wonder.enabled).toBe(true);
      expect(result.wonder.rating).toBe(3);
    });
  });
});
