import { CombatSnapshot } from "../combat-snapshot.js";

/**
 * WodDefenseDialog — Defense declaration UI.
 * Shows the defender available defense actions with computed pools.
 * Returns a DefenseDeclaration { actionId, pool, difficulty }.
 *
 * Narrative display only — attacker's pool/difficulty/damage NOT shown (anti-metagaming).
 * Single-click confirms. Keyboard shortcuts: D=Dodge, B=Block, P=Parry, N=No Defense.
 *
 * STORY-041 / STORY-059: Real Foundry Dialog implementation.
 */
export class WodDefenseDialog {
  /** Keyboard shortcut map. */
  static SHORTCUTS = {
    d: "dodge",
    b: "block",
    p: "parry",
    n: null, // No Defense
  };

  /** Attack type → narrative description (no mechanical details). */
  static ATTACK_NARRATIVES = {
    melee: "closes in for a hand-to-hand attack",
    ranged: "takes aim from a distance",
    spirit: "lashes out with ephemeral force",
    magick: "channels a magickal Effect",
  };

  /**
   * Prompt the defender for a defense declaration.
   * Opens a Foundry Dialog for the GM to choose a defense on behalf of the target.
   *
   * @param {Actor} target — defending actor
   * @param {Object} attackContext — { attackerName, attackType }
   * @param {string[]} validDefenses — defense action IDs from ActionValidator
   * @param {Object} [options={}] — { timeout, snapshot }
   * @returns {Promise<DefenseDeclaration|null>}
   */
  static async prompt(target, attackContext, validDefenses, options = {}) {
    const snapshot = options.snapshot ?? CombatSnapshot.from(target);
    const defenseOptions = WodDefenseDialog.buildDefenseOptions(snapshot, validDefenses);

    const narrative = WodDefenseDialog.ATTACK_NARRATIVES[attackContext.attackType] ?? "attacks";
    const attackDescription = `${attackContext.attackerName} ${narrative}`;
    const timeout = options.timeout ?? 30;

    // In headless/test mode (no Dialog global): return no defense
    if (typeof Dialog === "undefined") {
      return WodDefenseDialog.noDefense();
    }

    return new Promise((resolve) => {
      let resolved = false;
      let timer = null;
      let countdown = timeout;

      const finish = (declaration) => {
        if (resolved) return;
        resolved = true;
        if (timer) clearInterval(timer);
        dialog.close();
        resolve(declaration);
      };

      // Build HTML content
      const optionsHtml = defenseOptions.map(opt => {
        const disabled = opt.pool <= 0 ? "disabled" : "";
        const shortcut = Object.entries(WodDefenseDialog.SHORTCUTS).find(([, v]) => v === opt.actionId)?.[0] ?? "";
        return `<button class="wod-def-btn" data-defense-id="${opt.actionId}" ${disabled}>
          <span class="wod-def-label">${opt.label}</span>
          <span class="wod-def-pool">${opt.pool}d / ${opt.difficulty}</span>
          ${shortcut ? `<span class="wod-def-key">[${shortcut.toUpperCase()}]</span>` : ""}
        </button>`;
      }).join("");

      const content = `
        <div class="wod-defense-dialog">
          <div class="wod-def-narrative">
            <p>${attackDescription}…</p>
            <small>Choose ${target.name}'s defense.</small>
          </div>
          <div class="wod-def-options">
            ${optionsHtml}
            <button class="wod-def-btn wod-def-none" data-defense-id="null">
              <span class="wod-def-label">No Defense</span>
              <span class="wod-def-key">[N]</span>
            </button>
          </div>
          <div class="wod-def-footer">
            <span class="wod-def-timer">${countdown}s</span>
          </div>
        </div>`;

      const dialog = new Dialog({
        title: `Defense: ${target.name}`,
        content,
        buttons: {},
        close: () => finish(WodDefenseDialog.noDefense()),
      }, {
        classes: ["wod", "defense-dialog"],
        width: 320,
        height: "auto",
      });

      // Render then attach listeners
      dialog.render(true);

      // Wait for dialog element to exist, then attach
      const attachInterval = setInterval(() => {
        const el = dialog.element?.[0] ?? dialog.element;
        if (!el) return;
        clearInterval(attachInterval);

        // Click handlers
        el.querySelectorAll(".wod-def-btn").forEach(btn => {
          btn.addEventListener("click", () => {
            const defId = btn.dataset.defenseId;
            if (defId === "null" || !defId) {
              finish(WodDefenseDialog.noDefense());
            } else {
              const opt = defenseOptions.find(o => o.actionId === defId);
              if (opt) finish(WodDefenseDialog.selectDefense(opt));
            }
          });
        });

        // Keyboard shortcuts
        const keyHandler = (e) => {
          const key = e.key?.toLowerCase();
          if (key in WodDefenseDialog.SHORTCUTS) {
            e.preventDefault();
            const defId = WodDefenseDialog.SHORTCUTS[key];
            if (defId === null) {
              finish(WodDefenseDialog.noDefense());
            } else {
              const opt = defenseOptions.find(o => o.actionId === defId);
              if (opt && opt.pool > 0) finish(WodDefenseDialog.selectDefense(opt));
            }
          }
        };
        document.addEventListener("keydown", keyHandler);

        // Countdown timer
        const timerEl = el.querySelector(".wod-def-timer");
        timer = setInterval(() => {
          countdown--;
          if (timerEl) timerEl.textContent = `${countdown}s`;
          if (countdown <= 0) {
            document.removeEventListener("keydown", keyHandler);
            finish(WodDefenseDialog.noDefense());
          }
        }, 1000);

        // Cleanup keyboard handler when dialog closes
        const origClose = dialog.close.bind(dialog);
        dialog.close = (...args) => {
          document.removeEventListener("keydown", keyHandler);
          return origClose(...args);
        };
      }, 50);
    });
  }

