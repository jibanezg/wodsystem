import { WodCombatManager } from "../wod-combat-manager.js";

/**
 * WodRoundReviewDialog — GM overview of all queued declarations before resolution.
 * STORY-063: Shows each declaration with attacker → target, pool, difficulty.
 * GM can adjust, remove, flag for pause, then click Resolve All.
 */
export class WodRoundReviewDialog {

  /** Prevent multiple simultaneous dialog instances. */
  static _isOpen = false;

  /**
   * Open the review dialog for the current combat.
   * @param {Combat} combat
   * @returns {Promise<{ resolved: boolean, adjustments: Map, pauseOn: Set }>}
   */
  static async open(combat) {
    if (WodRoundReviewDialog._isOpen) {
      return { resolved: false };
    }

    const queue = WodCombatManager.getActionQueue(combat);
    const defenseIntents = WodCombatManager.getDefenseIntents(combat);

    if (queue.length === 0) {
      ui.notifications?.info?.("No actions queued this round.");
      return { resolved: false };
    }

    WodRoundReviewDialog._isOpen = true;

    // Sort by initiative descending (resolution order)
    const sorted = [...queue].sort((a, b) => (b.initiative ?? 0) - (a.initiative ?? 0));

    // Build defense lookup
    const defenseMap = new Map();
    for (const d of defenseIntents) {
      defenseMap.set(d.combatantId, d);
    }

    // Headless mode (tests)
    if (typeof Dialog === "undefined") {
      return { resolved: true, adjustments: new Map(), pauseOn: new Set() };
    }

    return new Promise((resolve) => {
      let resolved = false;
      const adjustments = new Map(); // declarationId → { pool, difficulty }
      const pauseOn = new Set(); // declarationId set
      const removed = new Set(); // declarationId set

      const finish = async (doResolve) => {
        if (resolved) return;
        resolved = true;
        WodRoundReviewDialog._isOpen = false;
        try { dialog.close(); } catch (_) {}

        // Apply removals
        for (const id of removed) {
          await WodCombatManager.removeQueuedAction(combat, id);
        }

        resolve({ resolved: doResolve, adjustments, pauseOn });
      };

      // Build rows HTML
      const rowsHtml = sorted.map(decl => {
        let targetName = "—";
        try { targetName = combat.combatants?.get(decl.targetCombatantId)?.name ?? "—"; } catch { /* invalid id */ }
        const defense = defenseMap.get(decl.targetCombatantId);
        const defLabel = defense ? `${defense.defenseActionId} (${Number(defense.pool) || 0}d/${Number(defense.difficulty) || 6})` : "None";

        const poolVal = Number(typeof decl.allocatedPool === "number" ? decl.allocatedPool : decl.pool) || 0;
        const diffVal = Number(decl.difficulty) || 6;

        return `
          <div class="wod-rr-row" data-decl-id="${decl.id}">
            <div class="wod-rr-who">
              <strong>${decl.attackerName ?? "?"}</strong> → <strong>${targetName}</strong>
              <span class="wod-rr-action">${decl.maneuverLabel ?? decl.actionId}</span>
            </div>
            <div class="wod-rr-details">
              <label>Pool <input type="number" class="wod-rr-pool" value="${poolVal}"></label>
              <label>Diff <input type="number" class="wod-rr-diff" value="${diffVal}" min="3" max="10"></label>
              <span class="wod-rr-dmgtype">${decl.damageType ?? ""}</span>
            </div>
            <div class="wod-rr-defense">Defense: ${defLabel}</div>
            <div class="wod-rr-controls">
              <label class="wod-rr-pause-label"><input type="checkbox" class="wod-rr-pause"> Pause</label>
              <button class="wod-rr-remove">✕</button>
            </div>
          </div>`;
      }).join("");

      const content = `
        <div class="wod-palette wod-rr-container">
          <div class="wod-pal-header">
            <strong>Round ${combat.round ?? "?"}</strong>
            <span class="wod-badge wod-badge-active">${sorted.length} action${sorted.length !== 1 ? "s" : ""}</span>
          </div>
          <div class="wod-rr-rows">${rowsHtml}</div>
        </div>`;

      const dialog = new Dialog({
        title: `Round ${combat.round} — Review Declarations`,
        content,
        buttons: {
          resolve: {
            icon: '<i class="fas fa-play"></i>',
            label: "Resolve All",
            callback: () => finish(true),
          },
          cancel: {
            icon: '<i class="fas fa-times"></i>',
            label: "Cancel Round",
            callback: () => finish(false),
          },
        },
        close: () => { if (!resolved) { resolved = true; WodRoundReviewDialog._isOpen = false; resolve({ resolved: false }); } },
      }, {
        classes: ["wod", "round-review-dialog"],
        width: 500,
        height: "auto",
      });

      dialog.render(true);

      // Attach listeners after render
      const attachInterval = setInterval(() => {
        const el = dialog.element?.[0] ?? dialog.element;
        if (!el) return;
        clearInterval(attachInterval);

        // Pool/difficulty adjustments
        el.querySelectorAll(".wod-rr-row").forEach(row => {
          const declId = row.dataset.declId;

          row.querySelector(".wod-rr-pool")?.addEventListener("change", (e) => {
            const existing = adjustments.get(declId) ?? {};
            adjustments.set(declId, { ...existing, pool: parseInt(e.target.value) });
          });

          row.querySelector(".wod-rr-diff")?.addEventListener("change", (e) => {
            adjustments.set(declId, { ...(adjustments.get(declId) ?? {}), difficulty: parseInt(e.target.value) });
          });

          row.querySelector(".wod-rr-pause")?.addEventListener("change", (e) => {
            if (e.target.checked) pauseOn.add(declId);
            else pauseOn.delete(declId);
          });

          row.querySelector(".wod-rr-remove")?.addEventListener("click", () => {
            removed.add(declId);
            row.style.display = "none";
          });
        });
      }, 50);
    });
  }
}
