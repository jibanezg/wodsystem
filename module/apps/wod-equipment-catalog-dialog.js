import { CATALOGS, loadCatalog, groupCatalog } from "../items/equipment-catalog.js";

/**
 * WodEquipmentCatalogDialog — the sheet's "+" for weapons and armor: pick one from the M20
 * lists, or make a custom (blank) one. Old-style Dialog, like the sheet's other dialogs.
 */
export class WodEquipmentCatalogDialog {
  /**
   * @param {"weapon"|"armor"} kind
   * @returns {Promise<Object|"custom"|null>} a catalog entry, "custom" (blank item), or null (cancelled)
   */
  static async pick(kind = "weapon") {
    const def = CATALOGS[kind];
    const catalog = def ? await loadCatalog(kind) : [];
    // No catalog (public install without the M20 data): straight to a blank item, as before
    if (!catalog.length || typeof Dialog === "undefined") return "custom";
    const catalogSummary = def.summary;

    const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
    const listHtml = (query) => {
      const groups = groupCatalog(catalog, query);
      if (!groups.length) return `<p class="hint" style="padding:6px">Nothing matches.</p>`;
      return groups.map(g => `
        <div class="wod-wc-group">
          <div class="wod-wc-group-title" style="font-weight:bold; margin:6px 0 2px; opacity:0.85">${esc(g.group)}</div>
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
          <input type="text" class="wod-wc-search" placeholder="${esc(def.searchHint)}" style="flex:1" autofocus>
          <button type="button" class="wod-wc-custom" title="A blank ${kind} to fill in yourself (custom ${kind})" style="flex:0 0 auto; width:auto">
            <i class="fas fa-pen"></i> Custom
          </button>
        </div>
        <div class="wod-wc-list" style="max-height:55vh; overflow-y:auto">${listHtml("")}</div>
        <p class="hint" style="font-size:0.85em; opacity:0.8; margin:6px 0 0">Every stat can still be changed on the sheet after adding. Hover an entry for its notes.</p>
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
        title: def.title,
        content,
        buttons: {
          cancel: { icon: '<i class="fas fa-times"></i>', label: "Cancel", callback: () => finish(null) },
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
