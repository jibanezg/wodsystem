import { transformGeneric, transformMeritsFlaws, transformLore, PACK_SOURCES } from '../../../scripts/compile-packs.js';

describe('compile-packs transforms', () => {

  describe('PACK_SOURCES', () => {
    it('defines 11 pack sources', () => {
      expect(PACK_SOURCES).toHaveLength(11);
    });

    it('each source has pack, source, type, transform', () => {
      for (const def of PACK_SOURCES) {
        expect(def.pack).toBeDefined();
        expect(def.source).toBeDefined();
        expect(def.type).toBe("Item");
        expect(typeof def.transform).toBe("function");
      }
    });
  });

  describe('transformGeneric()', () => {
    it('transforms array of entries', () => {
      const result = transformGeneric([
        { id: "bg-1", name: "Resources", rating: 3 },
        { id: "bg-2", name: "Contacts", rating: 2 },
      ]);
      expect(result).toHaveLength(2);
      expect(result[0].name).toBe("Resources");
      expect(result[0]._id).toBe("bg-1");
      expect(result[0].system.rating).toBe(3);
    });

    it('handles object entries', () => {
      const result = transformGeneric({ a: { name: "A" }, b: { name: "B" } });
      expect(result).toHaveLength(2);
    });

    it('generates IDs when missing', () => {
      const result = transformGeneric([{ name: "Test" }]);
      expect(result[0]._id).toBe("gen-0");
    });
  });

  describe('transformMeritsFlaws()', () => {
    it('transforms merits and flaws with type', () => {
      const result = transformMeritsFlaws({
        merits: [{ name: "Ambidextrous", points: 1 }],
        flaws: [{ name: "One Eye", points: -2 }],
      });
      expect(result).toHaveLength(2);
      expect(result[0].type).toBe("merit");
      expect(result[1].type).toBe("flaw");
    });

    it('handles flat array', () => {
      const result = transformMeritsFlaws([
        { name: "Test", points: 3 },
      ]);
      expect(result).toHaveLength(1);
      expect(result[0].type).toBe("merit");
    });
  });

  describe('transformLore()', () => {
    it('transforms lore paths with evocations', () => {
      const result = transformLore([
        { id: "lore-1", name: "Lore of Flame", evocations: [{ rank: 1, name: "Kindle" }] },
      ]);
      expect(result).toHaveLength(1);
      expect(result[0].type).toBe("lore-path");
      expect(result[0].system.evocations).toHaveLength(1);
    });

    it('handles nested data structures', () => {
      const result = transformLore({ paths: [{ name: "Path A" }] });
      expect(result).toHaveLength(1);
    });
  });
});
