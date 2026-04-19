import { ManeuverRegistry, registerManeuvers } from "../domain/maneuver-registry.js";
import { CombatSnapshot } from "../combat-snapshot.js";

/**
 * WodManeuverPickerDialog — Maneuver selection UI for attack-cqc and attack-melee.
 * STORY-038 / STORY-068: Opens when player clicks an attack button. Returns ManeuverConfig or null.
 *
 * Speed: single-click confirms, keyboard 1-9 and Enter, last-used memory.
 */
export class WodManeuverPickerDialog {
  static getRegistry() {
    // Use the global registry (registered in wodsystem.js init hook) — same instance
    // that resolveAction uses, ensuring gate checks are consistent.
    // Fallback to a fresh registry if global not yet available (shouldn't happen in production).
    if (game.wod?.maneuvers) return game.wod.maneuvers;
    const r = new ManeuverRegistry();
    registerManeuvers(r);
    return r;
  }

  /**
   * Prompt the player to pick a maneuver.
   * @param {Actor} actor
   * @param {string} actionId — "attack-cqc" or "attack-melee"
   * @param {Object} [context={}]
   * @returns {Promise<ManeuverConfig|null>} — selected maneuver config, or null if cancelled
   */
  static async prompt(actor, actionId, context = {}) {
    const registry = WodManeuverPickerDialog.getRegistry();
    const snapshot = CombatSnapshot.from(actor);

    // Diagnostic: log snapshot abilities AND raw actor abilities to debug gate failures
    const rawAbilities = actor.system?.abilities ?? {};
    const snapshotAbilities = snapshot.system?.abilities ?? {};
    const allAvailable = registry.getAvailable(actionId, snapshot, context);
    game.wod?.trace?.log?.("state", "maneuver-picker-debug", {
      actorName: actor.name, actionId,
      rawAbilityKeys: Object.keys(rawAbilities),
      rawSkills: rawAbilities.skills ? Object.keys(rawAbilities.skills) : "no skills key",
      rawMartialArts: rawAbilities.skills?.["Martial Arts"] ?? rawAbilities["Martial Arts"] ?? rawAbilities["martial arts"] ?? "NOT FOUND",
      snapshotMartialArts: snapshotAbilities["martial arts"] ?? snapshotAbilities.martialarts ?? snapshotAbilities["Martial Arts"] ?? "NOT FOUND",
      snapshotAbilityKeys: Object.keys(snapshotAbilities),
      availableManeuvers: allAvailable.map(m => m.id),
      availableCount: allAvailable.length,
      registrySize: registry.size,
    });

    const dialogData = WodManeuverPickerDialog.buildDialogData(actor, actionId, registry, snapshot, context);

    // If only one maneuver available (e.g., just Punch), auto-select it
    if (dialogData.rows.length === 1) {
      const config = registry.compute(dialogData.rows[0].id, snapshot, context);
      await WodManeuverPickerDialog.#rememberLastUsed(actor, dialogData.rows[0].id);
      return config;
    }

    // If no maneuvers available, return null
    if (dialogData.rows.length === 0) return null;

    // Headless / test mode
    if (typeof Dialog === "undefined") return null;

    return new Promise((resolve) => {
      let resolved = false;

      const finish = async (maneuverId) => {
        if (resolved) return;
        resolved = true;
        try { dialog.close(); } catch { /* already closed */ }
        if (!maneuverId) {
          resolve(null);
          return;
        }
        const config = registry.compute(maneuverId, snapshot, context);
        await WodManeuverPickerDialog.#rememberLastUsed(actor, maneuverId);
        resolve(config);
      };

      // Build HTML using the same .wod-btn pattern as the action palette (ADR-025)
      const rowsHtml = dialogData.rows.map(row => `
        <button class="wod-btn ${row.isLastUsed ? "wod-btn-last" : ""}"
                data-maneuver-id="${row.id}" data-index="${row.index}" title="${row.description || ""}">
          <span class="wod-btn-label">${row.isFavorite ? "★ " : ""}<strong>${row.label}</strong></span>
          <span class="wod-btn-dice">${row.pool} dice, diff ${row.difficulty}${row.damagePool ? ` · ${row.damagePool} ${row.damageType} dmg` : ""}</span>
        </button>`).join("");

      const content = `
        <div class="wod-palette" style="max-height:60vh; overflow-y:auto;">
          <div class="wod-group">
            <span class="wod-group-title">Select Maneuver <small>Click or press 1–${dialogData.rows.length} · Enter = last used</small></span>
            ${rowsHtml}
          </div>
        </div>`;

      const dialog = new Dialog({
        title: `${dialogData.actorName} — Select Maneuver`,
        content,
        buttons: {
          cancel: {
            icon: '<i class="fas fa-times"></i>',
            label: "Cancel",
            callback: () => finish(null),
          },
        },
        close: () => finish(null),
      }, {
        classes: ["wod", "maneuver-picker"],
        width: 380,
        height: "auto",
      });

      dialog.render(true);

      // Attach click + keyboard handlers after render (use event delegation for robustness)
      const attachInterval = setInterval(() => {
        const el = dialog.element?.[0] ?? dialog.element;
        if (!el) return;
        clearInterval(attachInterval);

        // Click delegation on dialog root — handles clicks on buttons or their child spans
        el.addEventListener("click", (e) => {
          const btn = e.target.closest(".wod-btn[data-maneuver-id]");
          if (btn) finish(btn.dataset.maneuverId);
        });

        // Keyboard shortcuts
        const keyHandler = (e) => {
          const num = parseInt(e.key);
          if (num >= 1 && num <= dialogData.rows.length) {
            e.preventDefault();
            finish(dialogData.rows[num - 1].id);
          } else if (e.key === "Enter" && dialogData.lastUsed) {
            e.preventDefault();
            finish(dialogData.lastUsed);
          } else if (e.key === "Escape") {
            finish(null);
          }
        };
        document.addEventListener("keydown", keyHandler);

        const origClose = dialog.close.bind(dialog);
        dialog.close = (...args) => {
          document.removeEventListener("keydown", keyHandler);
          return origClose(...args);
        };
      }, 50);
    });
  }

