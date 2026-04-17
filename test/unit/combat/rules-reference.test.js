import { CATEGORIES, TABLES, RulesReferenceIndex } from '../../../module/combat/ui/rules-reference-data.js';

describe('RulesReferenceData', () => {

  describe('CATEGORIES', () => {
    it('has 12 categories', () => {
      expect(CATEGORIES).toHaveLength(12);
    });

    it('each category has id, label, icon', () => {
      for (const cat of CATEGORIES) {
        expect(cat.id).toBeDefined();
        expect(cat.label).toBeDefined();
        expect(cat.icon).toBeDefined();
      }
    });
  });

  describe('TABLES', () => {
    it('has at least 12 tables', () => {
      expect(TABLES.length).toBeGreaterThanOrEqual(12);
    });

    it('every table has required fields', () => {
      for (const table of TABLES) {
        expect(table.id).toBeDefined();
        expect(table.category).toBeDefined();
        expect(table.title).toBeDefined();
        expect(table.searchTerms).toBeInstanceOf(Array);
        expect(table.rows).toBeInstanceOf(Array);
        expect(table.rows.length).toBeGreaterThanOrEqual(2); // header + at least 1 data row
      }
    });

    it('every table category maps to a valid CATEGORIES entry', () => {
      const catIds = CATEGORIES.map(c => c.id);
      for (const table of TABLES) {
        expect(catIds).toContain(table.category);
      }
    });

    it('no duplicate table IDs', () => {
      const ids = TABLES.map(t => t.id);
      expect(new Set(ids).size).toBe(ids.length);
    });
  });
});

describe('RulesReferenceIndex', () => {

  describe('search()', () => {
    it('returns all tables for empty query', () => {
      expect(RulesReferenceIndex.search("")).toEqual(TABLES);
    });

    it('returns all tables for 1-char query', () => {
      expect(RulesReferenceIndex.search("a")).toEqual(TABLES);
    });

    it('finds "fire" in hazards', () => {
      const results = RulesReferenceIndex.search("fire");
      expect(results.some(t => t.id === "fire-damage")).toBe(true);
    });

    it('finds "paradox" in magick', () => {
      const results = RulesReferenceIndex.search("paradox");
      expect(results.some(t => t.id === "paradox-accumulation")).toBe(true);
    });

    it('finds "stunned" in conditions', () => {
      const results = RulesReferenceIndex.search("stunned");
      expect(results.some(t => t.id === "conditions-table")).toBe(true);
    });

    it('case insensitive', () => {
      const results = RulesReferenceIndex.search("FIRE");
      expect(results.some(t => t.id === "fire-damage")).toBe(true);
    });

    it('searches row content', () => {
      const results = RulesReferenceIndex.search("Incapacitated");
      expect(results.some(t => t.id === "health-levels")).toBe(true);
    });

    it('returns empty array for no matches', () => {
      const results = RulesReferenceIndex.search("xyznonexistent");
      expect(results).toHaveLength(0);
    });
  });

  describe('getByCategory()', () => {
    it('returns combat tables', () => {
      const tables = RulesReferenceIndex.getByCategory("combat");
      expect(tables.length).toBeGreaterThanOrEqual(1);
      expect(tables.every(t => t.category === "combat")).toBe(true);
    });

    it('returns hazards tables', () => {
      const tables = RulesReferenceIndex.getByCategory("hazards");
      expect(tables.length).toBeGreaterThanOrEqual(2);
    });

    it('returns empty for unknown category', () => {
      expect(RulesReferenceIndex.getByCategory("unknown")).toHaveLength(0);
    });
  });

  describe('getTable()', () => {
    it('finds a table by ID', () => {
      const table = RulesReferenceIndex.getTable("initiative");
      expect(table).toBeDefined();
      expect(table.title).toBe("Initiative");
    });

    it('returns undefined for unknown ID', () => {
      expect(RulesReferenceIndex.getTable("nonexistent")).toBeUndefined();
    });
  });
});
