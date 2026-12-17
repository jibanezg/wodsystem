/**
 * WodCastDialog (PROP-009 Phase 1 / STORY-018) — one compact window to declare a new cast.
 * Spheres (click a dot), Result (one click), Extras (pre-filled from the last cast), optional note.
 * No typing required; Enter casts. The player never sets the classification or the final
 * difficulty (ADR-017): the window only shows the likely range until the GM classifies it.
 * Built on DialogV2 (ApplicationV2, PROP-001).
 */
import { CombatSnapshot } from "../combat-snapshot.js";
import { needsRitual } from "../domain/ritual.js";
import { findCombatantForActor } from "../combatant-lookup.js";
import { Disguise } from "../../disguise/disguise.js";
import { sphereRatings, sphereName, quintessenceOf, willpowerOf } from "../domain/mage-traits.js";
import { difficultyRange, describeResult } from "../domain/cast-effect.js";
import { castDifficultyArgs, castInstruments } from "../actions/cast-effect-action.js";
import { CAST_CONDITIONS, CastResultApplier } from "../domain/cast-result-applier.js";
import { runningPenalty } from "../domain/cast-effect.js";
import { castText } from "../domain/cast-text.js";
import { loadEffectCatalog, availableEffects, searchEffects, findEffect, effectNeeds, castFromEffect, durationsFor, spheresFor, sphereOptions, subjectsFor, chartRows, isProposed, MECHANICS_BUILT, DELAY_LABELS } from "../domain/effect-catalog.js";

const t = (k, data) => (data ? game.i18n.format(`WODSYSTEM.Combat.Cast.${k}`, data) : game.i18n.localize(`WODSYSTEM.Combat.Cast.${k}`));
const esc = (v) => foundry.utils.escapeHTML?.(String(v ?? "")) ?? String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export const LAST_CAST_FLAG = "lastCast";

/** Load styles/cast.css once (no world relaunch needed, like the puzzle styles). */
export function ensureCastStyles() {
  const doc = globalThis.document;
  if (!doc?.head || doc.querySelector("link[data-wod-cast]")) return;
  const link = doc.createElement("link");
  link.rel = "stylesheet";
  link.href = "systems/wodsystem/styles/cast.css";
  link.dataset.wodCast = "1";
  doc.head.appendChild(link);
}
export const SAVED_CASTS_FLAG = "savedCasts";

export class WodCastDialog {
  /** The cast set up last time (defaults for the next one). */
  static lastCast(actor) {
    return actor?.getFlag?.("wodsystem", LAST_CAST_FLAG) ?? null;
  }

  /** Saved quick casts: [{ id, name, cast }] */
  static savedCasts(actor) {
    const list = actor?.getFlag?.("wodsystem", SAVED_CASTS_FLAG);
    return Array.isArray(list) ? list : [];
  }

  static async remember(actor, cast, { save = false, name = null } = {}) {
    if (!actor?.setFlag) return;
    const keep = { spheres: cast.spheres, result: cast.result, instrumentIds: cast.instrumentIds ?? [], quintessence: cast.quintessence ?? 0,
      willpower: !!cast.willpower, extraDuration: cast.extraDuration ?? 0, note: cast.note ?? "", name: cast.name ?? null,
      concentrate: !!cast.concentrate,
      // PROP-014: a catalog Effect is rebuilt from the catalog when cast again (targets may differ)
      effectId: cast.effect?.id ?? null, effectChoices: cast.effectChoices ?? null, area: !!cast.area, effect: cast.effect ?? null };
    await actor.setFlag("wodsystem", LAST_CAST_FLAG, keep);
    if (save) {
      const list = WodCastDialog.savedCasts(actor);
      const id = foundry.utils.randomID?.() ?? `cast-${Date.now()}`;
      await actor.setFlag("wodsystem", SAVED_CASTS_FLAG, [...list, { id, name: name || WodCastDialog.autoName(actor, keep), cast: { ...keep, name: name || WodCastDialog.autoName(actor, keep) } }]);
    }
  }

  static async forget(actor, id) {
    await actor?.setFlag?.("wodsystem", SAVED_CASTS_FLAG, WodCastDialog.savedCasts(actor).filter((c) => c.id !== id));
  }

  /**
   * A remembered / saved cast ready to declare: a catalog Effect is rebuilt for the current targets
   * (on yourself / on others changes its Spheres and base).
   */
  static async rebuild(actor, cast, targetIds = []) {
    if (!cast?.effectId) return cast;
    await loadEffectCatalog();
    const entry = findEffect(cast.effectId);
    if (!entry) return cast;
    const onSelf = !targetIds.length || (targetIds.length === 1 && targetIds[0] === actor.id);
    const built = castFromEffect(entry, sphereRatings(actor.system), { onSelf, ...(cast.effectChoices ?? {}) });
    return { ...cast, ...built, effectChoices: cast.effectChoices };
  }

