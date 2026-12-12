import { ADJUSTABLE, describeAdjustment } from "../domain/combat-roll-adjustments.js";

/**
 * WodRollAdjustDialog — more / fewer dice and higher / lower difficulty on the rolls of one
 * exchange (magic, Wonders, a Storyteller call...). Opened from the palette when "Adjust rolls"
 * is ticked (player: a request the GM approves), and from the Round Review (GM: add own
 * adjustments — approving / denying requests is done on the Round Review chips).
 *
 * Values are set with − / + buttons, never typed (fast at the table).
 *
 * Same old-style Dialog as the maneuver picker (consistency with the existing combat dialogs).
 */
const ROLL_LABEL = { attack: "Attack", defense: "Defense", damage: "Damage", soak: "Soak" };

const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

export class WodRollAdjustDialog {
  /** One − / + click, kept within [min, max]. */
  static step(value, delta, min, max) {
    return Math.max(min, Math.min(max, (Number(value) || 0) + (Number(delta) || 0)));
  }

  /**
   * @param {Object} opts
   * @param {"attack"|"defense"} opts.kind — who declared: an attacker or a defender
   * @param {string} opts.selfName — the declarer's name
   * @param {string} [opts.otherName] — the target's name (attack) or "the attacker" (defense)
   * @param {Array} [opts.entries] — existing entries (Round Review: requests to decide)
   * @param {boolean} [opts.review=false] — Round Review mode: the GM adds own adjustments
   * @returns {Promise<Array|null>} rows / entries, or null when cancelled
   */
  static async prompt({ kind = "attack", selfName = "", otherName = "", entries = [], review = false } = {}) {
    if (typeof Dialog === "undefined") return null;
    const other = otherName || (kind === "attack" ? "Target" : "Attacker");
    const sides = ADJUSTABLE[kind] ?? ADJUSTABLE.attack;
    // Players only request help on their OWN rolls (+dice / −difficulty). Hindering the
    // opponent is the GM's call — or the player's Cast Effect action.
    const isGm = review || game.user?.isGM === true;
    const newRows = [
      ...sides.self.map(roll => ({ side: "self", roll, who: selfName || "Own" })),
      ...(isGm ? sides.target.map(roll => ({ side: "target", roll, who: other })) : []),
    ];

    const existingHtml = entries.length ? `
      <div class="wod-group">
        <span class="wod-group-title">Already entered${review ? " (approve / deny requests on the Round Review chips)" : ""}</span>
        ${entries.map((e, i) => `
          <div class="wod-adj-existing" data-index="${i}" style="display:flex; gap:6px; align-items:center; margin:2px 0;">
            <span style="flex:1">${esc(describeAdjustment(e, { selfLabel: selfName ? `${selfName}'s` : "", targetLabel: `${other}'s` }))}
              <small>· ${e.by === "gm" ? "GM" : "player"}</small></span>
            <small>${e.status}</small>
          </div>`).join("")}
      </div>` : "";

    // − / + limits: a player only adds dice / lowers difficulty; the GM goes both ways
    const LIMITS = isGm
      ? { dice: [-10, 10], diff: [-5, 5] }
      : { dice: [0, 10], diff: [-3, 0] };
    const stepper = (cls, [min, max], title) => `
      <span class="wod-stepper ${cls}" data-min="${min}" data-max="${max}" title="${title}">
        <button type="button" class="wod-step-btn" data-step="-1">−</button>
        <strong data-value="0">0</strong>
        <button type="button" class="wod-step-btn" data-step="1">+</button>
      </span>`;
    const rowsHtml = newRows.map((r, i) => `
      <tr data-index="${i}">
        <td>${esc(r.who)} — ${ROLL_LABEL[r.roll]}</td>
        <td style="text-align:center">${stepper("wod-adj-dice", LIMITS.dice, isGm ? "Dice: + adds, − removes" : "Extra dice")}</td>
        <td style="text-align:center">${stepper("wod-adj-diff", LIMITS.diff, isGm ? "Difficulty: + raises, − lowers (stays 3–10)" : "Lower difficulty")}</td>
      </tr>`).join("");

    const content = `
      <div class="wod-palette wod-roll-adjust">
        ${existingHtml}
        <div class="wod-group">
          <span class="wod-group-title">${review ? "Add (GM)" : "Adjust this action's rolls"}</span>
          <table style="width:100%">
            <thead><tr><th style="text-align:left">Roll</th><th>${isGm ? "± Dice" : "+ Dice"}</th><th>${isGm ? "± Diff" : "− Diff"}</th></tr></thead>
            <tbody>${rowsHtml}</tbody>
          </table>
          <label style="display:flex; gap:6px; align-items:center; margin-top:4px;">Reason
            <input type="text" class="wod-adj-reason" placeholder="optional — e.g. Forces 2 enchanted bullets" style="flex:1"></label>
          ${review ? "" : `<p class="hint" style="font-size:0.85em; opacity:0.8; margin:4px 0 0;">${
            isGm ? "GM: applies as entered, for this action only."
              : "A request for your own rolls only (extra dice / lower difficulty). It applies only if the GM approves it in the Round Review. This action only. To hinder your opponent, use the Cast Effect action."}</p>`}
        </div>
      </div>`;

    return new Promise((resolve) => {
      let done = false;
      const finish = (value) => { if (!done) { done = true; resolve(value); } };
      const collect = (html) => {
        const root = html?.[0] ?? html;
        const reason = root.querySelector(".wod-adj-reason")?.value ?? "";
        const value = (tr, cls) => Number(tr.querySelector(`.${cls} strong`)?.dataset.value) || 0;
        const added = [...root.querySelectorAll("tbody tr")].map(tr => {
          const r = newRows[Number(tr.dataset.index)];
          return { roll: r.roll, side: r.side, reason, dice: value(tr, "wod-adj-dice"), difficulty: value(tr, "wod-adj-diff") };
        });
        return { kept: [...entries], added };
      };
      new Dialog({
        title: review ? `Roll adjustments — ${selfName}` : (isGm ? "Adjust rolls" : "Request roll bonus"),
        content,
        buttons: {
          ok: { icon: '<i class="fas fa-check"></i>', label: review ? "Save" : "Declare", callback: (html) => finish(collect(html)) },
          cancel: { icon: '<i class="fas fa-times"></i>', label: "Cancel", callback: () => finish(null) },
        },
        default: "ok",
        render: (html) => {
          let root = html?.[0] ?? html;
          if (root?.jquery) root = root[0];
          root?.querySelectorAll?.(".wod-stepper .wod-step-btn").forEach(btn => {
            btn.addEventListener("click", (ev) => {
              ev.preventDefault();
              const box = btn.closest(".wod-stepper");
              const out = box.querySelector("strong");
              const next = WodRollAdjustDialog.step(Number(out.dataset.value) || 0, Number(btn.dataset.step), Number(box.dataset.min), Number(box.dataset.max));
              out.dataset.value = String(next);
              out.textContent = next > 0 ? `+${next}` : String(next);
            });
          });
        },
        close: () => finish(null),
      }, { classes: ["wod", "roll-adjust-dialog"], width: 420, height: "auto" }).render(true);
    });
  }
}
