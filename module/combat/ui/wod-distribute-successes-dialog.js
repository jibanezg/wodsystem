/**
 * Extra successes (Project Lead 2026-12-16): when a cast rolls more successes than it needed, the round pauses
 * after the roll. The GM gets a button that opens this view and spends the extras — strength (or damage),
 * Duration steps, more targets from the combat — one success each. Closed, or "Keep on strength": the extras
 * stay on strength (up to the Effect's limit), as before.
 */
import { DURATION_LABELS } from "../domain/effect-catalog.js";
import { ensureCastStyles } from "./wod-cast-dialog.js";

const t = (k, data) => (data ? game.i18n.format(`WODSYSTEM.Combat.Cast.Distribute.${k}`, data) : game.i18n.localize(`WODSYSTEM.Combat.Cast.Distribute.${k}`));
const esc = (v) => foundry.utils.escapeHTML?.(String(v ?? "")) ?? String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export class WodDistributeSuccessesDialog {
  /**
   * @param {object} info — from the cast resolution: { casterName, effectName, extra, successes, needed, kind,
   *   damage, strength (from what was needed), max, durationLevel, durationOk, candidates: [{ combatantId, name }] }
   * @returns {Promise<{ strength: number, duration: number, targetIds: string[] }|null>} null = keep on strength
   */
  static async prompt(info) {
    const DialogV2 = foundry.applications?.api?.DialogV2;
    if (!DialogV2 || !(info?.extra > 0)) return null;
    try { ensureCastStyles?.(); } catch { /* styles already there */ }
    const choice = await DialogV2.wait({
      window: { title: t("PauseTitle"), icon: "fas fa-hat-wizard" },
      classes: ["wod", "wod-cast-dialog"],
      content: `<p>${esc(t("PauseText", { caster: info.casterName, name: info.effectName, successes: info.successes, needed: info.needed, n: info.extra }))}</p>
        <p class="hint">${esc(t("PauseHint"))}</p>`,
      buttons: [
        { action: "distribute", icon: "fas fa-sliders-h", label: t("Open", { n: info.extra }), default: true },
        { action: "keep", icon: "fas fa-forward", label: t("Keep") },
      ],
      rejectClose: false,
    }).catch(() => null);
    if (choice !== "distribute") return null;
    return WodDistributeSuccessesDialog.view(info);
  }

  /** The view: steppers for strength and Duration, ticks for more targets, what's left. */
  static async view(info) {
    const DialogV2 = foundry.applications?.api?.DialogV2;
    if (!DialogV2) return null;
    const extra = info.extra;
    const capStrength = Number(info.max) > 0 ? Math.max(0, Number(info.max) - (Number(info.strength) || 0)) : Infinity;
    const level0 = Math.max(0, Number(info.durationLevel) || 0);
    const capDuration = info.durationOk ? DURATION_LABELS.length - 1 - level0 : 0;
    const showStrength = info.kind !== "condition";
    const strengthLabel = info.damage ? t("Damage") : (info.kind === "help" || info.kind === "hinder") ? t("Strength") : t("StrengthNarrative");
    // start as the system would: everything on strength, up to its limit
    const state = { strength: showStrength ? Math.min(extra, capStrength) : 0, duration: 0, targets: new Set() };
    const left = () => extra - state.strength - state.duration - state.targets.size;
    // nothing left: Duration or a target takes one off strength
    const free = (k) => { if (left() > 0) return true; if (k !== "strength" && state.strength > 0) { state.strength -= 1; return true; } return false; };

    const content = `
      <div class="wod-dist">
        <p>${esc(t("Intro", { caster: info.casterName, name: info.effectName, n: extra }))}</p>
        ${showStrength ? `<div class="wod-cast-line wod-dist-row" data-row="strength"><strong>${esc(strengthLabel)}</strong>
          <a class="wod-cast-step" data-k="strength" data-d="-1">−</a> <span class="wod-dist-n" data-n="strength"></span> <a class="wod-cast-step" data-k="strength" data-d="1">+</a>
          <span class="hint wod-dist-what" data-what="strength"></span></div>` : ""}
        ${capDuration > 0 ? `<div class="wod-cast-line wod-dist-row" data-row="duration"><strong>${esc(t("Duration"))}</strong>
          <a class="wod-cast-step" data-k="duration" data-d="-1">−</a> <span class="wod-dist-n" data-n="duration"></span> <a class="wod-cast-step" data-k="duration" data-d="1">+</a>
          <span class="hint wod-dist-what" data-what="duration"></span></div>` : ""}
        ${(info.candidates ?? []).length ? `<div class="wod-cast-line wod-dist-row"><strong>${esc(t("Targets"))}</strong>
          ${info.candidates.map((c) => `<label><input type="checkbox" class="wod-dist-tgt" value="${esc(c.combatantId)}"> ${esc(c.name)}</label>`).join(" ")}</div>` : ""}
        <div class="wod-cast-line"><strong class="wod-dist-left"></strong></div>
        ${info.damage ? `<p class="hint">${esc(t("DamageHint"))}</p>` : ""}
      </div>`;

    const draw = (root) => {
      const set = (sel, text) => { const el = root.querySelector(sel); if (el) el.textContent = text; };
      set('[data-n="strength"]', state.strength);
      set('[data-n="duration"]', state.duration);
      const base = Number(info.strength) || 0;
      set('[data-what="strength"]', t("StrengthWhat", { from: base, to: base + state.strength }) + (Number.isFinite(capStrength) ? ` ${t("Limit", { n: info.max })}` : ""));
      set('[data-what="duration"]', t("DurationWhat", { from: DURATION_LABELS[level0], to: DURATION_LABELS[level0 + state.duration] }));
      set(".wod-dist-left", t("Left", { n: left() }));
      root.querySelectorAll(".wod-dist-tgt").forEach((box) => { box.disabled = !box.checked && left() <= 0 && state.strength <= 0; });
    };

    return DialogV2.wait({
      window: { title: t("Title", { name: info.effectName }), icon: "fas fa-sliders-h" },
      classes: ["wod", "wod-cast-dialog"],
      position: { width: 460 },
      content,
      buttons: [
        { action: "apply", icon: "fas fa-check", label: t("Apply"), default: true,
          callback: () => ({ strength: state.strength, duration: state.duration, targetIds: [...state.targets] }) },
        { action: "keep", icon: "fas fa-forward", label: t("Keep"), callback: () => null },
      ],
      rejectClose: false,
      render: (_event, dialog) => {
        const root = (dialog.element ?? dialog)?.querySelector?.(".wod-dist");
        if (!root) return;
        root.addEventListener("click", (ev) => {
          const step = ev.target.closest(".wod-cast-step");
          if (!step) return;
          const k = step.dataset.k;
          const d = Number(step.dataset.d);
          const cap = k === "strength" ? capStrength : capDuration;
          if (d > 0 && (state[k] >= cap || !free(k))) return;
          state[k] = Math.max(0, state[k] + d);
          draw(root);
        });
        root.addEventListener("change", (ev) => {
          if (!ev.target.classList.contains("wod-dist-tgt")) return;
          if (ev.target.checked) {
            if (!free("target")) { ev.target.checked = false; return; }
            state.targets.add(ev.target.value);
          } else state.targets.delete(ev.target.value);
          draw(root);
        });
        draw(root);
      },
    }).catch(() => null);
  }
}
