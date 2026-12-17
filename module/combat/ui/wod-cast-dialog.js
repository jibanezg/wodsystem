/**
 * WodCastDialog (PROP-009 Phase 1 / STORY-018) — the cast workflow: one window, one step at a time
 * (start → Spheres for my own Effect → successes → difficulty → other). Pre-filled from the last cast; no typing required. The player never sets the classification or the final
 * difficulty (ADR-017): the window only shows the likely range until the GM classifies it.
 * Built on DialogV2 (ApplicationV2, PROP-001).
 */
import { CombatSnapshot } from "../combat-snapshot.js";
import { needsRitual } from "../domain/ritual.js";
import { findCombatantForActor } from "../combatant-lookup.js";
import { Disguise } from "../../disguise/disguise.js";
import { sphereRatings, sphereName, quintessenceOf, willpowerOf } from "../domain/mage-traits.js";
import { difficultyRange, describeResult, defaultNeeded } from "../domain/cast-effect.js";
import { reachNeeds, reachable, mergeSpheres, highestOther } from "../domain/target-reach.js";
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
      asStatus: !!cast.asStatus, statusName: cast.statusName ?? "",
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
   * Where each combatant stands from the caster's token: next to her, how far (yards), in her sight (walls).
   * Without a map (or a token) everyone counts as in sight and nearby — the GM sorts it out.
   * @returns {Map<string, { adjacent: boolean, yards: number, inSight: boolean }>}
   */
  static #positions(combat, casterCombatantId, roster) {
    const out = new Map();
    const cv = globalThis.canvas;
    const from = combat?.combatants?.get?.(casterCombatantId)?.token?.object;
    if (!cv?.grid || !from?.center) return out;
    const units = String(cv.scene?.grid?.units ?? "").toLowerCase();
    const toYards = (d) => (/^(ft|feet|foot|pies|pie)/.test(units) ? d / 3 : /^(m|meter|metre|metros?)$/.test(units) ? d * 1.0936 : d);
    for (const r of roster) {
      if (r.self) continue;
      const tok = combat?.combatants?.get?.(r.id)?.token?.object;
      if (!tok?.center) continue;
      try {
        const path = cv.grid.measurePath([from.center, tok.center]);
        const spaces = Number(path?.spaces);
        const gridDist = Number(cv.scene?.grid?.distance) || 1;
        const adjacent = Number.isFinite(spaces) ? spaces <= 1 : (Number(path?.distance) || 0) <= gridDist * 1.5;
        const blocked = CONFIG.Canvas?.polygonBackends?.sight?.testCollision?.(from.center, tok.center, { type: "sight", mode: "any" });
        out.set(r.id, { adjacent, yards: toYards(Number(path?.distance) || 0), inSight: !blocked });
      } catch { /* no map data: counts as in sight */ }
    }
    return out;
  }

  /**
   * Open the cast workflow (Project Lead 2026-12-16): one window, one step at a time —
   * Start (new from the list / of my own, recast the last one, a favorite, try a failed one again, carry a ritual on)
   * → Spheres (my own Effect only) → Successes (what it is, how long, who; everything that adds successes)
   * → Difficulty (everything that raises or lowers it) → Other (ritual, note, favorite). Cast works from any step.
   * @param {Actor} actor — the caster
   * @param {Object} [opts] — { combat, casterCombatantId, targets: Actor[] (the canvas targets, picked to start),
   *   prefill: a remembered cast to start from (recast / favorite) }
   * @returns {Promise<{ cast, save, saveName, targets: Actor[] }|{ quick: "retry"|"ritual" }|null>}
   *   null = closed; targets [] = herself; quick = carry on the failed cast / the ritual as it is
   */
  static async prompt(actor, { combat = globalThis.game?.combat ?? null, casterCombatantId = null, targets: startTargets = [], prefill = null } = {}) {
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
    // where they stand: next to her, a yard or two, in her sight (the book's range; HDYDT p.54 for sharing)
    const where = WodCastDialog.#positions(combat, casterCombatantId, roster);
    for (const r of roster) Object.assign(r, r.self ? { adjacent: true, yards: 0, inSight: true } : (where.get(r.id) ?? { adjacent: true, yards: 0, inSight: true }));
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
    const technocrat = !!snapshot.capabilities?.requiresInstrumentsToCast;
    const ratings = sphereRatings(actor.system);
    const last = prefill ?? WodCastDialog.lastCast(actor) ?? {};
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

    // Start: what's waiting to be carried on, the last cast, the favorites
    const attempt = actor.getFlag?.("wodsystem", "castAttempt");
    const hasAttempt = attempt && (!attempt.combatId || attempt.combatId === combat?.id);
    const ritualFlag = actor.getFlag?.("wodsystem", "castRitual");
    const hasRitual = ritualFlag && (!ritualFlag.combatId || ritualFlag.combatId === combat?.id);
    const lastCast = WodCastDialog.lastCast(actor);
    const favorites = WodCastDialog.savedCasts(actor);
    const startRow = (quick, label, hint, drop) => `<div class="wod-cast-start-row"><button type="button" class="wod-cast-start" data-quick="${esc(quick)}" title="${esc(hint ?? "")}">${esc(label)}</button>${drop ? `<a class="wod-cast-start-drop" data-drop="${esc(quick)}" title="${esc(drop)}">×</a>` : ""}</div>`;
    const startStep = `
      <section class="wod-cast-stepview" data-step="start">
        <div class="wod-cast-start-main">
          <button type="button" class="wod-cast-start" data-go="list"${effects.length ? "" : " disabled"}>📖 ${esc(t("Flow.NewList"))}</button>
          <button type="button" class="wod-cast-start" data-go="free">✎ ${esc(t("Flow.NewOwn"))}</button>
          ${lastCast ? `<button type="button" class="wod-cast-start" data-quick="last" title="${esc(`${t("Flow.RecastHint")} — ${WodCastDialog.autoName(actor, lastCast)}`)}">↻ ${esc(t("Flow.RecastShort"))}</button>` : ""}
        </div>
        ${hasRitual ? startRow("ritual", game.i18n.format(ritualFlag.holding ? "WODSYSTEM.Combat.Cast.RitualHold" : "WODSYSTEM.Combat.Cast.RitualContinue",
          { name: ritualFlag.name ?? "", successes: ritualFlag.successes ?? 0, total: ritualFlag.total ?? 0, n: (ritualFlag.rolls ?? 0) + 1, max: ritualFlag.maxRolls ?? 0 }),
          game.i18n.format("WODSYSTEM.Combat.Cast.RitualHint", { name: ritualFlag.name ?? "", successes: ritualFlag.successes ?? 0, total: ritualFlag.total ?? 0 }), t("Flow.GiveUpRitual")) : ""}
        ${hasAttempt ? startRow("retry", game.i18n.format(attempt.carried ? "WODSYSTEM.Combat.Cast.Continue" : "WODSYSTEM.Combat.Cast.TryAgain", { n: attempt.failures }),
          game.i18n.format("WODSYSTEM.Combat.Cast.TryAgainHint", { name: attempt.name ?? "", carried: attempt.carried ?? 0 }), t("Flow.GiveUpAttempt")) : ""}
        ${favorites.length ? `<div class="wod-cast-line" title="${esc(t("Flow.FavoriteHint"))}"><strong>★</strong>
          <span class="wod-cast-eff-box"><input type="text" class="wod-cast-fav-q" autocomplete="off" placeholder="${esc(t("Flow.FavoriteSearch", { n: favorites.length }))}">
          <div class="wod-cast-eff-list wod-cast-fav-list" hidden></div></span></div>` : ""}
      </section>`;

    // Spheres (my own Effect): the Spheres and what it does
    const spheresStep = `
      <section class="wod-cast-stepview" data-step="spheres" hidden>
        <div class="wod-cast-line wod-cast-spheres"><strong>${t("Spheres")}</strong> ${sphereRows}</div>
        <div class="wod-cast-line"><strong>${t("Result")}</strong> ${["hinder", "help", "condition", "other"].map(kindBtn).join("")}</div>
        <div class="wod-cast-line wod-cast-sub" data-for="hinder help">${onBtn("difficulty")}${onBtn("dice")} <span class="hint">${t("StrengthHint")}</span></div>
        <div class="wod-cast-line wod-cast-sub" data-for="condition"><select name="condition">${condOptions}</select></div>
      </section>`;

    // Successes: what it is, how long, who — and everything that adds successes (or gives one: Willpower)
    const successesStep = `
      <section class="wod-cast-stepview" data-step="successes" hidden>
        <div class="wod-cast-line wod-cast-listonly"><strong>${t("Effect")}</strong>
          <span class="wod-cast-eff-box">
            <input type="text" class="wod-cast-eff-q" autocomplete="off" placeholder="${esc(t("EffectSearch", { n: effects.length }))}" value="${esc(lastEffect?.name ?? "")}">
            <input type="hidden" name="effect" value="${esc(lastEffect?.id ?? "")}">
            <a class="wod-cast-eff-clear" title="${esc(t("Flow.ClearEffect"))}" ${lastEffect ? "" : "hidden"}>×</a>
            <div class="wod-cast-eff-list" hidden></div>
          </span></div>
        <div class="wod-cast-line hint wod-cast-effect-info"></div>
        <div class="wod-cast-line wod-cast-eff" data-eff="subject"><strong>${t("Subject")}</strong> <select name="subject"></select></div>
        <div class="wod-cast-line wod-cast-eff" data-eff="area"><label><input type="checkbox" name="area" ${last.area ? "checked" : ""}> ${t("Area")}</label></div>
        <div class="wod-cast-line wod-cast-eff" data-eff="kinds"><strong>${t("Result")}</strong> <select name="effKind"></select> <select name="effOn"></select></div>
        <div class="wod-cast-line wod-cast-eff" data-eff="chart"><strong>${t("WhereTo")}</strong> <select name="chartPick"></select></div>
        <div class="wod-cast-line wod-cast-eff" data-eff="dur"><strong>${t("Lasts")}</strong> <select name="effDur"></select></div>
        <div class="wod-cast-line wod-cast-free" title="${esc(t("DurationHint"))}"><strong>${t("Duration")}</strong> <a class="wod-cast-step" data-step="dur" data-d="-1">−</a> <span class="wod-cast-dur">${Number(last.extraDuration) || 0}</span> <a class="wod-cast-step" data-step="dur" data-d="1">+</a></div>
        ${(ratings.time ?? 0) >= 4 ? `<div class="wod-cast-line wod-cast-eff" data-eff="delay" title="${esc(t("DelayHint"))}"><strong>${t("Delay")}</strong> <select name="effDelay">${DELAY_LABELS.map((l, i) => `<option value="${i}" ${Number(last.effectChoices?.delayLevel ?? 0) === i ? "selected" : ""}>${esc(i ? l : t("DelayNone"))}</option>`).join("")}</select></div>` : ""}
        <div class="wod-cast-line wod-cast-target"><strong>${t("Target")}</strong>
          <span class="wod-cast-tgt-pick">
            <span class="wod-cast-tags wod-cast-tgt-tags">${roster.filter((r) => startIds.has(r.id)).map(tgtTag).join("")}</span>
            <span class="hint wod-cast-tgt-self" ${startIds.size ? "hidden" : ""}>${esc(t("Self"))}</span>
            ${roster.length ? `<select class="wod-cast-tgt-add"></select>` : ""}
            <span class="hint wod-cast-tgt-extra"></span>
          </span>
          <span class="hint wod-cast-tgt-selfonly" hidden>${esc(t("SelfOnly"))}</span>
          <div class="hint wod-cast-tgt-reach"></div>
          ${outside.length ? `<div class="hint wod-cast-tgt-outside">${esc(t("TargetsOutside", { names: outside.join(", ") }))}</div>` : ""}</div>
        <div class="wod-cast-line"><label title="${esc(t("WillpowerHint"))}"><input type="checkbox" name="willpower" ${last.willpower && willpowerOf(actor.system) > 0 ? "checked" : ""} ${willpowerOf(actor.system) > 0 ? "" : "disabled"}> ${t("Willpower")}</label></div>
        <div class="wod-cast-line wod-cast-needs"></div>
      </section>`;

    // Difficulty: everything that raises or lowers it (the classification is the GM's — ADR-017)
    const difficultyStep = `
      <section class="wod-cast-stepview" data-step="difficulty" hidden>
        ${qMax > 0 ? `<div class="wod-cast-line"><strong>${t("Quintessence")}</strong> <a class="wod-cast-step" data-step="q" data-d="-1">−</a> <span class="wod-cast-q">${Math.min(qMax, Number(last.quintessence) || 0)}</span> <a class="wod-cast-step" data-step="q" data-d="1">+</a></div>` : ""}
        <div class="wod-cast-line"><strong>${t("Instruments")}</strong> ${instRows}</div>
        ${runningRow}
        <div class="wod-cast-line hint">${esc(t("Flow.DifficultyHint"))}</div>
        <div class="wod-cast-line hint wod-cast-diff"></div>
      </section>`;

    // Other: nothing to do with successes or difficulty
    const otherStep = `
      <section class="wod-cast-stepview" data-step="other" hidden>
        <div class="wod-cast-line"><label title="${esc(t("AsRitualHint"))}"><input type="checkbox" name="asRitual" ${last.asRitual ? "checked" : ""}> 🕯 ${t("AsRitual")}</label></div>
        <div class="wod-cast-line wod-cast-ritual-line hint"></div>
        <div class="wod-cast-line wod-cast-free" title="${esc(t("AsStatusHint"))}"><label><input type="checkbox" name="asStatus" ${last.asStatus ? "checked" : ""}> ${t("AsStatus")}</label>
          <input type="text" name="statusName" placeholder="${esc(t("StatusNamePlaceholder"))}" value="${esc(last.statusName ?? "")}"></div>
        <div class="wod-cast-line"><label title="${esc(t("ConcentrateHint"))}"><input type="checkbox" name="concentrate" ${last.concentrate ? "checked" : ""}> ${t("Concentrate")}</label></div>
        <div class="wod-cast-line"><input type="text" name="note" placeholder="${esc(t("NotePlaceholder"))}" value="${esc(last.note ?? "")}" style="width:100%"></div>
        <div class="wod-cast-line"><label><input type="checkbox" name="save"> ★ ${t("Save")}</label> <input type="text" name="saveName" placeholder="${esc(t("SaveNamePlaceholder"))}" style="flex:1"></div>
      </section>`;

    const content = `
      <div class="wod-cast-form">
        <div class="wod-cast-crumbs"></div>
        ${startStep}${spheresStep}${successesStep}${difficultyStep}${otherStep}
        <div class="wod-cast-nav" hidden>
          <button type="button" class="wod-cast-back">← ${esc(t("Flow.Back"))}</button>
          <button type="button" class="wod-cast-next">${esc(t("Flow.Next"))} →</button>
        </div>
      </div>`;

    const state = { q: Math.min(qMax, Number(last.quintessence) || 0), dur: Number(last.extraDuration) || 0, kind: result.kind ?? "hinder", on: result.on ?? "difficulty",
      // the path: from the list, or my own Effect; where we are on it
      mode: prefill ? (prefill.effectId ? "list" : "free") : null, step: "start" };
    const STEPS = { list: ["successes", "difficulty", "other"], free: ["spheres", "successes", "difficulty", "other"] };
    // DialogV2 wraps the content in its own <form>: controls are found by name inside the block
    const field = (box, name) => box.querySelector(`[name="${name}"]`);
    // the Spheres reaching each picked target takes (M20 p.543 sight / Correspondence; HDYDT p.54 sharing)
    const ownSpheres = (form, entry) => {
      if (!entry) {
        const sph = {};
        form.querySelectorAll(".wod-cast-sphere").forEach((s) => { const v = Number(s.dataset.value) || 0; if (v > 0) sph[s.dataset.sphere] = v; });
        return sph;
      }
      return castFromEffect(entry, ratings, { onSelf: onSelfOf(form), ...baseChoices(form, entry) }).spheres;
    };
    const reachFor = (form, entry, list = tgtChosen(form)) => {
      const own = ownSpheres(form, entry);
      const highest = highestOther(own);
      const sensory = !!entry?.sensory;
      return mergeSpheres(...list.map((r) => reachNeeds({ ...r, sensory, highest })));
    };
    // a perception shared with the others picked (HDYDT p.54) — only when someone besides her is picked
    const sharing = (form, entry) => !!(entry?.sensory && tgtChosen(form).some((r) => !r.self));
    const baseChoices = (form, entry) => ({
      area: (entry.who ?? []).includes("area") && (!(entry.who ?? []).includes("targets") || !!field(form, "area")?.checked),
      durationLevel: Number(field(form, "effDur")?.value ?? entry.defaultDuration ?? 0) || 0,
      chartPick: field(form, "chartPick")?.options?.length ? (Number(field(form, "chartPick").value) || 0) : null, // only the player's charts (teleport)
      kind: field(form, "effKind")?.value || null,
      on: field(form, "effOn")?.value || null,
      subject: field(form, "subject")?.value || null, // what a Teleport moves: a person, a machine…
      delayLevel: Number(field(form, "effDelay")?.value ?? 0) || 0, // BoS p.272: Time 4 trigger
    });
    const effectChoices = (form, entry) => ({ ...baseChoices(form, entry), share: sharing(form, entry) || null, reach: reachFor(form, entry) });
    const currentEntry = (form) => (state.mode === "list" ? findEffect(field(form, "effect")?.value ?? "") : null);
    const read = (form) => {
      const entry = currentEntry(form);
      const common = {
        instrumentIds: [...form.querySelectorAll('input[name="inst"]')].map((i) => i.value),
        quintessence: state.q,
        willpower: !!field(form, "willpower")?.checked,
        concentrate: !!field(form, "concentrate")?.checked,
        asRitual: !!field(form, "asRitual")?.checked,
        note: field(form, "note")?.value?.trim() ?? "",
      };
      if (entry) {
        const choices = effectChoices(form, entry);
        return { ...castFromEffect(entry, ratings, { onSelf: onSelfOf(form), ...choices }), effectChoices: choices, ...common };
      }
      return {
        // out of sight: Correspondence joins her own Spheres (M20 p.543)
        spheres: mergeSpheres(ownSpheres(form, null), reachFor(form, null)),
        result: { kind: state.kind, on: state.on, condition: state.kind === "condition" ? field(form, "condition")?.value : null },
        extraDuration: state.dur,
        // marked on the targets as a status effect (Project Lead 2026-12-16); a condition already is one
        asStatus: state.kind !== "condition" && !!field(form, "asStatus")?.checked,
        statusName: field(form, "statusName")?.value?.trim() ?? "",
        ...common,
      };
    };
    const fill = (sel, items, current) => {
      if (!sel) return;
      sel.innerHTML = items.map((o) => `<option value="${esc(o.value)}" ${String(o.value) === String(current) ? "selected" : ""}>${esc(o.label)}</option>`).join("");
    };
    // the successes it needs, and whether one roll can reach them
    const needsLine = (form, total, steps, gmPicks = false) => {
      const needsEl = form.querySelector(".wod-cast-needs");
      if (!needsEl) return;
      const dice = snapshot.capabilities?.aretePool ?? 0;
      const wp = field(form, "willpower")?.checked ? 1 : 0;
      needsEl.textContent = gmPicks ? t("NeedsGmChart") : t("Needs", { n: total, steps: steps.map((s) => `${s.label} ${s.value}`).join(" + ") });
      if (gmPicks) return;
      const dl = document.createElement("div");
      dl.className = "hint";
      dl.textContent = t("Flow.Dice", { dice, wp: wp ? t("Flow.DiceWp") : "" });
      needsEl.appendChild(dl);
      if (needsRitual(total, dice + wp) && !field(form, "asRitual")?.checked) {
        const warn = document.createElement("div");
        warn.className = "wod-cast-ritual-warn";
        warn.textContent = `🕯 ${t("RitualWarning", { n: total, dice })}`;
        needsEl.appendChild(warn);
      }
      const rl = form.querySelector(".wod-cast-ritual-line");
      if (rl) rl.textContent = field(form, "asRitual")?.checked ? `🕯 ${t("RitualChosen", { n: total, dice })}` : "";
    };
    let shownEffect = null;
    const refreshEffect = (form, entry) => {
      const show = (key, on) => { const row = form.querySelector(`.wod-cast-eff[data-eff="${key}"]`); if (row) row.style.display = on ? "" : "none"; };
      form.querySelectorAll(".wod-cast-free").forEach((el) => { el.style.display = state.mode === "free" ? "" : "none"; });
      form.querySelectorAll(".wod-cast-listonly").forEach((el) => { el.style.display = state.mode === "list" ? "" : "none"; });
      ["subject", "area", "kinds", "chart", "dur", "delay"].forEach((k) => show(k, false));
      const info = form.querySelector(".wod-cast-effect-info");
      if (!entry) {
        if (info) info.textContent = state.mode === "list" ? t("Flow.PickEffect") : "";
        shownEffect = null;
        return null;
      }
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
      show("subject", (!onSelf || entry.subjectAlways) && subjectsFor(entry).length > 0);
      show("delay", true);
      show("area", who.includes("area") && who.includes("targets"));
      show("kinds", entry.mechanic === "modifier" && ((entry.params?.kinds?.length ?? 1) > 1 || Array.isArray(entry.params?.on)));
      show("chart", entry.base?.chart && entry.base?.by === "player");
      show("dur", durationsFor(entry).length > 1);
      const choices = effectChoices(form, entry);
      // the Spheres it will be cast with (reaching the targets may add Mind / Correspondence)
      const built = castFromEffect(entry, ratings, { onSelf, ...choices });
      const sphText = Object.entries(built.spheres ?? {}).map(([k, v]) => `${sphereLabel(k)} ${v}`).join(" / ");
      const lines = [`${sphText} — ${entry.summary ?? ""}`];
      if (entry.vulgarityNote) lines.push(entry.vulgarityNote);
      if (built.effect?.spheresUnmet) lines.push(t(onSelf ? "EffectNotOnSelf" : "EffectNotOnOthers"));
      if (isProposed(entry)) lines.push(t("BaseProposed"));
      if (!MECHANICS_BUILT.has(entry.mechanic)) lines.push(t("MechanicPending"));
      if (info) info.innerHTML = lines.map(esc).join("<br>");
      // the others she shares with, plus herself
      const sharedWith = choices.share ? 1 + tgtChosen(form).filter((r) => !r.self).length : 0;
      const needs = effectNeeds(entry, { onSelf, targetCount: sharedWith || (selfOnlyEntry(entry) ? 1 : Math.max(1, tgtChosen(form).length)), ...choices });
      needsLine(form, needs.total, needs.steps, entry.base?.chart && entry.base?.by === "gm");
      return entry;
    };
    // an Effect only for the caster: no targets to pick (a perception can be shared: HDYDT p.54)
    const selfOnlyEntry = (entry) => !!entry && !(entry.who ?? []).includes("targets") && !(entry.who ?? []).includes("area") && !entry.sensory;
    // the target dropdown: only those her Spheres can reach from where they stand
    const tgtSync = (form) => {
      const sel = form.querySelector(".wod-cast-tgt-add");
      const entry = currentEntry(form);
      const own = ownSpheres(form, entry);
      const reach = reachable(roster, { spheres: own, sensory: !!entry?.sensory, ratings });
      const okIds = new Set(reach.filter((x) => x.ok).map((x) => x.id));
      // someone picked earlier that this Effect can't reach comes off (said below)
      const dropped = [];
      form.querySelectorAll(".wod-cast-tgt-tags .wod-cast-tag").forEach((tag) => {
        if (!okIds.has(tag.dataset.tgt)) { dropped.push(roster.find((r) => r.id === tag.dataset.tgt)?.name ?? "?"); tag.remove(); }
      });
      const chosen = new Set(tgtChosen(form).map((r) => r.id));
      const blocked = roster.filter((r) => !okIds.has(r.id) && !chosen.has(r.id));
      if (sel) {
        sel.innerHTML = `<option value="">${esc(t("AddTarget"))}</option>`
          + roster.filter((r) => okIds.has(r.id) && !chosen.has(r.id)).map((r) => `<option value="${esc(r.id)}">${esc(r.name)}${!r.self && !r.inSight ? ` (${esc(t("Flow.OutOfSight"))})` : ""}</option>`).join("");
        sel.hidden = sel.options.length <= 1;
      }
      const note = form.querySelector(".wod-cast-tgt-reach");
      if (note) note.textContent = [blocked.length ? t("Flow.OutOfReach", { names: blocked.map((r) => r.name).join(", ") }) : "",
        dropped.length ? t("Flow.Dropped", { names: dropped.join(", ") }) : ""].filter(Boolean).join(" ");
    };

    const refresh = (form) => {
      const entry = currentEntry(form);
      const selfOnly = selfOnlyEntry(entry);
      const pick = form.querySelector(".wod-cast-tgt-pick"); if (pick) pick.hidden = selfOnly;
      const only = form.querySelector(".wod-cast-tgt-selfonly"); if (only) only.hidden = !selfOnly;
      if (!selfOnly) tgtSync(form);
      const tg = tgtChosen(form);
      const selfHint = form.querySelector(".wod-cast-tgt-self");
      if (selfHint) selfHint.hidden = tg.length > 0;
      const extra = form.querySelector(".wod-cast-tgt-extra");
      if (extra) extra.textContent = tg.length > 1 ? t("ExtraTargets", { n: tg.length - 1 }) : "";
      refreshEffect(form, entry);
      const q = form.querySelector(".wod-cast-q"); if (q) q.textContent = state.q;
      const out = form.querySelector(".wod-cast-diff");
      if (entry) {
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
      // a Condition already is a status effect: no tick for it
      const statusRow = field(form, "asStatus")?.closest(".wod-cast-line");
      if (statusRow && state.mode === "free") statusRow.style.display = state.kind === "condition" ? "none" : "";
      const d = form.querySelector(".wod-cast-dur"); if (d) d.textContent = state.dur;
      if (state.mode !== "free") return;
      const cast = read(form);
      const needed = defaultNeeded({ onSelf: onSelfOf(form) });
      const extraT = Math.max(0, tg.length - 1);
      needsLine(form, needed + extraT + state.dur, [{ label: t("Flow.Base"), value: needed },
        ...(extraT ? [{ label: t("Flow.MoreTargets"), value: extraT }] : []), ...(state.dur ? [{ label: t("Duration"), value: state.dur }] : [])]);
      if (!Object.keys(cast.spheres).length) { out.textContent = t("PickSphere"); return; }
      const [lo, , hi] = difficultyRange(castDifficultyArgs(snapshot, cast));
      out.textContent = t("DiffRange", { lo, hi });
    };

    // Moving through the steps
    let dialogRef = null;
    const go = (form, step) => {
      state.step = step;
      form.querySelectorAll(".wod-cast-stepview").forEach((s) => { s.hidden = s.dataset.step !== step; });
      const path = state.mode ? STEPS[state.mode] : [];
      const i = path.indexOf(step);
      const nav = form.querySelector(".wod-cast-nav");
      if (nav) nav.hidden = step === "start";
      const next = form.querySelector(".wod-cast-next");
      if (next) next.hidden = i < 0 || i >= path.length - 1;
      const crumbs = form.querySelector(".wod-cast-crumbs");
      if (crumbs) crumbs.innerHTML = step === "start" ? "" : path.map((s, k) => `<span class="${k === i ? "on" : ""}">${k + 1}. ${esc(t(`Flow.Step.${s}`))}</span>`).join(" › ");
      // Cast works from any step once there's something to cast
      const castBtn = (dialogRef?.element ?? dialogRef)?.querySelector?.('button[data-action="cast"]');
      if (castBtn) castBtn.hidden = step === "start";
      refresh(form);
      // the window fits the step (a long step, then back to the short start)
      try { dialogRef?.setPosition?.({ height: "auto" }); } catch { /* not rendered yet */ }
    };
    let quickChoice = null;
    // nothing to cast yet: the start, an Effect not picked, no Sphere
    const notReady = (form) => {
      if (state.step === "start" || !state.mode) return t("Flow.PickStart");
      if (state.mode === "list" && !currentEntry(form)) return t("Flow.PickEffect");
      if (state.mode === "free" && !Object.keys(ownSpheres(form, null)).length) return t("PickSphere");
      return null;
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
          const why = notReady(form);
          if (why) { ui.notifications?.warn?.(why); throw new Error(why); }
          save = !!field(form, "save")?.checked;
          saveName = field(form, "saveName")?.value?.trim() ?? "";
          // a self-only Effect ignores picks; none picked = herself
          const entry = currentEntry(form);
          pickedTargets = selfOnlyEntry(entry) ? [] : tgtChosen(form).map((r) => r.actor);
          return read(form);
        },
      }],
      rejectClose: false,
      render: (_event, dialog) => {
        dialogRef = dialog;
        const form = (dialog.element ?? dialog)?.querySelector?.(".wod-cast-form");
        if (!form) return;
        // Enter casts only when there is something to cast (the search box handles its own Enter)
        form.addEventListener("keydown", (ev) => {
          if (ev.key !== "Enter" || ev.target?.tagName === "TEXTAREA" || ev.target?.classList?.contains("wod-cast-eff-q") || ev.target?.classList?.contains("wod-cast-fav-q")) return;
          const why = notReady(form);
          if (!why) return;
          ev.preventDefault();
          ev.stopPropagation();
          // on the way: Enter goes to the next step
          const next = form.querySelector(".wod-cast-next");
          if (state.mode && next && !next.hidden) next.click();
        }, true);
        // Favorites: found by typing (many favorites stay one line) — ↑ ↓ Enter, click; × removes one
        const favQ = form.querySelector(".wod-cast-fav-q");
        const favList = form.querySelector(".wod-cast-fav-list");
        let favActive = 0;
        function favShow() {
          if (!favQ || !favList) return;
          const words = favQ.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
          const hits = favorites.filter((f) => {
            const name = String(f.name ?? "").toLowerCase();
            const parts = name.split(/[^\p{L}\p{N}]+/u);
            return words.every((w) => name.startsWith(w) || parts.some((p) => p.startsWith(w)));
          });
          favList.innerHTML = hits.length
            ? hits.map((f) => `<div class="wod-cast-eff-item wod-cast-fav-item" data-id="${esc(f.id)}">★ ${esc(f.name)} <a class="wod-cast-start-drop" data-drop="${esc(f.id)}" title="${esc(t("RemoveTitle"))}">×</a></div>`).join("")
            : `<div class="hint">${esc(t("Flow.FavoriteNone"))}</div>`;
          favActive = 0;
          favList.querySelector(".wod-cast-fav-item")?.classList.add("active");
          favList.hidden = false;
        }
        const favPick = (id) => { quickChoice = id; dialog.close(); };
        if (favQ && favList) {
          favQ.addEventListener("focus", favShow);
          favQ.addEventListener("input", favShow);
          favQ.addEventListener("blur", () => { favList.hidden = true; });
          favQ.addEventListener("keydown", (ev) => {
            const items = [...favList.querySelectorAll(".wod-cast-fav-item")];
            if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
              ev.preventDefault();
              if (favList.hidden) return favShow();
              if (!items.length) return;
              items[favActive]?.classList.remove("active");
              favActive = (favActive + (ev.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
              items[favActive].classList.add("active");
              items[favActive].scrollIntoView({ block: "nearest" });
            } else if (ev.key === "Enter") {
              ev.preventDefault();
              ev.stopPropagation();
              if (!favList.hidden && items[favActive]) favPick(items[favActive].dataset.id);
            } else if (ev.key === "Escape" && !favList.hidden) {
              ev.preventDefault();
              ev.stopPropagation();
              favList.hidden = true;
            }
          });
          // mousedown keeps the box focused; × is handled by the click below, a name picks it
          favList.addEventListener("mousedown", (ev) => {
            const item = ev.target.closest(".wod-cast-fav-item");
            if (!item) return;
            ev.preventDefault();
            if (!ev.target.closest(".wod-cast-start-drop")) favPick(item.dataset.id);
          });
        }
        // Start: a new Effect (from the list / my own), or carry something on
        form.querySelector('[data-step="start"]')?.addEventListener("click", async (ev) => {
          const drop = ev.target.closest(".wod-cast-start-drop");
          if (drop) {
            ev.preventDefault();
            const q = drop.dataset.drop;
            if (q === "ritual") await game.wod?.combat?.abandonRitual?.(actor); // give the ritual up
            else if (q === "retry") await actor.unsetFlag?.("wodsystem", "castAttempt"); // give up the failed cast
            else {
              await WodCastDialog.forget(actor, q);
              const i = favorites.findIndex((f) => f.id === q);
              if (i >= 0) favorites.splice(i, 1);
              if (!favorites.length) form.querySelector(".wod-cast-fav-q")?.closest(".wod-cast-line")?.remove();
              else favShow();
              return;
            }
            drop.closest(".wod-cast-start-row")?.remove();
            return;
          }
          const btn = ev.target.closest(".wod-cast-start");
          if (!btn) return;
          ev.preventDefault();
          if (btn.dataset.go) {
            state.mode = btn.dataset.go;
            if (state.mode === "free") { const id = field(form, "effect"); if (id) id.value = ""; }
            go(form, STEPS[state.mode][0]);
            return;
          }
          quickChoice = btn.dataset.quick;
          dialog.close();
        });
        form.querySelector(".wod-cast-back")?.addEventListener("click", (ev) => {
          ev.preventDefault();
          const path = STEPS[state.mode] ?? [];
          const i = path.indexOf(state.step);
          go(form, i <= 0 ? "start" : path[i - 1]);
        });
        form.querySelector(".wod-cast-next")?.addEventListener("click", (ev) => {
          ev.preventDefault();
          if (state.mode === "list" && state.step === "successes" && !currentEntry(form)) {
            ui.notifications?.warn?.(t("Flow.PickEffect"));
            return;
          }
          const path = STEPS[state.mode] ?? [];
          go(form, path[Math.min(path.length - 1, path.indexOf(state.step) + 1)]);
        });
        // targets: pick from the dropdown → a tag; × → back in the dropdown
        form.querySelector(".wod-cast-tgt-add")?.addEventListener("change", (ev) => {
          const r = roster.find((x) => x.id === ev.target.value);
          if (r && !tgtChosen(form).some((x) => x.id === r.id)) form.querySelector(".wod-cast-tgt-tags")?.insertAdjacentHTML("beforeend", tgtTag(r));
          refresh(form);
        });
        // instruments: same pattern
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
          if (ev.target.closest('[data-step="start"]')) return;
          const x = ev.target.closest(".wod-cast-tag-x");
          if (x) {
            x.closest(".wod-cast-tag")?.remove();
            instSync();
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
        // The Effect: type to find it (only what her Spheres allow); ↑ ↓ Enter, or click; × clears it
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
        instSync();
        // a recast / favorite opens on its first step; otherwise the start
        go(form, state.mode ? STEPS[state.mode][0] : "start");
      },
    }).catch(() => null);
    if (!cast) {
      if (!quickChoice) return null;
      // try a failed cast again / carry the ritual on: nothing to set, declared as it is
      if (quickChoice === "retry" || quickChoice === "ritual") return { quick: quickChoice };
      // the last cast or a favorite: the workflow again, filled in from it
      const from = quickChoice === "last" ? WodCastDialog.lastCast(actor) : WodCastDialog.savedCasts(actor).find((c) => c.id === quickChoice)?.cast;
      if (!from) return null;
      return WodCastDialog.prompt(actor, { combat, casterCombatantId, targets: startTargets, prefill: from });
    }
    return { cast, save, saveName, targets: pickedTargets };
  }
}
