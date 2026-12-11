import { getVetoableItems } from "./veto-field-config.js";

/**
 * WodVetoDetailDialog — Granular veto modal for a single declaration's sub-effects.
 * STORY 9-5: Shows all Tier 3 fields with toggles. GM can veto individual sub-items.
 * Data-driven: new Tier 3 fields appear automatically via VETO_FIELD_CONFIG.
 */
export class WodVetoDetailDialog {

  /**
   * Open the veto detail dialog for a single declaration.
   * @param {Object} declaration — the ActionDeclaration object
   * @param {Set<string>} currentVetoes — already-vetoed field keys for this declaration
   * @returns {Promise<Set<string>>} — updated set of vetoed field keys
   */
  static async open(declaration, currentVetoes = new Set()) {
    const items = getVetoableItems(declaration);

    if (items.length === 0) {
      ui.notifications?.info?.("This action has no veto-able sub-effects.");
      return currentVetoes;
    }

    // Headless mode (tests)
    if (typeof Dialog === "undefined") {
      return currentVetoes;
    }

    return new Promise((resolve) => {
      const vetoed = new Set(currentVetoes);

      const itemsHtml = items.map(item => {
        const isVetoed = vetoed.has(item.key);
        return `
          <div class="wod-veto-item" data-field-key="${item.key}">
            <label class="wod-veto-toggle">
              <input type="checkbox" class="wod-veto-check" ${isVetoed ? "" : "checked"}>
              <span class="wod-veto-label">${item.label}</span>
            </label>
            <span class="wod-veto-summary">${item.summary}</span>
          </div>`;
      }).join("");

      const attackerName = declaration.attackerName ?? "?";
      const maneuverLabel = declaration.maneuverLabel ?? declaration.actionId ?? "?";

      const content = `
        <div class="wod-palette wod-veto-container">
          <div class="wod-pal-header">
            <strong>${attackerName}</strong> — <span class="wod-rr-action">${maneuverLabel}</span>
          </div>
          <p class="wod-veto-hint">Uncheck items to veto them. Vetoed items will be skipped during resolution.</p>
          <div class="wod-veto-items">${itemsHtml}</div>
        </div>`;

      const dialog = new Dialog({
        title: `Veto Detail — ${maneuverLabel}`,
        content,
        buttons: {
          confirm: {
            icon: '<i class="fas fa-check"></i>',
            label: "Confirm",
            callback: (html) => {
              const el = html[0] ?? html;
              el.querySelectorAll(".wod-veto-item").forEach(row => {
                const key = row.dataset.fieldKey;
                const checked = row.querySelector(".wod-veto-check")?.checked;
                if (checked) {
                  vetoed.delete(key);
                } else {
                  vetoed.add(key);
                }
              });
              resolve(vetoed);
            },
          },
          cancel: {
            icon: '<i class="fas fa-times"></i>',
            label: "Cancel",
            callback: () => resolve(currentVetoes),
          },
        },
        close: () => resolve(currentVetoes),
      }, {
        classes: ["wod", "veto-detail-dialog"],
        width: 400,
        height: "auto",
      });

      dialog.render(true);
    });
  }
}