  /** "Forces 2 · Hinder" */
  static autoName(actor, cast) {
    if (cast?.effectId && cast?.name) return cast.name;
    const sph = Object.entries(cast.spheres ?? {}).filter(([, v]) => v > 0).map(([k, v]) => `${sphereName(actor.system, k)} ${v}`).join(", ");
    return `${sph} · ${describeResult(cast.result ?? {})}`;
  }

  /**
   * Open the window.
   * @param {Actor} actor — the caster
   * @param {Object} [opts] — { combat, casterCombatantId, targets: Actor[] (the canvas targets, picked to start) }
   * @returns {Promise<{ cast, save, saveName, targets: Actor[] }|null>} null = closed; targets [] = herself
   */
  static async prompt(actor, { combat = globalThis.game?.combat ?? null, casterCombatantId = null, targets: startTargets = [] } = {}) {
    const DialogV2 = foundry.applications?.api?.DialogV2;
    if (!DialogV2) return null;
    ensureCastStyles();
    await loadEffectCatalog();
    const snapshot = CombatSnapshot.from(actor);
    // Who she can aim it at: everyone in this combat the user may see (disguised names for players)
    const isGM = !!globalThis.game?.user?.isGM;
    const roster = [...(combat?.turns ?? combat?.combatants?.contents ?? [...(combat?.combatants ?? [])])]
      .filter((c) => c?.actor && (isGM || !c.hidden))
      .map((c) => {
        const self = casterCombatantId ? c.id === casterCombatantId : c.actor === actor;
        let name = c.name ?? c.actor.name;
        try { name = Disguise.viewOf(c.token ?? null)?.name ?? name; } catch { /* no disguise data */ }
        return { id: c.id, actor: c.actor, self, name: self ? t("SelfTag", { name }) : name };
      })
      .sort((a, b) => Number(b.self) - Number(a.self));
    const outside = [];
    const startIds = new Set();
    for (const a of startTargets ?? []) {
      const c = combat ? findCombatantForActor(combat, a) : null;
      if (c && roster.some((r) => r.id === c.id)) startIds.add(c.id);
      else if (a) outside.push(a.name ?? "?");
    }
    const tgtChosen = (form) => [...form.querySelectorAll('input[name="tgt"]')].map((i) => roster.find((r) => r.id === i.value)).filter(Boolean);
    const onSelfOf = (form) => { const tg = tgtChosen(form); return !tg.length || (tg.length === 1 && tg[0].self); };
    const tgtTag = (r) => `<span class="wod-cast-tag" data-tgt="${esc(r.id)}">${esc(r.name)}<input type="hidden" name="tgt" value="${esc(r.id)}"><a class="wod-cast-tag-x" title="${esc(t("RemoveTarget"))}">×</a></span>`;
    const tgtOptions = (chosen) => `<option value="">${esc(t("AddTarget"))}</option>`
      + roster.filter((r) => !chosen.has(r.id)).map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join("");
    const technocrat = !!snapshot.capabilities?.requiresInstrumentsToCast;
    const ratings = sphereRatings(actor.system);
    const last = WodCastDialog.lastCast(actor) ?? {};
    const instruments = castInstruments(snapshot);
    const lastInst = new Set(last.instrumentIds ?? []);
    const qHave = quintessenceOf(actor.system);
    // M20 p. 528: up to the Avatar rating a turn; past −3 net, extra points only cancel penalties
    const qMax = Math.min(qHave, snapshot.capabilities?.quintessencePerTurn ?? 0);
    const result = last.result ?? { kind: "hinder", on: "difficulty" };
    const known = Object.entries(ratings).filter(([, r]) => r > 0);
    if (!known.length) {
      ui.notifications?.warn?.(t("NoSpheres", { name: actor.name }));
      return null;
    }

    const sphereRows = known.map(([key, rating]) => {
      const chosen = Math.min(rating, Number(last.spheres?.[key]) || 0);
      const dots = Array.from({ length: rating }, (_, i) => `<a class="wod-cast-dot ${i < chosen ? "on" : ""}" data-sphere="${key}" data-level="${i + 1}" title="${esc(sphereName(actor.system, key, { technocrat }))} ${i + 1}">●</a>`).join("");
      return `<span class="wod-cast-sphere" data-sphere="${key}" data-value="${chosen}"><span class="wod-cast-sphere-name">${esc(sphereName(actor.system, key, { technocrat }))}</span>${dots}</span>`;
    }).join("");
    const kindBtn = (k) => `<button type="button" class="wod-cast-kind ${result.kind === k ? "on" : ""}" data-kind="${k}">${t(`Kind.${k}`)}</button>`;
    const onBtn = (o) => `<button type="button" class="wod-cast-on ${result.on === o || (!result.on && o === "difficulty") ? "on" : ""}" data-on="${o}">${t(`On.${o}`)}</button>`;
    const condOptions = CAST_CONDITIONS.map((c) => `<option value="${c.id}" ${result.condition === c.id ? "selected" : ""}>${esc(castText(`Conditions.${c.id}`, c.label))}</option>`).join("");
    // chosen instruments as tags (× removes), the rest in a dropdown to add — as many as she likes
    const picked = new Set(instruments.filter((i) => lastInst.has(i.id) || (!lastInst.size && instruments.length === 1)).map((i) => i.id));
    const instTag = (i) => `<span class="wod-cast-tag" data-inst="${esc(i.id)}">${esc(i.name)}<input type="hidden" name="inst" value="${esc(i.id)}"><a class="wod-cast-tag-x" title="${esc(t("RemoveInstrument"))}">×</a></span>`;
    const instOptions = (chosen) => `<option value="">${esc(t("AddInstrument"))}</option>`
      + instruments.filter((i) => !chosen.has(i.id)).map((i) => `<option value="${esc(i.id)}">${esc(i.name)}</option>`).join("");
    const instRows = instruments.length
      ? `<span class="wod-cast-tags wod-cast-inst-tags">${instruments.filter((i) => picked.has(i.id)).map(instTag).join("")}</span>`
        + `<select class="wod-cast-inst-add" ${picked.size >= instruments.length ? "hidden" : ""}>${instOptions(picked)}</select>`
      : `<span class="hint">${t(technocrat ? "NoInstrumentsTechnocrat" : "NoInstruments")}</span>`;

    // M20: Effects kept running by concentration (+1 difficulty per two); × lets one go
    const running = CastResultApplier.running(actor);
    const runningRow = running.length
      ? `<div class="wod-cast-line wod-cast-running"><strong>${t("Running")}</strong> ${running.map((e) => `<span class="wod-cast-run" data-run="${esc(e.id)}">${esc(e.name)}${e.targets?.length ? ` <span class="hint">(${esc(e.targets.join(", "))})</span>` : ""} <a class="wod-cast-drop" data-run="${esc(e.id)}" title="${esc(t("DropRunning"))}">×</a></span>`).join(" ")}
          <span class="hint wod-cast-run-penalty">${runningPenalty(running.length) ? t("RunningPenalty", { n: runningPenalty(running.length) }) : ""}</span></div>`
      : "";
    // PROP-014: the Effect catalog — only what the caster's Spheres (and their levels) allow; found by typing,
    // like merits (a prefix Trie over the name, the Sphere, the group)
    const effects = availableEffects(ratings);
    const sphereLabel = (k) => sphereName(actor.system, k, { technocrat });
    const lastEffect = effects.find((e) => e.id === last.effectId) ?? null;
    const effectSpheres = (e) => Object.entries(e.spheres ?? {}).map(([k, v]) => `${sphereLabel(k)} ${v}`).join(", ");
    const effectItem = (e) => `<div class="wod-cast-eff-item" data-id="${esc(e.id)}">${esc(e.name)}${isProposed(e) ? " ?" : ""} <span class="hint">${esc(effectSpheres(e))}${e.group ? ` · ${esc(e.group)}` : ""}</span></div>`;
    const effectRow = effects.length
      ? `<div class="wod-cast-line"><strong>${t("Effect")}</strong>
          <span class="wod-cast-eff-box">
            <input type="text" class="wod-cast-eff-q" autocomplete="off" placeholder="${esc(t("EffectSearch", { n: effects.length }))}" value="${esc(lastEffect?.name ?? "")}">
            <input type="hidden" name="effect" value="${esc(lastEffect?.id ?? "")}">
            <a class="wod-cast-eff-clear" title="${esc(t("FreeForm"))}" ${lastEffect ? "" : "hidden"}>×</a>
            <div class="wod-cast-eff-list" hidden></div>
          </span></div>
        <div class="wod-cast-line hint wod-cast-effect-info"></div>
        <div class="wod-cast-line wod-cast-eff" data-eff="subject"><strong>${t("Subject")}</strong> <select name="subject"></select></div>
        <div class="wod-cast-line wod-cast-eff" data-eff="area"><label><input type="checkbox" name="area" ${last.area ? "checked" : ""}> ${t("Area")}</label></div>
        <div class="wod-cast-line wod-cast-eff" data-eff="kinds"><strong>${t("Result")}</strong> <select name="effKind"></select> <select name="effOn"></select></div>
        <div class="wod-cast-line wod-cast-eff" data-eff="chart"><strong>${t("WhereTo")}</strong> <select name="chartPick"></select></div>
        <div class="wod-cast-line wod-cast-eff" data-eff="dur"><strong>${t("Lasts")}</strong> <select name="effDur"></select></div>
        <div class="wod-cast-line wod-cast-eff" data-eff="share" title="${esc(t("ShareHint"))}"><strong>${t("Share")}</strong> <select name="effShare">
          ${["touch", "near", "far"].map((m) => `<option value="${m}" ${last.effectChoices?.share === m ? "selected" : ""}>${esc(t(`ShareMode.${m}`))}</option>`).join("")}</select></div>
        ${(ratings.time ?? 0) >= 4 ? `<div class="wod-cast-line wod-cast-eff" data-eff="delay" title="${esc(t("DelayHint"))}"><strong>${t("Delay")}</strong> <select name="effDelay">${DELAY_LABELS.map((l, i) => `<option value="${i}" ${Number(last.effectChoices?.delayLevel ?? 0) === i ? "selected" : ""}>${esc(i ? l : t("DelayNone"))}</option>`).join("")}</select></div>` : ""}
        <div class="wod-cast-line wod-cast-needs"></div>`
      : "";
    const content = `
      <div class="wod-cast-form">
        <div class="wod-cast-line wod-cast-target"><strong>${t("Target")}</strong>
          <span class="wod-cast-tgt-pick">
            <span class="wod-cast-tags wod-cast-tgt-tags">${roster.filter((r) => startIds.has(r.id)).map(tgtTag).join("")}</span>
            <span class="hint wod-cast-tgt-self" ${startIds.size ? "hidden" : ""}>${esc(t("Self"))}</span>
            ${roster.length ? `<select class="wod-cast-tgt-add">${tgtOptions(startIds)}</select>` : ""}
            <span class="hint wod-cast-tgt-extra"></span>
          </span>
          <span class="hint wod-cast-tgt-selfonly" hidden>${esc(t("SelfOnly"))}</span>
          ${outside.length ? `<div class="hint wod-cast-tgt-outside">${esc(t("TargetsOutside", { names: outside.join(", ") }))}</div>` : ""}</div>
        ${effectRow}
        <div class="wod-cast-line wod-cast-spheres wod-cast-free"><strong>${t("Spheres")}</strong> ${sphereRows}</div>
        <div class="wod-cast-line wod-cast-free"><strong>${t("Result")}</strong> ${["hinder", "help", "condition", "other"].map(kindBtn).join("")}</div>
        <div class="wod-cast-line wod-cast-sub" data-for="hinder help">${onBtn("difficulty")}${onBtn("dice")} <span class="hint">${t("StrengthHint")}</span></div>
        <div class="wod-cast-line wod-cast-sub" data-for="condition"><select name="condition">${condOptions}</select></div>
        <div class="wod-cast-line wod-cast-extras"><strong>${t("Extras")}</strong>
          ${qMax > 0 ? `<span>${t("Quintessence")} <a class="wod-cast-step" data-step="q" data-d="-1">−</a> <span class="wod-cast-q">${Math.min(qMax, Number(last.quintessence) || 0)}</span> <a class="wod-cast-step" data-step="q" data-d="1">+</a></span>` : ""}
          <label title="${esc(t("WillpowerHint"))}"><input type="checkbox" name="willpower" ${last.willpower && willpowerOf(actor.system) > 0 ? "checked" : ""} ${willpowerOf(actor.system) > 0 ? "" : "disabled"}> ${t("Willpower")}</label>
          <span class="wod-cast-free" title="${esc(t("DurationHint"))}">${t("Duration")} <a class="wod-cast-step" data-step="dur" data-d="-1">−</a> <span class="wod-cast-dur">${Number(last.extraDuration) || 0}</span> <a class="wod-cast-step" data-step="dur" data-d="1">+</a></span>
        </div>
        <div class="wod-cast-line"><label title="${esc(t("ConcentrateHint"))}"><input type="checkbox" name="concentrate" ${last.concentrate ? "checked" : ""}> ${t("Concentrate")}</label>
          <label title="${esc(t("AsRitualHint"))}"><input type="checkbox" name="asRitual" ${last.asRitual ? "checked" : ""}> 🕯 ${t("AsRitual")}</label></div>
        <div class="wod-cast-line"><strong>${t("Instruments")}</strong> ${instRows}</div>
        ${runningRow}
        <div class="wod-cast-line"><input type="text" name="note" placeholder="${esc(t("NotePlaceholder"))}" value="${esc(last.note ?? "")}" style="width:100%"></div>
        <div class="wod-cast-line"><label><input type="checkbox" name="save"> ★ ${t("Save")}</label> <input type="text" name="saveName" placeholder="${esc(t("SaveNamePlaceholder"))}" style="flex:1"></div>
        <div class="wod-cast-line hint wod-cast-diff"></div>
      </div>`;

    const state = { q: Math.min(qMax, Number(last.quintessence) || 0), dur: Number(last.extraDuration) || 0, kind: result.kind ?? "hinder", on: result.on ?? "difficulty" };
    // DialogV2 wraps the content in its own <form>: controls are found by name inside the block
    const field = (box, name) => box.querySelector(`[name="${name}"]`);
    // a perception shared with the others picked (HDYDT p.54) — only when someone besides her is picked
    const sharing = (form, entry) => (entry?.sensory && tgtChosen(form).some((r) => !r.self) ? (field(form, "effShare")?.value || "touch") : null);
    const effectChoices = (form, entry) => ({
      share: sharing(form, entry),
      area: (entry.who ?? []).includes("area") && (!(entry.who ?? []).includes("targets") || !!field(form, "area")?.checked),
      durationLevel: Number(field(form, "effDur")?.value ?? entry.defaultDuration ?? 0) || 0,
      chartPick: field(form, "chartPick")?.options?.length ? (Number(field(form, "chartPick").value) || 0) : null, // only the player's charts (teleport)
      kind: field(form, "effKind")?.value || null,
      on: field(form, "effOn")?.value || null,
      subject: field(form, "subject")?.value || null, // what a Teleport moves: a person, a machine…
      delayLevel: Number(field(form, "effDelay")?.value ?? 0) || 0, // BoS p.272: Time 4 trigger
    });
    const read = (form) => {
      const entry = findEffect(field(form, "effect")?.value ?? "");
      if (entry) {
        const choices = effectChoices(form, entry);
        return {
          ...castFromEffect(entry, ratings, { onSelf: onSelfOf(form), ...choices }),
          effectChoices: choices,
          instrumentIds: [...form.querySelectorAll('input[name="inst"]')].map((i) => i.value),
          quintessence: state.q,
          willpower: !!field(form, "willpower")?.checked,
          concentrate: !!field(form, "concentrate")?.checked,
          asRitual: !!field(form, "asRitual")?.checked,
          note: field(form, "note")?.value?.trim() ?? "",
        };
      }
      const spheres = {};
      form.querySelectorAll(".wod-cast-sphere").forEach((s) => { const v = Number(s.dataset.value) || 0; if (v > 0) spheres[s.dataset.sphere] = v; });
      return {
        spheres,
        result: { kind: state.kind, on: state.on, condition: state.kind === "condition" ? field(form, "condition")?.value : null },
        instrumentIds: [...form.querySelectorAll('input[name="inst"]')].map((i) => i.value),
        quintessence: state.q,
        willpower: !!field(form, "willpower")?.checked,
        extraDuration: state.dur,
        concentrate: !!field(form, "concentrate")?.checked,
        asRitual: !!field(form, "asRitual")?.checked,
        note: field(form, "note")?.value?.trim() ?? "",
      };
    };
    const fill = (sel, items, current) => {
      if (!sel) return;
      sel.innerHTML = items.map((o) => `<option value="${esc(o.value)}" ${String(o.value) === String(current) ? "selected" : ""}>${esc(o.label)}</option>`).join("");
    };
    let shownEffect = null;
    const refreshEffect = (form, entry) => {
      const show = (key, on) => { const row = form.querySelector(`.wod-cast-eff[data-eff="${key}"]`); if (row) row.style.display = on ? "" : "none"; };
      form.querySelectorAll(".wod-cast-free, .wod-cast-sub").forEach((el) => { el.style.display = entry ? "none" : ""; });
      ["subject", "area", "kinds", "chart", "dur", "delay", "share"].forEach((k) => show(k, false));
      const info = form.querySelector(".wod-cast-effect-info");
      const needsEl = form.querySelector(".wod-cast-needs");
      if (!entry) { if (info) info.textContent = ""; if (needsEl) needsEl.textContent = ""; shownEffect = null; return null; }
      const ch = last.effectId === entry.id ? (last.effectChoices ?? {}) : {};
      if (shownEffect !== entry.id) {
        // the Effect changed: its own choices
        fill(field(form, "effDur"), durationsFor(entry).map((d) => ({ value: d.level, label: d.label })), ch.durationLevel ?? entry.defaultDuration ?? 0);
        const p = entry.params ?? {};
        const kinds = entry.mechanic === "modifier" ? (p.kinds ?? [p.kind ?? "help"]) : [];
        const ons = entry.mechanic === "modifier" ? (Array.isArray(p.on) ? p.on : [p.on ?? "difficulty"]) : [];
        fill(field(form, "effKind"), kinds.map((k) => ({ value: k, label: t(`Kind.${k}`) })), ch.kind ?? kinds[0]);
        fill(field(form, "effOn"), ons.map((o) => ({ value: o, label: t(`On.${o}`) })), ch.on ?? ons[0]);
        const playerChart = entry.base?.chart && entry.base?.by === "player" ? chartRows(entry.base.chart) : [];
        fill(field(form, "chartPick"), playerChart.map((r, i) => ({ value: i, label: `${r.label} (${r.value})` })), ch.chartPick ?? 0);
        fill(field(form, "subject"), subjectsFor(entry).map((x) => ({ value: x.id, label: x.label })), ch.subject ?? subjectsFor(entry)[0]?.id);
        const areaBox = field(form, "area");
        if (areaBox && !(entry.who ?? []).includes("targets")) areaBox.checked = true;
        shownEffect = entry.id;
      }
      const who = entry.who ?? [];
      const onSelf = onSelfOf(form);
      // an Effect only for the caster: no targets to pick (a perception can be shared: HDYDT p.54)
      const selfOnly = !who.includes("targets") && !who.includes("area") && !entry.sensory;
      show("share", !!entry.sensory && tgtChosen(form).some((r) => !r.self));
      const pick = form.querySelector(".wod-cast-tgt-pick");
      if (pick) pick.hidden = selfOnly;
      const only = form.querySelector(".wod-cast-tgt-selfonly");
      if (only) only.hidden = !selfOnly;
      show("subject", (!onSelf || entry.subjectAlways) && subjectsFor(entry).length > 0);
      show("delay", true);
      show("area", who.includes("area") && who.includes("targets"));
      show("kinds", entry.mechanic === "modifier" && ((entry.params?.kinds?.length ?? 1) > 1 || Array.isArray(entry.params?.on)));
      show("chart", entry.base?.chart && entry.base?.by === "player");
      show("dur", durationsFor(entry).length > 1);
      const choices = effectChoices(form, entry);
      // the Spheres it will be cast with (sharing adds Mind / Correspondence)
      const built = castFromEffect(entry, ratings, { onSelf, ...choices });
      const sph = built.spheres;
      const sphText = Object.entries(sph ?? {}).map(([k, v]) => `${sphereName(actor.system, k, { technocrat })} ${v}`).join(" / ");
      const lines = [`${sphText} — ${entry.summary ?? ""}`];
      if (entry.vulgarityNote) lines.push(entry.vulgarityNote);
      if (built.effect?.spheresUnmet) lines.push(t(choices.share ? "EffectNotShared" : onSelf ? "EffectNotOnSelf" : "EffectNotOnOthers"));
      // the others she shares with, plus herself
      const sharedWith = choices.share ? 1 + tgtChosen(form).filter((r) => !r.self).length : 0;
      if (isProposed(entry)) lines.push(t("BaseProposed"));
      if (!MECHANICS_BUILT.has(entry.mechanic)) lines.push(t("MechanicPending"));
      if (info) info.innerHTML = lines.map(esc).join("<br>");
      const needs = effectNeeds(entry, { onSelf, targetCount: sharedWith || (selfOnly ? 1 : Math.max(1, tgtChosen(form).length)), ...choices });
      const gmPicks = entry.base?.chart && entry.base?.by === "gm";
      if (needsEl) {
        needsEl.textContent = gmPicks ? t("NeedsGmChart") : t("Needs", { n: needs.total, steps: needs.steps.map((s) => `${s.label} ${s.value}`).join(" + ") });
        // Project Lead 2026-12-16: the player picks a ritual (the GM allows it or not); a single roll that can't reach it says so
        const dice = snapshot.capabilities?.aretePool ?? 0;
        const ritual = !!field(form, "asRitual")?.checked;
        if (!gmPicks && (ritual || needsRitual(needs.total, dice))) {
          const warn = document.createElement("div");
          warn.className = "wod-cast-ritual-warn";
          warn.textContent = `🕯 ${t(ritual ? "RitualChosen" : "RitualWarning", { n: needs.total, dice })}`;
          needsEl.appendChild(warn);
        }
      }
      return entry;
    };
    const refresh = (form) => {
      // targets: "yourself" when none; the extra-target cost when more than one
      const tg = tgtChosen(form);
      const selfHint = form.querySelector(".wod-cast-tgt-self");
      if (selfHint) selfHint.hidden = tg.length > 0;
      const extra = form.querySelector(".wod-cast-tgt-extra");
      if (extra) extra.textContent = tg.length > 1 ? t("ExtraTargets", { n: tg.length - 1 }) : "";
      const entry = refreshEffect(form, findEffect(field(form, "effect")?.value ?? ""));
      if (!entry) {
        const pick = form.querySelector(".wod-cast-tgt-pick"); if (pick) pick.hidden = false;
        const only = form.querySelector(".wod-cast-tgt-selfonly"); if (only) only.hidden = true;
      }
      if (entry) {
        const q = form.querySelector(".wod-cast-q"); if (q) q.textContent = state.q;
        const out = form.querySelector(".wod-cast-diff");
        if (entry.difficulty === "targetWillpower") out.textContent = t("DiffWillpower");
        else if (entry.difficulty === "gauntlet") out.textContent = t("DiffGauntlet");
        else if (Number(entry.difficulty?.fixed) > 0) out.textContent = t("DiffFixed", { n: entry.difficulty.fixed });
        else {
          const [lo, , hi] = difficultyRange(castDifficultyArgs(snapshot, read(form)));
          out.textContent = t("DiffRange", { lo, hi });
        }
        return;
      }
      form.querySelectorAll(".wod-cast-kind").forEach((b) => b.classList.toggle("on", b.dataset.kind === state.kind));
      form.querySelectorAll(".wod-cast-on").forEach((b) => b.classList.toggle("on", b.dataset.on === state.on));
      form.querySelectorAll(".wod-cast-sub").forEach((row) => { row.style.display = row.dataset.for.split(" ").includes(state.kind) ? "" : "none"; });
      const q = form.querySelector(".wod-cast-q"); if (q) q.textContent = state.q;
      const d = form.querySelector(".wod-cast-dur"); if (d) d.textContent = state.dur;
      const cast = read(form);
      const out = form.querySelector(".wod-cast-diff");
      if (!Object.keys(cast.spheres).length) { out.textContent = t("PickSphere"); return; }
      const [lo, , hi] = difficultyRange(castDifficultyArgs(snapshot, cast));
      out.textContent = t("DiffRange", { lo, hi });
    };

    let save = false;
    let saveName = "";
    let pickedTargets = [];
    const cast = await DialogV2.wait({
      window: { title: t("Title", { name: actor.name }), icon: "fas fa-hat-wizard" },
      classes: ["wod", "wod-cast-dialog"],
      position: { width: 560 },
      content,
      buttons: [{
        action: "cast", icon: "fas fa-magic", label: t("Cast"), default: true,
        callback: (_e, button) => {
          const form = button.form?.querySelector(".wod-cast-form") ?? button.form;
          save = !!field(form, "save")?.checked;
          saveName = field(form, "saveName")?.value?.trim() ?? "";
          // a self-only Effect ignores picks; none picked = herself
          const entry = findEffect(field(form, "effect")?.value ?? "");
          const selfOnly = entry && !(entry.who ?? []).includes("targets") && !(entry.who ?? []).includes("area") && !(entry.sensory && sharing(form, entry));
          pickedTargets = selfOnly ? [] : tgtChosen(form).map((r) => r.actor);
          return read(form);
        },
      }],
      rejectClose: false,
      render: (_event, dialog) => {
        const form = (dialog.element ?? dialog)?.querySelector?.(".wod-cast-form");
        if (!form) return;
        // instruments: pick from the dropdown → a tag; × on a tag → back in the dropdown
        // targets: same pattern — pick from the dropdown → a tag; × → back in the dropdown
        const tgtSelect = form.querySelector(".wod-cast-tgt-add");
        const tgtSync = () => {
          if (!tgtSelect) return;
          const chosen = new Set(tgtChosen(form).map((r) => r.id));
          tgtSelect.innerHTML = tgtOptions(chosen);
          tgtSelect.hidden = chosen.size >= roster.length;
        };
        tgtSelect?.addEventListener("change", () => {
          const r = roster.find((x) => x.id === tgtSelect.value);
          if (r && !tgtChosen(form).some((x) => x.id === r.id)) form.querySelector(".wod-cast-tgt-tags")?.insertAdjacentHTML("beforeend", tgtTag(r));
          tgtSync();
        });
        tgtSync();
        const instSelect = form.querySelector(".wod-cast-inst-add");
        const instChosen = () => new Set([...form.querySelectorAll('input[name="inst"]')].map((i) => i.value));
        const instSync = () => {
          if (!instSelect) return;
          const chosen = instChosen();
          instSelect.innerHTML = instOptions(chosen);
          instSelect.hidden = chosen.size >= instruments.length;
        };
        instSelect?.addEventListener("change", () => {
          const inst = instruments.find((i) => i.id === instSelect.value);
          if (inst && !instChosen().has(inst.id)) form.querySelector(".wod-cast-inst-tags")?.insertAdjacentHTML("beforeend", instTag(inst));
          instSync();
        });
        form.addEventListener("click", (ev) => {
          const x = ev.target.closest(".wod-cast-tag-x");
          if (x) {
            x.closest(".wod-cast-tag")?.remove();
            instSync();
            tgtSync();
            refresh(form);
            return;
          }
          const dot = ev.target.closest(".wod-cast-dot");
          if (dot) {
            const row = dot.closest(".wod-cast-sphere");
            const lvl = Number(dot.dataset.level);
            row.dataset.value = Number(row.dataset.value) === lvl ? String(lvl - 1) : String(lvl); // click the top dot again to lower it
            row.querySelectorAll(".wod-cast-dot").forEach((d) => d.classList.toggle("on", Number(d.dataset.level) <= Number(row.dataset.value)));
          }
          const kind = ev.target.closest(".wod-cast-kind");
          if (kind) state.kind = kind.dataset.kind;
          const on = ev.target.closest(".wod-cast-on");
          if (on) state.on = on.dataset.on;
          const step = ev.target.closest(".wod-cast-step");
          if (step) {
            const d = Number(step.dataset.d);
            if (step.dataset.step === "q") state.q = Math.max(0, Math.min(qMax, state.q + d));
            else state.dur = Math.max(0, Math.min(6, state.dur + d));
          }
          const drop = ev.target.closest(".wod-cast-drop");
          if (drop) {
            // the drop is saved before anything else reads the running list (the penalty, the declaration)
            drop.closest(".wod-cast-run")?.remove();
            snapshot.runningEffects = Math.max(0, (snapshot.runningEffects ?? 1) - 1);
            const left = form.querySelectorAll(".wod-cast-run").length;
            const hint = form.querySelector(".wod-cast-run-penalty");
            if (hint) hint.textContent = runningPenalty(left) ? t("RunningPenalty", { n: runningPenalty(left) }) : "";
            CastResultApplier.dropRunning(actor, drop.dataset.run)
              .catch((err) => console.error("WodCastDialog drop", err))
              .finally(() => refresh(form));
            return;
          }
          refresh(form);
        });
        // The Effect: type to find it (only what her Spheres allow); ↑ ↓ Enter, or click; × = free-form
        const effQ = form.querySelector(".wod-cast-eff-q");
        const effList = form.querySelector(".wod-cast-eff-list");
        const effId = field(form, "effect");
        const effClear = form.querySelector(".wod-cast-eff-clear");
        let effActive = 0;
        const effShow = () => {
          const hits = searchEffects(effects, effQ.value === findEffect(effId.value)?.name ? "" : effQ.value, { limit: 40, sphereLabel });
          effList.innerHTML = hits.length ? hits.map(effectItem).join("") : `<div class="hint">${esc(t("EffectNone"))}</div>`;
          effActive = 0;
          effList.querySelector(".wod-cast-eff-item")?.classList.add("active");
          effList.hidden = false;
        };
        const effPick = (id) => {
          const e = effects.find((x) => x.id === id) ?? null;
          effId.value = e?.id ?? "";
          effQ.value = e?.name ?? "";
          if (effClear) effClear.hidden = !e;
          effList.hidden = true;
          refresh(form);
        };
        if (effQ && effList && effId) {
          effQ.addEventListener("focus", effShow);
          effQ.addEventListener("input", effShow);
          effQ.addEventListener("blur", () => {
            effList.hidden = true;
            // typed something that isn't an Effect: back to the one picked
            effQ.value = findEffect(effId.value)?.name ?? (effQ.value && !effId.value ? "" : effQ.value);
          });
          effQ.addEventListener("keydown", (ev) => {
            const items = [...effList.querySelectorAll(".wod-cast-eff-item")];
            if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
              ev.preventDefault();
              if (effList.hidden) return effShow();
              if (!items.length) return;
              items[effActive]?.classList.remove("active");
              effActive = (effActive + (ev.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
              items[effActive].classList.add("active");
              items[effActive].scrollIntoView({ block: "nearest" });
            } else if (ev.key === "Enter") {
              ev.preventDefault(); // not the Cast button
              ev.stopPropagation();
              if (!effList.hidden && items[effActive]) effPick(items[effActive].dataset.id);
            } else if (ev.key === "Escape" && !effList.hidden) {
              ev.preventDefault();
              ev.stopPropagation(); // close the list, not the window
              effList.hidden = true;
            }
          });
          // mousedown, so the pick lands before the box loses focus
          effList.addEventListener("mousedown", (ev) => {
            const item = ev.target.closest(".wod-cast-eff-item");
            if (!item) return;
            ev.preventDefault();
            effPick(item.dataset.id);
          });
          effClear?.addEventListener("click", (ev) => { ev.stopPropagation(); effPick(""); });
        }
        form.addEventListener("change", (ev) => { if (ev.target !== effQ) refresh(form); });
        refresh(form);
      },
    }).catch(() => null);
    if (!cast) return null;
    return { cast, save, saveName, targets: pickedTargets };
  }
}
