/**
 * DataSourceLoader — Dual-source loading strategy (ADR-018).
 * Tries compendium packs first, falls back to datasource/ fetch.
 *
 * STORY-054: Used by GameDataService to load from compiled packs
 * when datasource/ directory is not available (public repo).
 */
export class DataSourceLoader {
  /**
   * Load data from a compendium pack, falling back to fetch.
   * @param {string} packName — e.g., "wodsystem.m20-merits-flaws"
   * @param {string} fetchPath — e.g., "systems/wodsystem/datasource/M20/merits_flaws.json"
   * @returns {Promise<Object[]>}
   */
  static async load(packName, fetchPath) {
    // 1. Try compendium pack first
    const packData = await DataSourceLoader.#tryPack(packName);
    if (packData.length > 0) return packData;

    // 2. Fallback to direct fetch
    return DataSourceLoader.#tryFetch(fetchPath);
  }

  /**
   * Try loading from a Foundry compendium pack.
   * @param {string} packName
   * @returns {Promise<Object[]>}
   */
  static async #tryPack(packName) {
    try {
      const pack = game.packs?.get(packName);
      if (!pack) return [];
      const docs = await pack.getDocuments();
      if (!docs || docs.length === 0) return [];
      return docs.map(d => typeof d.toObject === "function" ? d.toObject() : { ...d });
    } catch {
      return [];
    }
  }

  /**
   * Try loading from a direct fetch path.
   * @param {string} fetchPath
   * @returns {Promise<Object[]>}
   */
  static async #tryFetch(fetchPath) {
    try {
      const response = await fetch(fetchPath);
      if (!response.ok) return [];
      const data = await response.json();
      return Array.isArray(data) ? data : (data.entries ?? data.items ?? Object.values(data));
    } catch {
      return [];
    }
  }

  /**
   * Source mapping: pack names → fetch paths for all 11 datasets.
   */
  static SOURCE_MAP = {
    "wodsystem.m20-merits-flaws": "systems/wodsystem/datasource/M20/merits_flaws.json",
    "wodsystem.m20-backgrounds": "systems/wodsystem/datasource/M20/backgrounds.json",
    "wodsystem.spheres": "systems/wodsystem/datasource/M20/spheres.json",
    "wodsystem.charms": "systems/wodsystem/datasource/M20/charms.json",
    "wodsystem.spirit-advantages": "systems/wodsystem/datasource/M20/s-advantages.json",
    "wodsystem.affinities": "systems/wodsystem/datasource/M20/affinities.json",
    "wodsystem.d20-merits-flaws": "systems/wodsystem/datasource/D20/merits_flaws.json",
    "wodsystem.d20-backgrounds": "systems/wodsystem/datasource/D20/backgrounds.json",
    "wodsystem.apocalyptic-forms": "systems/wodsystem/datasource/D20/apocalyptic_forms.json",
    "wodsystem.lore-paths": "systems/wodsystem/datasource/D20/lore.json",
    "wodsystem.houses": "systems/wodsystem/datasource/D20/houses.json",
  };
}
