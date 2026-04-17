/**
 * WodCombatQuickSettings — Quick-access combat settings dialog.
 * Opens from the combat tracker sidebar. Shows combat-relevant toggles
 * without navigating to the full system settings.
 */
export class WodCombatQuickSettings {

  static SETTINGS = [
    { key: "swiftMode", label: "Swift as a Sword Blow", hint: "Static damage/soak instead of rolling", type: "boolean" },
    { key: "reverseDeclarationOrder", label: "Reverse Declaration Order", hint: "Lowest initiative declares first (M20 purist)", type: "boolean" },
    { key: "cinematicDamage", label: "Cinematic Damage", hint: "Lethal soakable without armor (diff 8)", type: "boolean" },
    { key: "knockoutRules", label: "Knockout Rules", hint: "Bashing to Incapacitated can KO", type: "boolean" },
    { key: "mookRules", label: "Mook Rules", hint: "Simplified NPC defeat at Wounded", type: "boolean" },
    { key: "defenseTimeout", label: "Defense Timeout (seconds)", hint: "0 = no timeout", type: "number", min: 0, max: 120 },
    { key: "timerEnabled", label: "Turn Timer", hint: "Countdown timer for declaration turns", type: "boolean" },
    { key: "timerDuration", label: "Timer Duration (seconds)", hint: "Time per turn", type: "number", min: 15, max: 300 },
  ];

  static async open() {
    if (typeof Dialog === "undefined") return;

    // Read current values
    const values = {};
    for (const s of WodCombatQuickSettings.SETTINGS) {
      try {
        values[s.key] = game.settings.get("wodsystem", s.key);
      } catch {
        values[s.key] = s.type === "boolean" ? false : 0;
      }
    }

    // Also read GM Intercept from combat document
    const gmIntercept = game.combat?.system?.gmIntercept ?? false;

    const rowsHtml = WodCombatQuickSettings.SETTINGS.map(s => {
      if (s.type === "boolean") {
        return `
          <div class="wod-qs-row">
            <label class="wod-qs-label">
              <input type="checkbox" class="wod-qs-toggle" data-key="${s.key}" ${values[s.key] ? "checked" : ""}>
              <strong>${s.label}</strong>
            </label>
            <small class="wod-qs-hint">${s.hint}</small>
          </div>`;
      } else {
        return `
          <div class="wod-qs-row">
            <label class="wod-qs-label">
              <strong>${s.label}</strong>
              <input type="number" class="wod-qs-number" data-key="${s.key}" value="${values[s.key]}" min="${s.min ?? 0}" max="${s.max ?? 999}" style="width:4em">
            </label>
            <small class="wod-qs-hint">${s.hint}</small>
          </div>`;
      }
    }).join("");

    const content = `
      <div class="wod-quick-settings">
        <div class="wod-qs-row">
          <label class="wod-qs-label">
            <input type="checkbox" class="wod-qs-toggle" data-key="_gmIntercept" ${gmIntercept ? "checked" : ""}>
            <strong>GM Intercept</strong>
          </label>
          <small class="wod-qs-hint">Review/adjust every roll before it fires</small>
        </div>
        <hr>
        ${rowsHtml}
      </div>`;

    return new Promise((resolve) => {
      const dialog = new Dialog({
        title: "WoD Combat Settings",
        content,
        buttons: {
          save: {
            icon: '<i class="fas fa-save"></i>',
            label: "Save",
            callback: async (html) => {
              // Save toggles
              for (const s of WodCombatQuickSettings.SETTINGS) {
                const el = html.find(`[data-key="${s.key}"]`)[0] ?? html[0]?.querySelector(`[data-key="${s.key}"]`);
                if (!el) continue;
                const val = s.type === "boolean" ? el.checked : Number(el.value);
                try {
                  await game.settings.set("wodsystem", s.key, val);
                } catch { /* setting not registered */ }
              }

              // Save GM Intercept on combat document
              const interceptEl = html.find('[data-key="_gmIntercept"]')[0] ?? html[0]?.querySelector('[data-key="_gmIntercept"]');
              if (interceptEl && game.combat) {
                await game.combat.update({ "system.gmIntercept": interceptEl.checked });
              }

              ui.notifications?.info?.("Combat settings saved.");
              resolve(true);
            },
          },
          cancel: {
            icon: '<i class="fas fa-times"></i>',
            label: "Cancel",
            callback: () => resolve(false),
          },
        },
      }, {
        classes: ["wod", "combat-quick-settings"],
        width: 400,
        height: "auto",
      });

      dialog.render(true);
    });
  }
}
