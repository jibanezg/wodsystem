/**
 * EquipmentLibrary (STORY-13.1, PROP-010) — the world compendium "WoD Equipment Library" and
 * the GM's "Import M20 equipment". Pure rules live in equipment-library.js.
 *
 * Exposed as game.wod.equipmentLibrary.
 */
import { loadCatalog } from "./equipment-catalog.js";
import {
  LIBRARY_PACK_ID, LIBRARY_PACK_NAME, libraryItemData, planImport, libraryInfo, M20_SOURCE,
} from "./equipment-library.js";

/** World setting: sourceIds of M20 entries the GM deleted — the import doesn't bring them back. */
const DELETED_SETTING = "equipmentLibraryDeletedM20";

const t = (key, data) => {
  const full = `WODSYSTEM.EquipmentLibrary.${key}`;
  const text = data ? game.i18n?.format?.(full, data) : game.i18n?.localize?.(full);
  return text && text !== full ? text : key;
};

export class EquipmentLibrary {
  /** The compendium being created (one creation at a time — two callers share it). */
  static #creating = null;
  /** An import is running (a second click / GM waits for it instead of planning the same creates). */
  static #importing = null;

  /** Init: the world setting that remembers deleted M20 entries. */
  static registerSettings() {
    game.settings?.register?.("wodsystem", DELETED_SETTING, { scope: "world", config: false, type: Array, default: [] });
  }

  /** sourceIds of M20 entries the GM deleted. */
  static deletedM20() {
    try {
      const v = game.settings?.get?.("wodsystem", DELETED_SETTING);
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }

  /**
   * The GM deleted these library items: remember the M20 ones so a later import doesn't re-create
   * them (code review decision 2026-12-11).
   */
  static async rememberDeleted(items = []) {
    const ids = items.map(i => libraryInfo(i)).filter(info => info.source === M20_SOURCE && info.sourceId).map(info => info.sourceId);
    if (!ids.length || !game.user?.isGM) return;
    await game.settings.set("wodsystem", DELETED_SETTING, [...new Set([...EquipmentLibrary.deletedM20(), ...ids])]);
  }

  /**
   * Write to the library: unlocks a locked compendium for the write and locks it again after.
   * @param {(pack) => Promise<any>} fn
   */
  static async write(fn) {
    const pack = await EquipmentLibrary.ensurePack();
    if (!pack) return { error: t("NoLibrary") };
    const wasLocked = pack.locked === true;
    if (wasLocked) await pack.configure({ locked: false });
    try {
      return await fn(pack);
    } finally {
      if (wasLocked) await pack.configure({ locked: true });
    }
  }

  /** The library compendium, or null when it hasn't been created yet. */
  static get pack() {
    return game.packs?.get?.(LIBRARY_PACK_ID) ?? null;
  }

  /**
   * The library compendium, created on first use (GM only). Players can read it (Observer);
   * only the GM writes — players propose additions (STORY-13.4).
   * @returns {Promise<CompendiumCollection|null>}
   */
  static async ensurePack() {
    const existing = EquipmentLibrary.pack;
    if (existing) return existing;
    if (!game.user?.isGM) return null;
    const Collection = foundry.documents?.collections?.CompendiumCollection ?? globalThis.CompendiumCollection;
    EquipmentLibrary.#creating ??= Promise.resolve(Collection.createCompendium({
      type: "Item",
      label: t("PackLabel"),
      name: LIBRARY_PACK_NAME,
      packageType: "world",
      ownership: { PLAYER: "OBSERVER", TRUSTED: "OBSERVER", ASSISTANT: "OWNER" },
    })).finally(() => { EquipmentLibrary.#creating = null; });
    return EquipmentLibrary.#creating;
  }

  /**
   * Every library item (documents). Empty when there's no library yet, or when this user can't
   * read it (the GM changed its permissions).
   */
  static async items() {
    const pack = EquipmentLibrary.pack;
    if (!pack) return [];
    try {
      return await pack.getDocuments();
    } catch (err) {
      console.warn("WoD | Equipment Library can't be read", err);
      return [];
    }
  }

  /** The local M20 lists: weapons, armor, gear (each [] when its file is missing). */
  static async #loadM20(fetcher) {
    const kinds = ["weapon", "armor", "gear"];
    const lists = await Promise.all(kinds.map(k => loadCatalog(k, fetcher)));
    return Object.fromEntries(kinds.map((k, i) => [k, lists[i]]));
  }

  /** Are the local M20 lists there (datasource/, never in a public install — ADR-018)? */
  static async m20Available(fetcher) {
    const lists = await EquipmentLibrary.#loadM20(fetcher);
    return Object.values(lists).some(l => l.length);
  }

  /**
   * Fill the library from the M20 weapon, armor and gear lists. Running it again updates the M20
   * entries that changed and never touches entries the GM or players added.
   * M20 entries the GM edited are left as they are; ones the GM deleted aren't brought back.
   * @returns {Promise<{ created, updated, unchanged, custom, kept, skipped } | { error: string }>}
   */
  static async importM20({ fetcher } = {}) {
    if (!game.user?.isGM) return { error: t("GmOnly") };
    if (EquipmentLibrary.#importing) return EquipmentLibrary.#importing;
    EquipmentLibrary.#importing = EquipmentLibrary.#runImport(fetcher)
      .finally(() => { EquipmentLibrary.#importing = null; });
    return EquipmentLibrary.#importing;
  }

  static async #runImport(fetcher) {
    const lists = await EquipmentLibrary.#loadM20(fetcher);
    if (!Object.values(lists).some(l => l.length)) return { error: t("NoM20Data") };
    return EquipmentLibrary.write(async (pack) => {
      const incoming = Object.entries(lists).flatMap(([kind, list]) => list.map(e => libraryItemData(kind, e)));
      const plan = planImport(await pack.getDocuments(), incoming, { deleted: EquipmentLibrary.deletedM20() });
      const ItemClass = CONFIG.Item?.documentClass ?? globalThis.Item;
      if (plan.create.length) await ItemClass.createDocuments(plan.create, { pack: pack.collection });
      if (plan.update.length) await ItemClass.updateDocuments(plan.update, { pack: pack.collection });
      return { created: plan.create.length, updated: plan.update.length, unchanged: plan.unchanged, custom: plan.custom, kept: plan.kept, skipped: plan.skipped };
    });
  }

  /** Import with notifications (the GM's button). */
  static async importM20WithFeedback() {
    ui.notifications?.info?.(t("Importing"));
    try {
      const result = await EquipmentLibrary.importM20();
      if (result.error) ui.notifications?.warn?.(result.error);
      else ui.notifications?.info?.(t("Imported", result));
      return result;
    } catch (err) {
      console.error("WoD | Equipment Library import failed", err);
      ui.notifications?.error?.(t("ImportFailed"));
      return { error: String(err?.message ?? err) };
    }
  }
}
