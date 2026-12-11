import { ADJUSTABLE, describeAdjustment } from "../domain/combat-roll-adjustments.js";

/**
 * WodRollAdjustDialog — more / fewer dice and higher / lower difficulty on the rolls of one
 * exchange (magic, Wonders, a Storyteller call...). Opened from the palette when "Adjust rolls"
 * is ticked (player: a request the GM approves), and from the Round Review (GM: approve / deny
 * requests, add own adjustments).
 *
 * Same old-style Dialog as the maneuver picker (consistency with the existing combat dialogs).
 */
const ROLL_LABEL = { attack: "Attack", defense: "Defense", damage: "Damage", soak: "Soak" };

const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

export class WodRollAdjustDialog {
  /**
   * @param {Object} opts
   * @param {"attack"|"defense"} opts.kind — who declared: an attacker or a defender
   * @param {string} opts.selfName — the declarer's name
   * @param {string} [opts.otherName] — the target's name (attack) or "the attacker" (defense)
   * @param {Array} [opts.entries] — existing entries (Round Review: requests to decide)
   * @param {boolean} [opts.review=false] — GM review mode: approve / deny existing entries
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
        <span class="wod-group-title">${review ? "Requested / entered" : "Already entered"}</span>
        ${entries.map((e, i) => `
          <div class="wod-adj-existing" data-index="${i}" style="display:flex; gap:6px; align-items:center; margin:2px 0;">
            <span style="flex:1">${esc(describeAdjustment(e, { selfLabel: selfName ? `${selfName}'s` : "", targetLabel: `${other}'s` }))}
              <small>· ${e.by === "gm" ? "GM" : "player"}</small></span>
            ${review ? `<select class="wod-adj-status">
              <option value="approved" ${e.status === "approved" ? "selected" : ""}>Approve</option>
              <option value="denied" ${e.status === "denied" ? "selected" : ""}>Deny</option>
              <option value="pending" ${e.status === "pending" ? "selected" : ""}>Undecided</option>
            </select>` : `<small>${e.status}</small>`}
          </div>`).join("")}
      </div>` : "";

    const rowsHtml = newRows.map((r, i) => `
      <tr data-index="${i}">
        <td>${esc(r.who)} — ${ROLL_LABEL[r.roll]}</td>
        <td><input type="number" class="wod-adj-dice" value="0" style="width:4em" ${isGm ? 'title="Dice: + adds, − removes"' : 'min="0" title="Extra dice"'}></td>
        <td><input type="number" class="wod-adj-diff" value="0" style="width:4em" ${isGm ? 'title="Difficulty: + raises, − lowers (stays 3–10)"' : 'max="0" title="Lower difficulty: enter a negative number (−1, −2…)"'}></td>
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
            <input type="text" class="wod-adj-reason" placeholder="e.g. Forces 2, Prime 1 enchanted bullets" style="flex:1"></label>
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
        const added = [...root.querySelectorAll("tbody tr")].map(tr => {
          const r = newRows[Number(tr.dataset.index)];
          return {
            roll: r.roll, side: r.side, reason,
            dice: tr.querySelector(".wod-adj-dice")?.value,
            difficulty: tr.querySelector(".wod-adj-diff")?.value,
          };
        });
        const kept = entries.map((e, i) => {
          const sel = root.querySelector(`.wod-adj-existing[data-index="${i}"] .wod-adj-status`);
          return sel ? { ...e, status: sel.value } : e;
        });
        return { kept, added };
      };
      new Dialog({
        title: review ? `Roll adjustments — ${selfName}` : (isGm ? "Adjust rolls" : "Request roll bonus"),
        content,
        buttons: {
          ok: { icon: '<i class="fas fa-check"></i>', label: review ? "Save" : "Declare", callback: (html) => finish(collect(html)) },
          cancel: { icon: '<i class="fas fa-times"></i>', label: "Cancel", callback: () => finish(null) },
        },
        default: "ok",
        close: () => finish(null),
      }, { classes: ["wod", "roll-adjust-dialog"], width: 420, height: "auto" }).render(true);
    });
  }
}
