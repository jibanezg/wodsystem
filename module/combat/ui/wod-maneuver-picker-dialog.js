import { ManeuverRegistry, registerManeuvers } from "../domain/maneuver-registry.js";
import { CombatSnapshot } from "../combat-snapshot.js";
import { detectSpecialtyFromPool } from "../domain/specialty-detector.js";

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
    if (dialogData.rows.length === 1 && !dialogData.rows[0].unavailable) {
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
        // Only a row offered here can be picked, and not a greyed-out one (Full Auto without
        // AUTO ticked...). Enter re-picks the last maneuver used — possibly from another
        // attack type or weapon, so it must be checked too.
        if (maneuverId) {
          const row = dialogData.rows.find(r => r.id === maneuverId);
          if (!row || row.unavailable) return;
        }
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
      const rowsHtml = dialogData.rows.map(row => {
        const desc = row.description || "";
        const dmgLabel = row.damagePool ? `${row.damagePool} ${row.damageType} damage` : "No damage";
        const tooltipContent = desc
          ? `<div class="wod-mnv-tip"><div class="wod-mnv-tip-title">${row.label}</div><div class="wod-mnv-tip-desc">${desc}</div><div class="wod-mnv-tip-stats">${row.pool} dice · diff ${row.difficulty} · ${dmgLabel}</div></div>`
          : "";
        const infoBtn = desc
          ? `<span class="wod-mnv-info" data-maneuver-tip="${tooltipContent.replace(/"/g, '&quot;')}"><i class="fas fa-info-circle"></i></span>`
          : "";
        return `
        <div class="wod-mnv-row">
          <button class="wod-btn ${row.isLastUsed ? "wod-btn-last" : ""}"
                  data-maneuver-id="${row.id}" data-index="${row.index}"
                  ${row.unavailable ? `disabled title="${row.unavailable.replace(/"/g, "&quot;")}" style="opacity:0.45; cursor:not-allowed;"` : ""}>
            <span class="wod-btn-label">${row.isFavorite ? "★ " : ""}<strong>${row.label}</strong></span>
            <span class="wod-btn-dice">${row.unavailable ? String(row.unavailable).replace(/&/g, "&amp;").replace(/</g, "&lt;") : `${row.hasSpecialty ? "★ " : ""}${row.pool} dice, diff ${row.difficulty}${row.damagePool ? ` · ${row.damagePool} ${row.damageType} dmg` : ""}`}</span>
          </button>${infoBtn}
        </div>`;
      }).join("");

      const tooltipStyles = `
        <style>
          .wod-mnv-row { display: flex; align-items: stretch; gap: 4px; margin-bottom: 2px; }
          .wod-mnv-row .wod-btn { flex: 1; }
          .wod-mnv-info {
            display: flex; align-items: center; justify-content: center;
            width: 28px; cursor: help; color: var(--wod-accent, #b8860b);
            font-size: 0.9em; opacity: 0.7; position: relative;
          }
          .wod-mnv-info:hover { opacity: 1; }
          .wod-mnv-popup {
            position: fixed; z-index: 10000; pointer-events: none;
            background: #1a1a2e; color: #e0d6c8; border: 1px solid #b8860b;
            border-radius: 6px; padding: 10px 14px; max-width: 320px; min-width: 200px;
            box-shadow: 0 6px 20px rgba(0,0,0,0.7); font-size: 0.85em; line-height: 1.5;
          }
          .wod-mnv-tip-title { font-weight: bold; color: #b8860b; margin-bottom: 4px; font-size: 1.05em; }
          .wod-mnv-tip-desc { margin-bottom: 6px; }
          .wod-mnv-tip-stats { font-size: 0.85em; opacity: 0.75; border-top: 1px solid rgba(184,134,11,0.3); padding-top: 4px; }
        </style>`;

      const content = `
        ${tooltipStyles}
        <div class="wod-palette" style="max-height:60vh; overflow-y:auto;">
          <div class="wod-group">
            <span class="wod-group-title">Select Maneuver <small>Click or press 1–${dialogData.rows.length} · Enter = last used</small></span>
            ${rowsHtml}
          </div>
        </div>
        <div class="wod-mnv-popup" style="display:none;"></div>`;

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
        let el = dialog.element?.[0] ?? dialog.element;
        // Foundry v13: dialog.element may be a jQuery object — ensure we get the raw DOM element
        if (el?.jquery) el = el[0];
        if (!el || typeof el.addEventListener !== "function") return;
        clearInterval(attachInterval);

        // Click delegation on dialog root — handles clicks on buttons or their child spans
        el.addEventListener("click", (e) => {
          const btn = e.target.closest(".wod-btn[data-maneuver-id]");
          if (btn && !btn.disabled) finish(btn.dataset.maneuverId);
        });

        // Info icon hover tooltips
        const popup = el.querySelector(".wod-mnv-popup");
        if (popup) {
          el.querySelectorAll(".wod-mnv-info").forEach(icon => {
            icon.addEventListener("mouseenter", (e) => {
              const html = icon.dataset.maneuverTip;
              if (!html) return;
              popup.innerHTML = html;
              popup.style.display = "block";
              const rect = icon.getBoundingClientRect();
              popup.style.left = `${rect.right + 8}px`;
              popup.style.top = `${rect.top - 10}px`;
            });
            icon.addEventListener("mouseleave", () => {
              popup.style.display = "none";
            });
          });
        }

        // Keyboard shortcuts
        const keyHandler = (e) => {
          const num = parseInt(e.key);
          if (num >= 1 && num <= dialogData.rows.length) {
            e.preventDefault();
            if (!dialogData.rows[num - 1].unavailable) finish(dialogData.rows[num - 1].id);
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
      const poolAbilities = config?.poolAbilities ?? [];
      const specialtyResult = detectSpecialtyFromPool(snapshot, poolAbilities);
      return {
        index: idx + 1,
        id: def.id,
        label: def.label,
        group: def.group,
        // Dice actually rolled: the roll applies the wound penalty (compute() returns the base pool)
        pool: Math.max(0, (config?.pool ?? 0) + (config?.woundPenalty ?? 0)),
        difficulty: config?.difficulty ?? 6,
        damagePool: config?.damagePool ?? 0,
        damageType: config?.damageType ?? "B",
        specialEffects: config?.specialEffects ?? [],
        twoAction: config?.twoAction ?? false,
        isFavorite: favorites.includes(def.id),
        isLastUsed: def.id === lastUsed,
        description: def.description ?? "",
        unavailable: config?.unavailable ?? null,
        hasSpecialty: specialtyResult.specialty,
        specialtyText: specialtyResult.specialtyText ?? "",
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
