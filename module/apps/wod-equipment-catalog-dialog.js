import { CATALOGS, loadCatalog, groupCatalog } from "../items/equipment-catalog.js";
import { EquipmentLibrary } from "../items/equipment-library-service.js";
import { libraryPickEntries, libraryItemToActorData, libraryInfo, M20_SOURCE } from "../items/equipment-library.js";

/** Localized text, or the English fallback when en.json has none. */
const L = (key, fallback, data) => {
  const full = `WODSYSTEM.EquipmentCatalog.${key}`;
  const text = data ? game.i18n?.format?.(full, data) : game.i18n?.localize?.(full);
  return text && text !== full ? text : fallback;
};

/**
 * WodEquipmentCatalogDialog — the sheet's "+" for weapons, armor and gear: pick one from the
 * shared Equipment Library (STORY-13.5), or the local M20 lists when the library is empty, or make
 * a custom (blank) one. Old-style Dialog, like the sheet's other dialogs.
 */
export class WodEquipmentCatalogDialog {
  /**
   * The sheet's "+" (STORY-13.5): item data ready to create on the character.
   * Source: the library's items of that type. Until the GM has imported the M20 equipment into
   * the library, the local M20 list (datasource/) is offered alongside them (code review decision
   * 2026-12-11), so one custom library item never hides the book's.
   * @param {"weapon"|"armor"|"gear"} kind
   * @returns {Promise<Object|"custom"|null>} item data, "custom" (blank item) or null (cancelled)
   */
  static async pickItemData(kind = "weapon") {
    let library = [];
    try {
      library = await EquipmentLibrary.items();
    } catch (err) {
      console.warn("WoD | Equipment Library unavailable, using the M20 list", err);
    }
    const entries = libraryPickEntries(library, kind);
    const imported = library.some(i => libraryInfo(i?.flags ? i : i?.toObject?.()).source === M20_SOURCE);
    if (!imported) {
      const m20 = await loadCatalog(kind);
      entries.push(...m20.map(e => ({ ...e, id: `m20:${e.id ?? e.name}`, m20Entry: e })));
    }
    const pick = await WodEquipmentCatalogDialog.pick(kind, { entries });
    if (!pick || pick === "custom") return pick;
    return pick.m20Entry ? CATALOGS[kind].toItemData(pick.m20Entry) : libraryItemToActorData(pick.item);
  }

  /**
   * @param {"weapon"|"armor"|"gear"} kind
   * @param {{ entries?: Array }} [opts] — entries to offer instead of the M20 list (library)
   * @returns {Promise<Object|"custom"|null>} a catalog entry, "custom" (blank item), or null (cancelled)
   */
  static async pick(kind = "weapon", { entries = null } = {}) {
    const def = CATALOGS[kind];
    const catalog = entries ?? (def ? await loadCatalog(kind) : []);
    // No catalog (public install without the M20 data): straight to a blank item, as before
    if (!catalog.length || typeof Dialog === "undefined") return "custom";
    const catalogSummary = def.summary;

    const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
    const listHtml = (query) => {
      const groups = groupCatalog(catalog, query);
      if (!groups.length) return `<p class="hint" style="padding:6px">${esc(L("NothingMatches", "Nothing matches."))}</p>`;
      return groups.map(g => `
        <div class="wod-wc-group">
          <div class="wod-wc-group-title" style="font-weight:bold; margin:6px 0 2px; opacity:0.85">${esc(g.group === "Custom" ? L("Custom", "Custom") : g.group)}</div>
          ${g.entries.map(e => `
            <button type="button" class="wod-wc-entry" data-id="${esc(e.id)}"
                    title="${esc(e.system?.description ?? "")}"
                    style="display:flex; justify-content:space-between; gap:8px; width:100%; text-align:left; margin:1px 0; padding:2px 6px;">
              <span><strong>${esc(e.name)}</strong></span>
              <span style="opacity:0.8; font-size:0.9em; white-space:nowrap">${esc(catalogSummary(e))}</span>
            </button>`).join("")}
        </div>`).join("");
    };

    const content = `
      <div class="wod-equipment-catalog">
        <div style="display:flex; gap:6px; align-items:center; margin-bottom:6px">
          <input type="text" class="wod-wc-search" placeholder="${esc(L(`SearchHint.${kind}`, def.searchHint))}" style="flex:1" autofocus>
          <button type="button" class="wod-wc-custom" title="${esc(L(`CustomHint.${kind}`, `A blank ${kind} to fill in yourself (custom ${kind})`))}" style="flex:0 0 auto; width:auto">
            <i class="fas fa-pen"></i> ${esc(L("Custom", "Custom"))}
          </button>
        </div>
        <div class="wod-wc-list" style="max-height:55vh; overflow-y:auto">${listHtml("")}</div>
        <p class="hint" style="font-size:0.85em; opacity:0.8; margin:6px 0 0">${esc(L("Hint", "Every stat can still be changed on the sheet after adding. Hover an entry for its notes."))}</p>
      </div>`;

    return new Promise((resolve) => {
      let done = false;
      const finish = (value) => {
        if (done) return;
        done = true;
        resolve(value);
        try { dialog.close(); } catch { /* already closing */ }
      };
      const dialog = new Dialog({
        title: L(`Title.${kind}`, def.title),
        content,
        buttons: {
          cancel: { icon: '<i class="fas fa-times"></i>', label: L("Cancel", "Cancel"), callback: () => finish(null) },
        },
        default: "cancel",
        render: (html) => {
          let root = html?.[0] ?? html;
          if (root?.jquery) root = root[0];
          const list = root.querySelector(".wod-wc-list");
          const search = root.querySelector(".wod-wc-search");
          // Delegated: the list is re-rendered on every keystroke
          list.addEventListener("click", (e) => {
            const btn = e.target.closest(".wod-wc-entry");
            if (!btn) return;
            const entry = catalog.find(w => w.id === btn.dataset.id);
            if (entry) finish(entry);
          });
          search.addEventListener("input", () => { list.innerHTML = listHtml(search.value); });
          // Enter in the search box picks the only / first match
          search.addEventListener("keydown", (e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            e.stopPropagation();
            const first = groupCatalog(catalog, search.value)[0]?.entries?.[0];
            if (first) finish(first);
          });
          root.querySelector(".wod-wc-custom").addEventListener("click", () => finish("custom"));
          setTimeout(() => search.focus(), 50);
        },
        close: () => finish(null),
      }, { classes: ["wod", "equipment-catalog-dialog"], width: 520, height: "auto" });
      dialog.render(true);
    });
  }
}
