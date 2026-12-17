import { WodCombatManager } from "./wod-combat-manager.js";

/**
 * WodCombatTracker — Extends Foundry v13 CombatTracker.
 * STORY-040b / STORY-065: Native tracker + round resolution controls + palette toggle.
 * Injects WoD settings into Foundry's existing Encounter Tracker Settings dialog.
 */
export class WodCombatTracker extends CombatTracker {

  /**
   * STORY-14.2 (GM Disguise): a disguised ally is listed with the monster's name and picture, and
   * without their resource, for players who see the disguise.
   * @inheritDoc
   */
  async _prepareTurnContext(combat, combatant, index) {
    const turn = await super._prepareTurnContext(combat, combatant, index);
    return WodCombatTracker.disguiseTurn(turn, combatant);
  }

  /** The tracker row as the current user sees it (pure on its inputs, for tests). */
  static disguiseTurn(turn, combatant, view = game.wod?.disguise?.viewOf) {
    const token = combatant?.token;
    const v = token && view ? view(token) : null;
    if (!v?.disguised) return turn;
    return { ...turn, name: v.name, img: v.img, resource: null, isOwner: false };
  }

  /** @inheritDoc */
  async _onRender(context, options) {
    await super._onRender(context, options);

    const el = this.element;
    if (!el) return;

    // Remove stale custom buttons
    el.querySelectorAll(".wod-resolve-round-btn, .wod-show-palette-btn").forEach(b => b.remove());

    const combat = this.viewed;
    if (!combat?.started) return;

    const footer = el.querySelector(".combat-controls") ?? el.querySelector("nav");
    if (!footer) return;

    // "Show Action Palette" button — for all users when palette is closed
    const palette = game.wod?.actionPalette;
    if (palette && !palette.rendered) {
      const paletteBtn = document.createElement("button");
      paletteBtn.className = "wod-show-palette-btn";
      paletteBtn.type = "button";
      paletteBtn.textContent = "Show Action Palette";
      paletteBtn.addEventListener("click", () => (palette.constructor.show ? palette.constructor.show() : palette.open()));
      footer.parentNode.insertBefore(paletteBtn, footer);
    }

    // "Resolve Round" button — GM only, when queue has entries
    if (game.user?.isGM) {
      const queue = WodCombatManager.getActionQueue(combat);
      if (queue.length > 0) {
        const btn = document.createElement("button");
        btn.className = "wod-resolve-round-btn";
        btn.type = "button";
        btn.textContent = `Resolve Round (${queue.length})`;
        btn.addEventListener("click", async () => {
          if (WodCombatManager._isResolving) return;
          const { WodRoundReviewDialog } = await import("./ui/wod-round-review-dialog.js");
          const reviewResult = await WodRoundReviewDialog.open(combat);
          if (reviewResult.resolved) {
            const roundResult = await WodCombatManager.resolveRound(combat, {
              adjustments: reviewResult.adjustments,
              pauseOn: reviewResult.pauseOn,
              vetos: reviewResult.vetos,
              rollAdjustments: reviewResult.rollAdjustments,
              massDamage: reviewResult.massDamage,
              castDecisions: reviewResult.castDecisions,
              onPause: (info) => WodRoundReviewDialog.pauseBeforeRoll(info),
              // a cast rolled more successes than it needed: the GM spends them (Project Lead 2026-12-16)
              onDistribute: async (info) => (await import("./ui/wod-distribute-successes-dialog.js")).WodDistributeSuccessesDialog.prompt(info),
            });
            if (!roundResult.skipped) {
              const { CombatNarrator } = await import("./narrator/combat-narrator.js");
              await CombatNarrator.reportRound(roundResult, combat);
            }
          }
        });
        footer.parentNode.insertBefore(btn, footer);
      }
    }
  }

