/**
 * PROP-016 (19-3) — Book rulings remembered for this world. GM only, opened from Configure
 * Settings. A short list: which book each remembered ruling uses, with Forget per row and Forget all.
 * Forgotten rulings go back to the book order (HDYDT first) and are asked again in the Round Review.
 */
import { WodSettings } from "../settings/wod-settings.js";

const { ApplicationV2 } = foundry.applications.api;
const t = (key, data) => {
  const full = `WODSYSTEM.BookRulings.${key}`;
  const out = data ? game.i18n?.format?.(full, data) : game.i18n?.localize?.(full);
  return out && out !== full ? out : key;
};
const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export class WodBookRulingsDialog extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "wod-book-rulings",
    classes: ["wod", "wod-book-rulings"],
    tag: "div",
    window: { title: "WODSYSTEM.BookRulings.Title", icon: "fas fa-scale-balanced" },
    position: { width: 520, height: "auto" },
    actions: {
      forget: WodBookRulingsDialog.#onForget,
      forgetAll: WodBookRulingsDialog.#onForgetAll,
    },
  };

  async _renderHTML() {
    const entries = Object.entries(WodSettings.bookRulings ?? {});
    const rows = entries.map(([id, r]) => `<li style="display:flex; gap:8px; align-items:center; padding:3px 0; border-bottom:1px solid rgba(127,127,127,0.25)">
        <span style="flex:1">${esc(r?.label ?? id)}</span><strong>${esc(r?.optionLabel ?? r?.pick ?? "?")}</strong>
        <button type="button" data-action="forget" data-id="${esc(id)}" style="width:auto; flex:0 0 auto">${esc(t("Forget"))}</button></li>`).join("");
    const html = `<section style="padding:6px 8px">
      <p class="hint" style="margin-top:0">${esc(t("Hint"))}</p>
      ${entries.length ? `<ul style="list-style:none; margin:0; padding:0">${rows}</ul>
        <div style="text-align:right; margin-top:8px"><button type="button" data-action="forgetAll" style="width:auto">${esc(t("ForgetAll"))}</button></div>`
        : `<p><em>${esc(t("None"))}</em></p>`}
    </section>`;
    const div = document.createElement("div");
    div.innerHTML = html;
    return div;
  }

  _replaceHTML(result, content) { content.replaceChildren(result); }

  static async #onForget(_event, target) {
    const map = { ...(WodSettings.bookRulings ?? {}) };
    delete map[target.dataset.id];
    await WodSettings.setBookRulings(map);
    this.render();
  }

  static async #onForgetAll() {
    await WodSettings.setBookRulings({});
    this.render();
  }
}
