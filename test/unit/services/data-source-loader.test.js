import { DataSourceLoader } from '../../../module/services/data-source-loader.js';

// Mock fetch globally
global.fetch = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  game.packs = {
    get: vi.fn(() => null),
  };
  fetch.mockReset();
});

describe('DataSourceLoader', () => {

  describe('load() — pack available', () => {
    it('loads from compendium pack when available', async () => {
      const mockDocs = [
        { toObject: () => ({ name: "Item A" }) },
        { toObject: () => ({ name: "Item B" }) },
      ];
      game.packs.get.mockReturnValue({
        getDocuments: vi.fn(async () => mockDocs),
      });

      const result = await DataSourceLoader.load("wodsystem.test-pack", "fallback/path.json");
      expect(result).toHaveLength(2);
      expect(result[0].name).toBe("Item A");
      expect(fetch).not.toHaveBeenCalled(); // no fallback needed
    });
  });

  describe('load() — pack empty, fetch fallback', () => {
    it('falls back to fetch when pack is empty', async () => {
      game.packs.get.mockReturnValue({
        getDocuments: vi.fn(async () => []),
      });
      fetch.mockResolvedValue({
        ok: true,
        json: async () => [{ name: "Fallback Item" }],
      });

      const result = await DataSourceLoader.load("wodsystem.test-pack", "fallback/path.json");
      expect(result).toHaveLength(1);
      expect(result[0].name).toBe("Fallback Item");
      expect(fetch).toHaveBeenCalledWith("fallback/path.json");
    });
  });

  describe('load() — pack missing, fetch fallback', () => {
    it('falls back to fetch when pack does not exist', async () => {
      game.packs.get.mockReturnValue(null);
      fetch.mockResolvedValue({
        ok: true,
        json: async () => [{ name: "Fetched" }],
      });

      const result = await DataSourceLoader.load("wodsystem.nonexistent", "data/path.json");
      expect(result).toHaveLength(1);
    });
  });

  describe('load() — both fail', () => {
    it('returns empty array when both sources fail', async () => {
      game.packs.get.mockReturnValue(null);
      fetch.mockResolvedValue({ ok: false });

      const result = await DataSourceLoader.load("wodsystem.nope", "nope.json");
      expect(result).toHaveLength(0);
    });
  });

  describe('load() — fetch returns object with entries', () => {
    it('unwraps .entries property', async () => {
      game.packs.get.mockReturnValue(null);
      fetch.mockResolvedValue({
        ok: true,
        json: async () => ({ entries: [{ name: "A" }, { name: "B" }] }),
      });

      const result = await DataSourceLoader.load("wodsystem.x", "x.json");
      expect(result).toHaveLength(2);
    });
  });

  describe('SOURCE_MAP', () => {
    it('has 11 source mappings', () => {
      expect(Object.keys(DataSourceLoader.SOURCE_MAP)).toHaveLength(11);
    });

    it('all keys start with wodsystem.', () => {
      for (const key of Object.keys(DataSourceLoader.SOURCE_MAP)) {
        expect(key.startsWith("wodsystem.")).toBe(true);
      }
    });

    it('all values are datasource/ paths', () => {
      for (const path of Object.values(DataSourceLoader.SOURCE_MAP)) {
        expect(path).toContain("datasource/");
      }
    });
  });
});