  /**
   * Build the data model for the maneuver picker.
   */
  static buildDialogData(actor, actionId, registry, snapshot, context = {}) {
    const available = registry.getAvailable(actionId, snapshot, context);

    const favorites = actor?.flags?.wodsystem?.favoriteManeuvers ?? [];
    const lastUsed = actor?.flags?.wodsystem?.lastManeuver ?? null;

    available.sort((a, b) => {
      const aFav = favorites.includes(a.id) ? 0 : 1;
      const bFav = favorites.includes(b.id) ? 0 : 1;
      if (aFav !== bFav) return aFav - bFav;
      return a.label.localeCompare(b.label);
    });

    const rows = available.map((def, idx) => {
      const config = registry.compute(def.id, snapshot, context);
      return {
        index: idx + 1,
        id: def.id,
        label: def.label,
        group: def.group,
        pool: config?.pool ?? 0,
        difficulty: config?.difficulty ?? 6,
        damagePool: config?.damagePool ?? 0,
        damageType: config?.damageType ?? "B",
        specialEffects: config?.specialEffects ?? [],
        twoAction: config?.twoAction ?? false,
        isFavorite: favorites.includes(def.id),
        isLastUsed: def.id === lastUsed,
        description: def.description ?? "",
      };
    });

    return { actionId, actorName: actor?.name ?? "Actor", rows, lastUsed };
  }

  /** Remember last-used maneuver on the actor. */
  static async #rememberLastUsed(actor, maneuverId) {
    try {
      await actor?.setFlag?.("wodsystem", "lastManeuver", maneuverId);
    } catch { /* player might not own actor */ }
  }
}
