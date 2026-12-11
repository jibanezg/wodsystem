/**
 * WodDefenseTargetDialog — Resolution-time defense target selection.
 * STORY-062: CENTER SCREEN, LARGE, UNMISSABLE.
 *
 * During round resolution, when an attack targets a defender who declared
 * a defense intent, this dialog prompts: "Defend against this attack?"
 *
 * Shows:
 *  - Attacker name + attack type (narrative only — no pools/dice)
 *  - Defender's declared defense type + their own pool
 *  - If attacker has higher init: abort warning + WP cost choice
 *  - "Don't defend" option
 */
export class WodDefenseTargetDialog {

  /**
   * Prompt the defender (or GM) to confirm defense against a specific attacker.
   *
   * @param {Object} options
   * @param {string} options.defenderName — defender's name
   * @param {string} options.attackerName — attacker's name
   * @param {string} options.attackType — "melee", "ranged", etc. (narrative only)
   * @param {string} options.defenseActionId — declared defense type ("dodge", "block", etc.)
   * @param {number} options.defensePool — defender's computed pool
   * @param {number} options.defenseDifficulty — defense difficulty
   * @param {boolean} options.requiresAbort — true if attacker has higher initiative
   * @param {number} options.defenderWillpower — current WP (for abort cost check)
   * @param {number} [options.timeout=30] — seconds before auto-decline
   * @returns {Promise<DefenseTargetResult>}
   *   { defend: boolean, spendWillpower: boolean, rollWillpower: boolean, pool, difficulty }
   */
  static async prompt(options) {
    const {
      defenderName, attackerName, attackType,
      defenseActionId, defensePool, defenseDifficulty,
      requiresAbort, defenderWillpower,
      defenseOptions = null, abortedActionLabel = null,
      timeout = 30,
    } = options;
    const esc = (v) => foundry.utils.escapeHTML?.(String(v ?? "")) ?? String(v ?? "");

    // Headless / test mode
    if (typeof Dialog === "undefined") {
      return { defend: false, spendWillpower: false, rollWillpower: false };
    }

    const narrativeMap = {
      melee: "melee attack",
      ranged: "ranged attack",
      spirit: "spirit attack",
      magick: "magickal effect",
    };
    const attackDesc = narrativeMap[attackType] ?? "attack";
    const defenseLabel = defenseActionId?.replace("-", " ") ?? "defense";

    return new Promise((resolve) => {
      let resolved = false;
      let timer = null;
      let countdown = timeout;

      const finish = (result) => {
        if (resolved) return;
        resolved = true;
        if (timer) clearInterval(timer);
        try { dialog.close(); } catch (_) { /* already closed */ }
        resolve(result);
      };

      // Build abort section HTML
      let abortHtml = "";
      if (requiresAbort) {
        const canSpend = defenderWillpower > 0;
        // R28: choose the defense to switch to (Dodge / Block / Parry) and give up the declared action
        const choiceHtml = Array.isArray(defenseOptions) && defenseOptions.length > 0
          ? `<label class="wod-dtt-choice-label">Defend with
              <select class="wod-dtt-choice">${defenseOptions.map(o =>
                `<option value="${esc(o.id)}">${esc(o.label)} (${Number(o.pool) || 0}d / ${Number(o.difficulty) || 6})</option>`).join("")}
              </select></label>`
          : "";
        const giveUp = abortedActionLabel ? ` your declared <strong>${esc(abortedActionLabel)}</strong>` : " your declared action";
        abortHtml = `
          <div class="wod-dtt-abort">
            <p class="wod-dtt-abort-warn">This attack comes before your turn. Abort${giveUp} to defend?</p>
            ${choiceHtml}
            <div class="wod-dtt-abort-btns">
              <button class="wod-dtt-btn wod-dtt-spend" ${canSpend ? "" : "disabled"}>
                Spend 1 Willpower${canSpend ? "" : " (none left)"}
              </button>
              <button class="wod-dtt-btn wod-dtt-roll">
                Roll Willpower (diff 6)
              </button>
            </div>
          </div>`;
      }

      const content = `
        <div class="wod-defense-target-dialog">
          <div class="wod-dtt-header">
            <span class="wod-dtt-attacker">${attackerName}</span>
            <span class="wod-dtt-vs">targets you with</span>
            <span class="wod-dtt-type">${attackDesc}</span>
          </div>

          ${requiresAbort && defenseOptions ? "" : `<div class="wod-dtt-defense">
            <p>Your declared defense: <strong>${defenseLabel}</strong> (${defensePool}d / ${defenseDifficulty})</p>
          </div>`}

          ${requiresAbort ? abortHtml : `
            <button class="wod-dtt-btn wod-dtt-defend-btn">
              ${defenseLabel.charAt(0).toUpperCase() + defenseLabel.slice(1)} this attack
            </button>
          `}

          <button class="wod-dtt-btn wod-dtt-decline">${requiresAbort ? "Keep my action" : "Don't defend"}</button>

          <div class="wod-dtt-timer">${countdown}s</div>
        </div>`;

      const dialog = new Dialog({
        title: `${defenderName} — Defend?`,
        content,
        buttons: {},
        close: () => finish({ defend: false, spendWillpower: false, rollWillpower: false }),
      }, {
        classes: ["wod", "wod-defense-target-overlay"],
        width: 400,
        height: "auto",
      });

      dialog.render(true);

      // Attach listeners after render
      const attachInterval = setInterval(() => {
        const el = dialog.element?.[0] ?? dialog.element;
        if (!el) return;
        clearInterval(attachInterval);

        // Free defense (no abort needed)
        el.querySelector(".wod-dtt-defend-btn")?.addEventListener("click", () => {
          finish({ defend: true, spendWillpower: false, rollWillpower: false, pool: defensePool, difficulty: defenseDifficulty });
        });

        const chosenDefense = () => el.querySelector(".wod-dtt-choice")?.value ?? defenseActionId;

        // Abort: spend WP
        el.querySelector(".wod-dtt-spend")?.addEventListener("click", () => {
          finish({ defend: true, spendWillpower: true, rollWillpower: false, defenseActionId: chosenDefense(), pool: defensePool, difficulty: defenseDifficulty });
        });

        // Abort: roll WP
        el.querySelector(".wod-dtt-roll")?.addEventListener("click", () => {
          finish({ defend: true, spendWillpower: false, rollWillpower: true, defenseActionId: chosenDefense(), pool: defensePool, difficulty: defenseDifficulty });
        });

        // Decline
        el.querySelector(".wod-dtt-decline")?.addEventListener("click", () => {
          finish({ defend: false, spendWillpower: false, rollWillpower: false });
        });

        // Timer
        const timerEl = el.querySelector(".wod-dtt-timer");
        timer = setInterval(() => {
          countdown--;
          if (timerEl) timerEl.textContent = `${countdown}s`;
          if (countdown <= 0) {
            finish({ defend: false, spendWillpower: false, rollWillpower: false });
          }
        }, 1000);
      }, 50);
    });
  }
}