  /**
   * Build defense option descriptors with computed pools.
   * STORY-077: Sources from ManeuverRegistry when available, falls back to hardcoded for tests.
   */
  static buildDefenseOptions(snapshot, validDefenses) {
    const registry = game.wod?.maneuvers;
    const penalty = snapshot.system?.health?.derived?.currentPenalty
      ?? snapshot.system?.miscellaneous?.health?.derived?.currentPenalty ?? 0;

    // Use ManeuverRegistry if available (production path)
    if (registry) {
      const available = registry.getAvailable("defense", snapshot);
      return available
        .filter(def => def.defenseType !== "cover") // Cover is proactive, not shown in defense dialog
        .map(def => {
          const config = registry.compute(def.id, snapshot);
          return {
            actionId: def.id,
            maneuverId: def.id,
            pool: config.pool,
            basePool: config.pool - penalty,
            penalty,
            label: def.label,
            difficulty: config.difficulty,
            defenseType: config.defenseType,
            isDesperateDefense: config.isDesperateDefense || false,
          };
        });
    }

    // Fallback: hardcoded pools for tests without ManeuverRegistry
    const dex = snapshot.system?.attributes?.dexterity ?? 0;
    const athletics = snapshot.system?.abilities?.athletics ?? 0;
    const brawl = snapshot.system?.abilities?.brawl ?? 0;
    const melee = snapshot.system?.abilities?.melee ?? 0;
    const arete = snapshot.capabilities?.aretePool ?? snapshot.system?.arete ?? 0;

    const poolMap = {
      "dodge": { pool: dex + athletics, label: "Dodge (Dex + Athletics)", difficulty: 6, defenseType: "dodge" },
      "block": { pool: dex + brawl, label: "Block (Dex + Brawl)", difficulty: 6, defenseType: "block" },
      "parry": { pool: dex + melee, label: "Parry (Dex + Melee)", difficulty: 6, defenseType: "parry" },
      "desperate-defense": { pool: dex + Math.max(athletics, brawl), label: "Desperate Defense", difficulty: 6, defenseType: "desperate-defense" },
      "countermagick": { pool: arete, label: "Countermagick (Arete)", difficulty: 7, defenseType: "countermagick" },
    };

    return validDefenses
      .filter(id => poolMap[id])
      .map(id => {
        const info = poolMap[id];
        const finalPool = Math.max(0, info.pool + penalty);
        return {
          actionId: id,
          maneuverId: id,
          pool: finalPool,
          basePool: info.pool,
          penalty,
          label: info.label,
          difficulty: info.difficulty,
          defenseType: info.defenseType,
        };
      });
  }

  /** No Defense — used when defender declines, times out, or dismisses. */
  static noDefense() {
    return { actionId: null, pool: 0, difficulty: 0 };
  }

  /** Build a DefenseDeclaration from a chosen option. */
  static selectDefense(option) {
    return {
      actionId: option.actionId,
      pool: option.pool,
      difficulty: option.difficulty,
    };
  }
}