  /**
   * Register a hook to inject WoD combat settings into Foundry's
   * existing Encounter Tracker Settings dialog (CombatTrackerConfig).
   * Called once during system init.
   */
  static registerSettingsInjection() {
    Hooks.on("renderCombatTrackerConfig", (app, html, ...rest) => {
      if (!game.user?.isGM) return;
      // AppV2 passes the HTMLElement directly; v1 might pass jQuery
      const el = html instanceof HTMLElement ? html : (html instanceof jQuery ? html[0] : html?.element ?? html);
      if (!el) return;

      // Find the scrollable body area — Foundry's template is <div class="standard-form scrollable">
      const scrollable = el.querySelector(".standard-form.scrollable") ?? el.querySelector(".standard-form") ?? el.querySelector(".scrollable") ?? el;

      // Don't inject twice
      if (scrollable.querySelector(".wod-tracker-settings")) return;
      const body = scrollable;

      // Read current values
      const settings = [
        // --- Core ---
        { section: "Core", key: "swiftMode", label: "Swift as a Sword Blow", hint: "Static damage/soak instead of rolling dice", type: "checkbox" },
        { key: "reverseDeclarationOrder", label: "Reverse Declaration Order", hint: "Lowest initiative declares first (M20 purist mode)", type: "checkbox" },
        { key: "autoRerollInitiative", label: "Auto Re-roll Initiative", hint: "Re-roll initiative each round", type: "checkbox" },
        { key: "timerEnabled", label: "Turn Timer", hint: "Countdown timer for declaration turns", type: "checkbox" },
        { key: "timerDuration", label: "Timer Duration (sec)", hint: "Seconds per declaration turn", type: "number", min: 15, max: 300 },
        { key: "defenseTimeout", label: "Defense Timeout (sec)", hint: "Seconds for defense dialog (0 = no timeout)", type: "number", min: 0, max: 120 },

        // --- Damage & Soak ---
        { section: "Damage & Soak", key: "cinematicDamage", label: "Cinematic Damage", hint: "Lethal soakable without armor at difficulty 8", type: "checkbox" },
        { key: "weaponLengthEnabled", label: "Weapon Length", hint: "Weapon reach affects first-strike advantage", type: "checkbox" },

        // --- Combat Rules ---
        { section: "Combat Rules", key: "knockoutRules", label: "Knockout Rules", hint: "Bashing to Incapacitated can knock out", type: "checkbox" },
        { key: "mookRules", label: "Mook Rules", hint: "Simplified NPC defeat at Wounded threshold", type: "checkbox" },
        { key: "stuntsEnabled", label: "Stunts", hint: "Allow combat stunts for bonus effects", type: "checkbox" },
        { key: "drunkenStyleEnabled", label: "Drunken Style", hint: "Drunken Style / Broken Rhythm School mechanics", type: "checkbox" },
        { key: "standoffEnabled", label: "Mexican Standoff", hint: "Enable standoff scene mode", type: "checkbox" },
        { key: "patchEmUpEnabled", label: "Patch 'Em Up", hint: "Field medicine healing during combat", type: "checkbox" },
        { key: "sheetRollWoundPenalties", label: "Wound Penalties on Sheet Rolls", hint: "Apply wound penalties to rolls made from the character sheet (Willpower can still ignore them)", type: "checkbox" },

        // --- Magick ---
        { section: "Magick", key: "hollywoodReality", label: "Hollywood Reality", hint: "Relaxed coincidental magick rules", type: "checkbox" },
        { key: "advancedCountermagickEnabled", label: "Advanced Countermagick", hint: "Extended countermagick options", type: "checkbox" },
        { key: "magickDodgeEnabled", label: "Magick Dodge", hint: "Dodge magickal attacks with Arete", type: "checkbox" },

        // --- Spatial & Narrative ---
        { section: "Spatial & Narrative", key: "spatialAwarenessEnabled", label: "Spatial Awareness", hint: "Auto-detect flanking, cover, and range from token positions", type: "checkbox" },
        { key: "tokenFacingEnabled", label: "Token Facing", hint: "Track token facing direction", type: "checkbox" },
        { key: "psychologicalAftermath", label: "Psychological Aftermath", hint: "Trauma checks after incapacitation", type: "checkbox" },
      ];

      let fieldsHtml = "";
      for (const s of settings) {
        // Section header
        if (s.section) {
          fieldsHtml += `<h4 class="wod-ts-section">${s.section}</h4>`;
        }

        let val;
        try { val = game.settings.get("wodsystem", s.key); } catch { val = s.type === "checkbox" ? false : 0; }

        if (s.type === "checkbox") {
          fieldsHtml += `
            <div class="form-group">
              <label>${s.label}</label>
              <div class="form-fields">
                <input type="checkbox" name="wod.${s.key}" ${val ? "checked" : ""}>
              </div>
              <p class="hint">${s.hint}</p>
            </div>`;
        } else {
          fieldsHtml += `
            <div class="form-group">
              <label>${s.label}</label>
              <div class="form-fields">
                <input type="number" name="wod.${s.key}" value="${val}" min="${s.min ?? 0}" max="${s.max ?? 999}">
              </div>
              <p class="hint">${s.hint}</p>
            </div>`;
        }
      }

      // Also add GM Intercept from combat document
      const gmIntercept = game.combat?.system?.gmIntercept ?? false;
      fieldsHtml = `
        <div class="form-group">
          <label>GM Intercept</label>
          <div class="form-fields">
            <input type="checkbox" name="wod._gmIntercept" ${gmIntercept ? "checked" : ""}>
          </div>
          <p class="hint">Review and adjust every roll before it fires</p>
        </div>` + fieldsHtml;

      const section = document.createElement("div");
      section.className = "wod-tracker-settings";
      section.innerHTML = `<h3 class="wod-ts-header">World of Darkness</h3>${fieldsHtml}`;

      // Append to the end of the scrollable body area
      body.appendChild(section);

      // Hook into form submit to save our values
      const form = el.querySelector("form") ?? el.closest("form") ?? el;
      form.addEventListener("submit", async () => {
        for (const s of settings) {
          const input = body.querySelector(`[name="wod.${s.key}"]`);
          if (!input) continue;
          const val = s.type === "checkbox" ? input.checked : Number(input.value);
          try { await game.settings.set("wodsystem", s.key, val); } catch { /* */ }
        }
        // GM Intercept on combat document
        const interceptInput = body.querySelector('[name="wod._gmIntercept"]');
        if (interceptInput && game.combat) {
          await game.combat.update({ "system.gmIntercept": interceptInput.checked });
        }
      });
    });
  }
}
