import { CATEGORIES, TABLES, RulesReferenceIndex } from "../combat/ui/rules-reference-data.js";

/**
 * WodRulesReference — Persistent, searchable, tabbed GM rules reference panel.
 * Accessible from the combat tracker header (📖 button) and via keyboard shortcut.
 * Read-only. Stays open alongside combat (STORY-053).
 *
 * Uses Foundry Application base class for consistency with existing dialogs (ADR-020).
 * Foundry rendering deferred to runtime; buildDialogData() is pure and unit-testable.
 */
export class WodRulesReference {
  static #instance = null;
  static DEFAULT_CATEGORY = "combat";

  /**
   * Open (or re-focus) the rules reference panel.
   * In Foundry runtime: creates/shows the Application instance.
   * In tests: returns the dialog data.
   */
  static open(initialCategory = null) {
    if (WodRulesReference.#instance) {
      WodRulesReference.#instance.bringToTop?.();
      return WodRulesReference.#instance;
    }
    const inst = new WodRulesReference();
    WodRulesReference.#instance = inst;
    return inst;
  }

  static close() {
    WodRulesReference.#instance = null;
  }

  /**
   * Build the dialog data model.
   * @param {string} [activeCategory] — currently selected tab
   * @param {string} [searchQuery] — current search string
   * @returns {RulesReferenceData}
   */
  static buildDialogData(activeCategory = WodRulesReference.DEFAULT_CATEGORY, searchQuery = "") {
    const query = searchQuery.trim().toLowerCase();

    let tables = TABLES;
    if (query.length >= 2) {
      tables = RulesReferenceIndex
        ? RulesReferenceIndex.search(query).map(id => TABLES.find(t => t.id === id)).filter(Boolean)
        : TABLES.filter(t =>
            t.title.toLowerCase().includes(query) ||
            t.searchTerms.some(term => term.includes(query))
          );
    } else {
      tables = TABLES.filter(t => t.category === activeCategory);
    }

    return {
      categories: CATEGORIES,
      activeCategory,
      searchQuery,
      tables,
      totalTables: TABLES.length,
    };
  }
}
