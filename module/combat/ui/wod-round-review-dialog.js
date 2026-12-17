import { WodCombatManager } from "../wod-combat-manager.js";
import { CombatSnapshot } from "../combat-snapshot.js";
import { WodVetoDetailDialog } from "./wod-veto-detail-dialog.js";
import { getVetoableItems } from "./veto-field-config.js";
import { WodRollAdjustDialog } from "./wod-roll-adjust-dialog.js";
import { equippedRangedWeapon } from "../domain/ranged-weapon.js";
import { sightsFor, describeSights } from "../../items/item-effects.js";
import { buildAdjustments, describeAdjustment, pendingOnly, setPlayerRequests, finalizeRoundAdjustments } from "../domain/combat-roll-adjustments.js";
import { castDifficulty, describeResult, CLASSIFICATIONS, martialRequirement, withBitOfSpirit, BELIEVABILITY, disbeliefMethods } from "../domain/cast-effect.js"; // PROP-009
import { castDifficultyArgs, fastCastExempt } from "../actions/cast-effect-action.js";
import { stepsLine } from "../../record/roll-steps.js";
import { sphereName, sphereRatings } from "../domain/mage-traits.js";
import { withFringe, fringeIgnored } from "../domain/target-reach.js";
import { loadEffectCatalog, reruleCast, rememberPicks, rememberedRulings, setRememberedRulings } from "../domain/effect-catalog.js"; // PROP-016
import { WodSettings } from "../../settings/wod-settings.js";
import { ensureCastStyles } from "./wod-cast-dialog.js";
import { castTotal } from "../domain/ritual.js";

/**
 * WodRoundReviewDialog — GM overview of all queued declarations before resolution.
 * STORY-063: Shows each declaration with attacker → target, pool, difficulty.
 * STORY-095: GM can adjust, remove, flag for pause, then click Resolve All.
 * STORY 9-5: Grouped by combatant (collapsible), per-action veto detail modal.
 */
export class WodRoundReviewDialog {

  /** Prevent multiple simultaneous dialog instances. */
  static _isOpen = false;

  /**
   * Open the review dialog for the current combat.
   * @param {Combat} combat
   * @returns {Promise<{ resolved: boolean, adjustments: Map, pauseOn: Set, vetos: Map }>}
   */
  static async open(combat) {
    if (WodRoundReviewDialog._isOpen) {
      return { resolved: false };
    }

    const queue = WodCombatManager.getActionQueue(combat);
    const defenseIntents = WodCombatManager.getDefenseIntents(combat);

    if (queue.length === 0) {
      ui.notifications?.info?.("No actions queued this round.");
      return { resolved: false };
    }

    WodRoundReviewDialog._isOpen = true;
    ensureCastStyles();
    // PROP-016: casts where the books disagree are rebuilt from the catalog with the GM's picks
    if (queue.some(d => d.cast?.effect?.id)) await loadEffectCatalog(); // ADR-017: catalog casts are rebuilt from it

    // Sort by initiative descending (resolution order)
    const sorted = [...queue].sort((a, b) => (b.initiative ?? 0) - (a.initiative ?? 0));

    // Build defense lookup: a character may declare several defenses (one per attack);
    // their roll adjustments are kept together under "defense:<combatantId>"
    const defenseMap = new Map(); // combatantId → { list, rollAdjustments }
    for (const d of defenseIntents) {
      const entry = defenseMap.get(d.combatantId) ?? { list: [], rollAdjustments: [] };
      entry.list.push(d);
      entry.rollAdjustments.push(...(d.rollAdjustments ?? []));
      defenseMap.set(d.combatantId, entry);
    }

    // Group by combatant
    const groups = WodRoundReviewDialog.#groupByCombatant(sorted, combat);

    // Headless mode (tests)
    // Every declaration's / defense's stored roll adjustments (player requests + GM entries)
    const storedList = [
      ...sorted.map(d => ({ key: d.id, entries: d.rollAdjustments ?? [] })),
      ...[...defenseMap].map(([id, d]) => ({ key: `defense:${id}`, entries: d.rollAdjustments })),
    ];

    if (typeof Dialog === "undefined") {
      // Nobody to deny anything: requests are approved, as on Resolve All
      const { rollAdjustments } = finalizeRoundAdjustments(storedList);
      return { resolved: true, adjustments: new Map(), pauseOn: new Set(), vetos: new Map(), rollAdjustments, massDamage: new Set(), castDecisions: new Map() };
    }

    return new Promise((resolve) => {
      let resolved = false;
      const adjustments = new Map(); // declarationId → { pool, difficulty }
      const pauseOn = new Set(); // declarationId set
      const removed = new Set(); // declarationId set
      const vetos = new Map(); // declarationId → Set<string> (vetoed field keys)
      // Roll adjustments: key (declaration id / "defense:<combatantId>") → final entries
      // (player requests approved / denied, GM additions)
      const rollAdjustments = new Map();
      const massDamage = new Set(); // declarationId set — GM: "this is mass damage"
      // PROP-009: casts — the GM's classification, successes needed, result approval / strength
      const castDecisions = new Map(); // declarationId → { vulgarity, needed, strength, approved, chartPick, aware }
      // PROP-016: the cast under the GM's book picks (HDYDT by default) — the same rebuild the resolution uses
      const ruledCast = (decl, d = castDecisions.get(decl.id) ?? {}) => {
        if (!decl.cast?.effect?.id) return decl.cast;
        const actor = combat.combatants?.get(decl.combatantId)?.actor;
        try { return reruleCast(decl.cast, d.rulingPicks ?? null, sphereRatings(actor?.system)); } catch { return decl.cast; }
      };
      const rulingsPending = (decl) => !!ruledCast(decl).effect?.rulingsPending;
      // A ritual carried on keeps its classification (the GM can change it)
      for (const decl of sorted) {
        const v = decl.actionId === "cast-effect" && decl.cast?.ritual?.continuing ? decl.cast.ritual.vulgarity : null;
        if (v) castDecisions.set(decl.id, { vulgarity: v });
      }
      // Project Lead 2026-12-16: more successes than her dice → a ritual over consecutive turns, if the GM allows it here
      const ritualNeeded = (decl, d = castDecisions.get(decl.id) ?? {}) => {
        if (decl.cast?.ritual?.continuing) return null;
        const cast = ruledCast(decl, d);
        const total = castTotal({ needed: d.needed ?? cast.needed, targets: (decl.cast.targets ?? []).length, area: !!decl.cast.area, extraDuration: decl.cast.extraDuration });
        const pool = adjustments.get(decl.id)?.pool ?? decl.pool;
        // the player chose a ritual (Project Lead 2026-12-16); the GM allows it in this fight or not
        return decl.cast.asRitual ? { total, pool } : null;
      };
      const ritualPending = (decl) => !!ritualNeeded(decl) && !castDecisions.get(decl.id)?.ritual;
      // Interference (M20 p.539): someone attacks the caster this round — the GM's tick, pre-ticked then
      const attacked = (decl) => sorted.some(x => !removed.has(x.id) && x.combatantId !== decl.combatantId
        && x.targetCombatantId === decl.combatantId && x.actionId !== "cast-effect");
      // PROP-016 (Project Lead 2026-12-16): the picked book needs Spheres the caster lacks
      const spheresUnmet = (decl) => !!ruledCast(decl).effect?.spheresUnmet;
      // HDYDT optional "A Bit of Spirit?" — on for this cast? (the GM's tick, else this mage's last choice)
      const bitOfSpirit = (decl, d = castDecisions.get(decl.id) ?? {}) => {
        if (!WodSettings.bitOfSpirit) return false;
        if (d.bitOfSpirit != null) return d.bitOfSpirit;
        return !!combat.combatants?.get(decl.combatantId)?.actor?.getFlag?.("wodsystem", "bitOfSpirit");
      };
      // HDYDT "I Disbelieve!" — the GM rates the illusion; no rating, no roll
      const illusionRow = (decl, d) => {
        const methods = disbeliefMethods(decl.cast.effect?.illusion);
        if (!methods.length) return "";
        if (!decl.cast.area && !(decl.cast.targets ?? []).some(t => t.actorId !== decl.actorId)) return "";
        const level = d.disbelief?.level ?? "";
        const method = methods.includes(d.disbelief?.method) ? d.disbelief.method : methods[0];
        return `<div class="wod-rr-cast-disbelief"><label title="${escHtml(ct("DisbeliefHint"))}">${escHtml(ct("Disbelief"))}
            <select class="wod-rr-disbelief-level"><option value="" ${level ? "" : "selected"}>${escHtml(ct("DisbeliefNone"))}</option>
            ${BELIEVABILITY.map(b => `<option value="${b.id}" ${b.id === level ? "selected" : ""}>${escHtml(ct(`Believability.${b.id}`))} (${b.difficulty})</option>`).join("")}</select></label>
          ${level ? `<select class="wod-rr-disbelief-method" ${methods.length > 1 ? "" : "disabled"}>${methods.map(m => `<option value="${m}" ${m === method ? "selected" : ""}>${escHtml(ct(`DisbeliefMethod.${m}`))}</option>`).join("")}</select>` : ""}
        </div>`;
      };
      const ritualRow = (decl, d) => {
        const r = decl.cast.ritual;
        const interference = (show) => show ? `<label title="${escHtml(ct("InterferenceHint"))}"><input type="checkbox" class="wod-rr-cast-interference" ${(d.interference ?? attacked(decl)) ? "checked" : ""}> ${escHtml(ct("Interference"))}</label>` : "";
        if (r?.continuing) {
          return `<div class="wod-rr-cast-ritual">🕯 ${escHtml(ct("RitualProgress", { successes: r.successes, total: r.total, rolls: r.rolls, max: r.maxRolls, penalty: r.penalty }))}
            ${r.holding ? `<span style="color:#b8742a">${escHtml(ct("RitualHolding"))}</span>` : ""} ${interference(true)}</div>`;
        }
        const need = ritualNeeded(decl, d);
        if (!need) return "";
        const btn = (v, label) => `<button type="button" class="wod-rr-cast-ritual-pick" data-ritual="${v}" style="width:auto; padding:0 8px; line-height:1.6; ${d.ritual === v ? "font-weight:bold; border-width:2px" : ""}">${escHtml(label)}</button>`;
        return `<div class="wod-rr-cast-ritual" title="${escHtml(ct("RitualHint"))}">🕯 ${escHtml(ct("Ritual", need))}
          ${btn("allow", ct("RitualAllow"))} ${btn("deny", ct("RitualDeny"))}
          ${d.ritual ? "" : `<span class="wod-rr-cast-pending" style="color:#b8742a">${escHtml(ct("RitualPick"))}</span>`}
          ${interference(d.ritual === "allow")}</div>`;
      };
      // Fast-casting (+1 in a fight) doesn't apply to martial-arts / Do practitioners or weapon instruments (C 2214–2216)
      const fastCastRow = (decl, d) => {
        if (decl.cast?.fastCast === false) return "";
        const actor = combat.combatants?.get(decl.combatantId)?.actor;
        let detected = false;
        try { detected = fastCastExempt(CombatSnapshot.from(actor), decl.cast); } catch { /* partial data */ }
        const on = d.noFastCast ?? decl.cast?.weaponInstrument ?? detected;
        return `<div class="wod-rr-cast-fastcast"><label title="${escHtml(ct("NoFastCastHint"))}"><input type="checkbox" class="wod-rr-cast-nofast" ${on ? "checked" : ""}> ${escHtml(ct("NoFastCast"))}</label>
          ${detected && d.noFastCast == null ? `<span class="hint">${escHtml(ct("NoFastCastDetected"))}</span>` : ""}</div>`;
      };
      // M20 p.543: a target on the fringes of the senses (under cover, far away, fog, forest) is +1 — the GM says when
      const fringeRow = (decl, d) => {
        const actor = combat.combatants?.get(decl.combatantId)?.actor;
        const ignored = fringeIgnored(sphereRatings(actor?.system));
        return `<div class="wod-rr-cast-fringe"><label title="${escHtml(ct("FringeHint"))}"><input type="checkbox" class="wod-rr-cast-fringe-box" ${d.fringe ? "checked" : ""}> ${escHtml(ct("Fringe"))}</label>
          ${d.fringe && ignored ? `<span class="hint">${escHtml(ct("FringeIgnored"))}</span>` : ""}</div>`;
      };
      const spiritRow = (decl, d) => {
        if (!WodSettings.bitOfSpirit) return "";
        const on = bitOfSpirit(decl, d);
        const actor = combat.combatants?.get(decl.combatantId)?.actor;
        const has = sphereRatings(actor?.system)?.spirit ?? 0;
        return `<div class="wod-rr-cast-spirit"><label title="${escHtml(ct("SpiritHint"))}"><input type="checkbox" class="wod-rr-cast-spirit-box" ${on ? "checked" : ""}> ${escHtml(ct("Spirit"))}</label>
          ${on && has < 2 ? `<span style="color:#b8742a">⚠ ${escHtml(ct("SpiritMissing", { has }))}</span>` : ""}</div>`;
      };
      const castInfo = (decl) => {
        const d = castDecisions.get(decl.id) ?? {};
        const vulgarity = d.vulgarity ?? null;
        let built = null;
        // PROP-014: the GM's place on the Gauntlet chart sets a Spirit Effect's difficulty
        let cast = ruledCast(decl, d);
        if (d.noFastCast != null) cast = { ...cast, weaponInstrument: !!d.noFastCast };
        cast = withFringe(cast, !!d.fringe, sphereRatings(combat.combatants?.get(decl.combatantId)?.actor?.system));
        if (bitOfSpirit(decl, d)) cast = withBitOfSpirit(cast);
        // PROP-016 (19-4): a Mind Effect's base difficulty with the GM's calls (who the targets are; subtle / blatant)
        const mindBase = WodCombatManager.mindDifficultyFor(combat, decl, cast, d);
        if (mindBase !== undefined) { cast = { ...cast }; if (mindBase) cast.difficultyBase = mindBase; else delete cast.difficultyBase; }
        const rows = cast.effect?.chartRows;
        if (rows?.length && d.chartPick != null && cast.effect.difficulty === "gauntlet" && rows[d.chartPick]) {
          cast = { ...cast, difficultyBase: { value: rows[d.chartPick].difficulty, label: ct("Gauntlet", { label: rows[d.chartPick].label }) } };
        }
        // a GM-placed chart row sets what it needs (as the resolution does), unless the GM typed a number
        if (rows?.length && d.chartPick != null && rows[d.chartPick] && cast.effect?.chart && cast.effect.chartBy === "gm" && d.needed == null) {
          cast = { ...cast, needed: rows[d.chartPick].value };
        }
        try {
          const actor = combat.combatants?.get(decl.combatantId)?.actor;
          built = castDifficulty({ ...castDifficultyArgs(CombatSnapshot.from(actor), cast), vulgarity: vulgarity ?? "coincidental",
            sphereLabel: (k) => sphereName(actor?.system, k) });
        } catch { /* partial data */ }
        return { d, vulgarity, built, cast };
      };
      const storedAdjustments = (key) => key.startsWith("defense:")
        ? (defenseMap.get(key.slice(8))?.rollAdjustments ?? [])
        : (sorted.find(d => d.id === key)?.rollAdjustments ?? []);
      const currentAdjustments = (key) => rollAdjustments.get(key) ?? storedAdjustments(key);
      const escHtml = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
      // One compact chip per adjustment: "+2 dice on attack (Forces 2) ✓ ✗". Player requests
      // not denied are approved on Resolve All; ✓ / ✗ decide one now.
      const CHIP_STYLE = {
        approved: "border-color:#4a7c3a; background:rgba(74,124,58,0.15)",
        denied: "border-color:#777; opacity:0.55; text-decoration:line-through",
        pending: "border-color:#b8742a; border-style:dashed",
      };
      const adjSummary = (key, targetLabel) => currentAdjustments(key).map(e => {
        const text = escHtml(describeAdjustment(e, { targetLabel }));
        const who = e.by === "gm" ? "GM" : (e.status === "pending" ? "request — approved on Resolve unless denied" : `request ${e.status}`);
        const buttons = e.by === "gm" ? "" : `
          <a class="wod-rr-chip-btn" data-key="${escHtml(key)}" data-entry-id="${escHtml(e.id)}" data-status="approved" title="Approve" style="${e.status === "approved" ? "font-weight:bold" : "opacity:0.6"}">✓</a>
          <a class="wod-rr-chip-btn" data-key="${escHtml(key)}" data-entry-id="${escHtml(e.id)}" data-status="denied" title="Deny" style="${e.status === "denied" ? "font-weight:bold" : "opacity:0.6"}">✗</a>`;
        return `<span class="wod-rr-chip" title="${escHtml(who)}" style="display:inline-flex; gap:3px; align-items:center; border:1px solid; border-radius:8px; padding:0 5px; margin:1px 2px; font-size:0.8em; line-height:1.5; ${CHIP_STYLE[e.status] ?? ""}">${e.by === "gm" ? "<b>GM</b> " : ""}${text}${buttons}</span>`;
      }).join("");
      const totalPending = () => storedList.reduce((n, { key }) => n + pendingOnly(currentAdjustments(key)).length, 0);
      const hasPlayerRequests = storedList.some(({ entries }) => entries.some(e => e.by !== "gm"));

      const finish = async (doResolve) => {
        if (resolved) return;
        if (doResolve) {
          // PROP-016: where HDYDT contradicts itself there's no default — the GM must pick first
          const undecided = sorted.filter(d => d.actionId === "cast-effect" && d.cast && !removed.has(d.id) && rulingsPending(d));
          if (undecided.length) {
            ui.notifications?.warn?.(game.i18n.format("WODSYSTEM.Combat.Cast.Review.RulingsPending", { n: undecided.length }));
            return;
          }
          // …and a ritual in a fight is the GM's call (Project Lead 2026-12-16)
          const ritualUndecided = sorted.filter(d => d.actionId === "cast-effect" && d.cast && !removed.has(d.id) && ritualPending(d));
          if (ritualUndecided.length) {
            ui.notifications?.warn?.(game.i18n.format("WODSYSTEM.Combat.Cast.Review.RitualBlock", { n: ritualUndecided.length }));
            return;
          }
          // …and a book whose Spheres the caster lacks can't be cast: pick another book, or remove the cast
          const unmet = sorted.filter(d => d.actionId === "cast-effect" && d.cast && !removed.has(d.id) && spheresUnmet(d));
          if (unmet.length) {
            ui.notifications?.warn?.(game.i18n.format("WODSYSTEM.Combat.Cast.Review.SpheresUnmetBlock", { n: unmet.length }));
            return;
          }
          // Undecided requests are approved on Resolve All: say so once before rolling
          const pending = totalPending();
          if (pending > 0) {
            const ok = await Dialog.confirm({
              title: "Undecided bonus requests",
              content: `<p>${pending} bonus request${pending !== 1 ? "s are" : " is"} still undecided and will be <strong>approved</strong>. Resolve the round?</p>`,
              yes: () => true, no: () => false, defaultYes: true,
            }).catch(() => false);
            if (!ok || resolved) return; // back to the review (or it was closed meanwhile)
          }
          // 19-3: "Remember for this world" — save these casts' picks once the GM has committed to rolling
          // (they then apply to this round too)
          const toRemember = sorted.filter(d => d.actionId === "cast-effect" && d.cast && ruledCast(d).effect?.rulings?.length && !removed.has(d.id) && castDecisions.get(d.id)?.rememberRulings);
          if (toRemember.length) {
            let map = rememberedRulings();
            for (const d of toRemember) map = rememberPicks(ruledCast(d).effect, map);
            setRememberedRulings(map);
            try { await WodSettings.setBookRulings(map); } catch (err) { console.warn("WoD | could not save book rulings", err); }
          }
          // "A Bit of Spirit?": the character keeps the GM's tick for her later casts
          for (const d of sorted) {
            const tick = castDecisions.get(d.id)?.bitOfSpirit;
            if (d.actionId !== "cast-effect" || removed.has(d.id) || tick == null) continue;
            try { await combat.combatants?.get(d.combatantId)?.actor?.setFlag?.("wodsystem", "bitOfSpirit", !!tick); } catch (err) { console.warn("WoD | could not save A Bit of Spirit?", err); }
          }
          const unclassified = sorted.filter(d => d.actionId === "cast-effect" && d.cast && !removed.has(d.id) && !castDecisions.get(d.id)?.vulgarity);
          if (unclassified.length) {
            ui.notifications?.warn?.(game.i18n.format("WODSYSTEM.Combat.Cast.Review.Unclassified", { n: unclassified.length }));
          }
          const { rollAdjustments: finalAdj } = finalizeRoundAdjustments(storedList, rollAdjustments);
          rollAdjustments.clear();
          for (const [k, v] of finalAdj) rollAdjustments.set(k, v);
        }
        resolved = true;
        WodRoundReviewDialog._isOpen = false;
        try { dialog.close(); } catch (_) {}

        // Apply removals
        for (const id of removed) {
          await WodCombatManager.removeQueuedAction(combat, id);
        }

        // Unclassified casts count as coincidental (warned on Resolve All)
        for (const decl of sorted.filter(d => d.actionId === "cast-effect" && d.cast)) {
          const cur = castDecisions.get(decl.id) ?? {};
          castDecisions.set(decl.id, { vulgarity: "coincidental", ...cur,
            // interference as shown (pre-ticked when the caster is attacked this round)
            ...((decl.cast.ritual?.continuing || cur.ritual === "allow") && cur.interference == null ? { interference: attacked(decl) } : {}) });
        }
        resolve({ resolved: doResolve, adjustments, pauseOn, vetos, rollAdjustments, massDamage, castDecisions });
      };

      const ct = (k, data) => (data ? game.i18n.format(`WODSYSTEM.Combat.Cast.Review.${k}`, data) : game.i18n.localize(`WODSYSTEM.Combat.Cast.Review.${k}`));
      // PROP-014: extra targets (not for an area) and Duration levels are added before the roll
      const extrasNeeded = (decl) => (decl.cast.area ? 0 : Math.max(0, (decl.cast.targets?.length ?? 1) - 1)) + (Number(decl.cast.extraDuration) || 0);
      const effectLine = (decl, d) => {
        const e = decl.cast.effect;
        if (!e) return "";
        const rows = e.chartRows ?? [];
        const gmChart = rows.length && (e.difficulty === "gauntlet" || (e.chart && e.chartBy === "gm"));
        const pick = d.chartPick ?? e.chartPick ?? Math.max(0, rows.findIndex(r => r.default));
        return `<div class="wod-rr-cast-effect">${ct("Effect", { name: escHtml(e.name) })}
          <span class="hint">${escHtml(ct("EffectBase", { n: e.base, why: e.baseLabel ?? "", src: e.baseSource ?? "" }))}</span>
          ${e.proposed ? `<span style="color:#b8742a">${escHtml(ct("EffectProposed"))}</span>` : ""}
          ${e.mechanicBuilt === false ? `<span class="hint">${escHtml(ct("EffectGmApplies"))}</span>` : ""}
          ${gmChart ? `<label>${ct("Place")} <select class="wod-rr-cast-chart">${rows.map((r, i) => `<option value="${i}" ${i === pick ? "selected" : ""}>${escHtml(`${r.label} (diff ${r.difficulty ?? "—"}, ${r.value} succ.)`)}</option>`).join("")}</select></label>` : ""}
        </div>`;
      };
      // PROP-016: "⚖ The books disagree" — one line per ruling, each book's version with its citation
      const rulingsRow = (decl, d) => {
        const rulings = decl.cast.effect?.rulings ?? [];
        if (!rulings.length) return "";
        const unmet = decl.cast.effect?.spheresUnmet
          ? `<div class="wod-rr-cast-pending" style="color:#b8742a">⚠ ${escHtml(ct("SpheresUnmet"))}</div>` : "";
        const lines = rulings.map(r => {
          const opts = r.options.map(o => {
            const tip = [o.cite, o.quote ? `“${o.quote}”` : ""].filter(Boolean).join(" — ");
            const isDef = o.id === r.default;
            return `<label class="wod-rr-ruling-opt" ${tip ? `data-tooltip="${escHtml(tip)}" data-tooltip-direction="UP"` : ""} style="margin-right:8px; cursor:pointer">
              <input type="radio" class="wod-rr-ruling" name="rr-ruling-${escHtml(decl.id)}-${escHtml(r.id)}" data-ruling="${escHtml(r.id)}" value="${escHtml(o.id)}" ${r.picked === o.id ? "checked" : ""}>
              ${escHtml(o.label)}${isDef ? ` <span class="hint">${escHtml(ct("RulingDefault"))}</span>` : ""}</label>`;
          }).join("");
          return `<div class="wod-rr-ruling-line"><span>${escHtml(r.label)}:</span> ${opts}
            ${r.remembered ? `<span class="hint">${escHtml(ct("RulingRemembered"))}</span>` : ""}
            ${r.pending ? `<span class="wod-rr-cast-pending" style="color:#b8742a">${escHtml(ct("RulingPick"))}</span>` : ""}</div>`;
        }).join("");
        return `<div class="wod-rr-cast-rulings"><strong>⚖ ${escHtml(ct("Rulings"))}</strong>
          <i class="fas fa-circle-info" data-tooltip="${escHtml(ct("RulingsHint"))}" data-tooltip-direction="UP" style="cursor:help; opacity:0.75"></i>${lines}${unmet}
          <label class="wod-rr-ruling-remember-label" title="${escHtml(ct("RememberHint"))}"><input type="checkbox" class="wod-rr-ruling-remember" ${d.rememberRulings ? "checked" : ""}> ${escHtml(ct("Remember"))}</label></div>`;
      };
      // PROP-016 (19-4): who the Mind Effect's targets are — the system only knows a mage from her Arete
      const mindRow = (decl, d) => {
        const e = decl.cast.effect;
        if (e?.difficulty !== "targetWillpower") return "";
        // not under the Mind rule (Binding a Spirit: just the spirit's Willpower)
        if (!(e.procedures && "mindDifficulty" in e.procedures) && !((Number(decl.cast.spheres?.mind) || 0) > 0)) return "";
        const others = (decl.cast.targets ?? []).filter(t => t.actorId !== decl.actorId);
        if (!others.length && !decl.cast.area) return "";
        const hd = e.procedures?.mindDifficulty === "hdydt";
        const several = !!decl.cast.area || others.length > 1;
        const tiers = ["", "ordinary", "mage", ...(hd && !several ? ["elder"] : [])];
        const tier = d.mindTier ?? "";
        return `<div class="wod-rr-cast-mind"><label title="${escHtml(ct("MindTierHint"))}">${escHtml(ct("MindTier"))}
            <select class="wod-rr-mind-tier">${tiers.map(v => `<option value="${v}" ${v === tier ? "selected" : ""}>${escHtml(ct(`MindTierName.${v || "auto"}`))}</option>`).join("")}</select></label>
          ${hd && several ? `<label title="${escHtml(ct("MindBlatantHint"))}"><input type="checkbox" class="wod-rr-mind-blatant" ${d.blatant ? "checked" : ""}> ${escHtml(ct("MindBlatant"))}</label>` : ""}
          <label title="${escHtml(ct("MindCompelHint"))}"><input type="checkbox" class="wod-rr-mind-compel" ${d.compel ? "checked" : ""}> ${escHtml(ct("MindCompel"))}</label>
        </div>`;
      };
      // PROP-016: HDYDT martial-arts feats need the training (Deep Techniques, p.59) — a warning for the GM,
      // since the rule only applies when the Effect is focused through martial arts
      const trainingRow = (decl) => {
        const e = decl.cast.effect;
        if (!e?.martialPart) return "";
        const actor = combat.combatants?.get(decl.combatantId)?.actor;
        let check;
        try {
          const sys = CombatSnapshot.from(actor).system ?? {};
          const highest = Math.max(0, ...Object.values(decl.cast.spheres ?? {}).map(Number).filter(Number.isFinite));
          check = martialRequirement({ part: e.martialPart, rule: e.procedures?.martialMinimum ?? "deep",
            abilities: sys.abilities, attributes: sys.attributes, highest });
        } catch { return ""; }
        if (check.ok) return "";
        return `<div class="wod-rr-cast-training" style="color:#b8742a" title="${escHtml(ct("TrainingHint"))}">⚠ ${escHtml(ct("Training", { reason: check.reason }))}</div>`;
      };
      const castDetails = (rawDecl) => {
        const { d, vulgarity, built, cast } = castInfo(rawDecl);
        const decl = { ...rawDecl, cast };
        const needed = d.needed ?? decl.cast.needed ?? 1;
        const kind = decl.cast.result?.kind ?? "other";
        const strengthText = (kind === "hinder" || kind === "help")
          ? ct("Strength", { what: describeResult({ ...decl.cast.result, strength: 0 }).replace(/ [+−]0.*/, "") }) : "";
        return `
          <div class="wod-rr-cast-class">
            ${CLASSIFICATIONS.map(v => `<button type="button" class="wod-rr-cast-v ${vulgarity === v ? "active" : ""}" data-v="${v}" title="${escHtml(ct(`Class.${v}`))}" style="width:auto; padding:0 8px; line-height:1.6; ${vulgarity === v ? "font-weight:bold; border-width:2px" : ""}">${ct(`ClassShort.${v}`)}</button>`).join("")}
            <span class="${vulgarity ? "" : "wod-rr-cast-pending"}" style="${vulgarity ? "" : "color:#b8742a"}">${vulgarity ? "" : ct("NotClassified")}</span>
            <i class="fas fa-circle-info wod-rr-cast-rules" data-tooltip="${escHtml(ct("ClassRules"))}" data-tooltip-direction="UP" style="cursor:help; opacity:0.75"></i>
          </div>
          ${decl.cast.effect?.vulgarity ? `<div class="wod-rr-cast-vhint hint">${escHtml(ct("ClassHint", { v: ct(`ClassName.${decl.cast.effect.vulgarity}`), note: decl.cast.effect.vulgarityNote ?? "" }))}</div>` : ""}
          ${ritualRow(rawDecl, d)}
          ${rulingsRow(decl, d)}
          ${mindRow(decl, d)}
          ${trainingRow(decl)}
          ${fastCastRow(decl, d)}
          ${fringeRow(decl, d)}
          ${spiritRow(decl, d)}
          ${illusionRow(decl, d)}
          <div class="wod-rr-cast-diffline hint">${escHtml(built ? stepsLine(built.steps, "difficulty") : "")}</div>
          ${effectLine(decl, d)}
          ${decl.cast.effect?.resist === "willpower" && (decl.cast.targets ?? []).some(t => t.actorId !== decl.actorId) ? `<div class="wod-rr-cast-aware"><label title="${escHtml(ct("AwareHint"))}"><input type="checkbox" class="wod-rr-cast-aware-box" ${d.aware !== false ? "checked" : ""}> ${ct("Aware")}</label></div>` : ""}
          <div class="wod-rr-cast-needs">${ct("Needs")} <a class="wod-rr-cast-step" data-step="needed" data-d="-1">−</a> <strong>${needed}</strong> <a class="wod-rr-cast-step" data-step="needed" data-d="1">+</a>
            ${extrasNeeded(decl) ? `<span>${escHtml(ct("NeedsTotal", { extra: extrasNeeded(decl), total: needed + extrasNeeded(decl) }))}</span>` : ""}
            <span class="hint">${ct("NeedsHint")}</span></div>
          <div class="wod-rr-cast-result">${ct("OnSuccess")} <strong>${escHtml(describeResult(decl.cast.result))}</strong>
            ${strengthText ? `<span class="hint">${escHtml(strengthText)}</span>` : ""}
            <span class="hint">${escHtml(ct(decl.cast.effect && decl.cast.effect.mechanicBuilt === false ? "AppliesGm" : "AppliesAuto"))}</span>
          </div>`;
      };
      const castSpheres = (decl) => {
        const actor = combat.combatants?.get(decl.combatantId)?.actor;
        return Object.entries(ruledCast(decl).spheres ?? {}).map(([k, v]) => `${sphereName(actor?.system, k)} ${v}`).join(", ");
      };
      const castRow = (decl) => {
        const { built } = castInfo(decl);
        const sph = castSpheres(decl);
        const extras = [
          decl.cast.quintessence ? ct("QuintessenceN", { n: decl.cast.quintessence }) : "",
          decl.cast.willpower ? ct("Willpower") : "",
          decl.cast.extraDuration ? ct("ExtraDuration", { n: decl.cast.extraDuration }) : "",
        ].filter(Boolean).join(" · ");
        return `
          <div class="wod-rr-row wod-rr-cast" data-decl-id="${decl.id}">
            <div class="wod-rr-who">
              <strong>${escHtml(decl.attackerName ?? "?")}</strong> ✦ → <strong>${escHtml((decl.cast.targets ?? []).map(t => t.name).join(", ") || "—")}</strong>
              <span class="wod-rr-action">${escHtml(sph)}</span>
              ${decl.cast.note ? `<em>“${escHtml(decl.cast.note)}”</em>` : ""}
            </div>
            <div class="wod-rr-details">
              <label>${escHtml(ct("Pool"))} <input type="number" class="wod-rr-pool" value="${Number(decl.pool) || 0}"></label>
              <label>${escHtml(ct("Diff"))} <input type="number" class="wod-rr-diff" value="${built?.difficulty ?? decl.difficulty ?? 6}" min="3" max="10"></label>
              ${extras ? `<span class="hint">${escHtml(extras)}</span>` : ""}
            </div>
            <div class="wod-rr-cast-body">${castDetails(decl)}</div>
            <div class="wod-rr-controls">
              <label class="wod-rr-pause-label" title="${escHtml(ct("PauseHint"))}"><input type="checkbox" class="wod-rr-pause"> ${escHtml(ct("Pause"))}</label>
              <button class="wod-rr-remove">✕</button>
            </div>
          </div>`;
      };

      // Build grouped HTML
      const groupsHtml = groups.map((group, gIdx) => {
        const rowsHtml = group.declarations.map(decl => {
          if (decl.actionId === "cast-effect" && decl.cast) return castRow(decl);
          let targetName = "—";
          try { targetName = combat.combatants?.get(decl.targetCombatantId)?.name ?? "—"; } catch { /* invalid id */ }
          const defense = defenseMap.get(decl.targetCombatantId);
          const defLabel = defense
            ? defense.list.map(d => `${d.defenseActionId} (${Number(d.allocatedPool ?? d.pool) || 0}d/${Number(d.difficulty) || 6})`).join(", ")
              + (defense.list.some(d => d.isDesperateDefense) ? "" : (defense.list.length > 1 ? " — one attack each" : " — one attack"))
            : "None";

          const poolVal = Number(typeof decl.allocatedPool === "number" ? decl.allocatedPool : decl.pool) || 0;
          const diffVal = Number(decl.difficulty) || 6;
          const hasVetoables = getVetoableItems(decl).length > 0;
          // "Mass dmg" only matters against an Earthbound's location reliquary (only mass damage
          // harms it) — the box shows only for attacks on such a target
          let massMatters = false;
          try {
            const targetActor = combat.combatants?.get(decl.targetCombatantId)?.actor;
            massMatters = !!targetActor && CombatSnapshot.from(targetActor).capabilities?.reliquarySoak === "location";
          } catch { /* no target / partial data */ }
          // A sight changes the difficulty when the shot rolls (it needs the Aim spent on it):
          // shown here so the GM approves what will be rolled (ADR-017)
          let sightNote = "";
          if (decl.actionId === "attack-ranged") {
            try {
              const snap = CombatSnapshot.from(combat.combatants?.get(decl.combatantId)?.actor);
              sightNote = describeSights(sightsFor(snap.items ?? [], equippedRangedWeapon(snap.items ?? [], decl.weaponKey ?? null)));
            } catch { /* no attacker / partial data */ }
          }

          return `
            <div class="wod-rr-row" data-decl-id="${decl.id}">
              <div class="wod-rr-who">
                <strong>${decl.attackerName ?? "?"}</strong> → <strong>${targetName}</strong>
                <span class="wod-rr-action">${decl.maneuverLabel ?? decl.actionId}${decl.ammoName ? ` (${foundry.utils?.escapeHTML?.(String(decl.ammoName)) ?? decl.ammoName})` : ""}</span>
              </div>
              <div class="wod-rr-details">
                <label>Pool <input type="number" class="wod-rr-pool" value="${poolVal}"></label>
                <label>Diff <input type="number" class="wod-rr-diff" value="${diffVal}" min="3" max="10"></label>
                <span class="wod-rr-dmgtype">${decl.damageType ?? ""}</span>
              </div>
              ${sightNote ? `<div class="wod-rr-sight" title="Applied when the shot rolls, if aimed long enough">Sight: ${escHtml(sightNote)}</div>` : ""}
              <div class="wod-rr-defense">Defense: ${defLabel}
                ${defense ? `<button class="wod-rr-adjust" data-adj-key="defense:${decl.targetCombatantId}" data-adj-kind="defense" data-adj-self="${targetName}" title="Add your own dice / difficulty changes on ${escHtml(targetName)}'s defense and soak, or on the incoming attack (approve / deny player requests with ✓ ✗ on their chips)">+ GM adj.</button>` : ""}</div>
              ${defense ? `<div class="wod-rr-adj" data-adj-summary="defense:${decl.targetCombatantId}" data-adj-label="attacker's">${adjSummary(`defense:${decl.targetCombatantId}`, "attacker's")}</div>` : ""}
              <div class="wod-rr-adjline">
                <button class="wod-rr-adjust" data-adj-key="${decl.id}" data-adj-kind="attack" data-adj-self="${decl.attackerName ?? "?"}" data-adj-other="${targetName}" title="Add your own dice / difficulty changes on this attack, its damage, or the target's defense and soak (approve / deny player requests with ✓ ✗ on their chips)">+ GM adj.</button>
                <span class="wod-rr-adj" data-adj-summary="${decl.id}" data-adj-label="${escHtml(targetName)}'s">${adjSummary(decl.id, `${targetName}'s`)}</span>
              </div>
              <div class="wod-rr-controls">
                ${hasVetoables ? `<button class="wod-rr-veto" title="Veto sub-effects"><i class="fas fa-sliders-h"></i></button>` : ""}
                <span class="wod-rr-veto-badge" style="display:none"></span>
                <label class="wod-rr-pause-label" title="Stop just before this action rolls, after everything before it has resolved, so you can change its pool and difficulty in light of what just happened (or skip it)."><input type="checkbox" class="wod-rr-pause"> Pause</label>
                ${massMatters ? `<label class="wod-rr-mass-label" title="${escHtml(targetName)}'s reliquary is a location: only mass damage (a bomb, fire, a collapse, a magical cataclysm...) can harm it. Tick it if this attack counts as mass damage (explosives and area weapons already do)."><input type="checkbox" class="wod-rr-mass"> Mass dmg</label>` : ""}
                <button class="wod-rr-remove">✕</button>
              </div>
            </div>`;
        }).join("");

        const actionCount = group.declarations.length;
        const collapsed = "";

        return `
          <div class="wod-rr-group ${collapsed}" data-group-idx="${gIdx}">
            <div class="wod-rr-group-header">
              <span class="wod-rr-group-toggle"><i class="fas fa-chevron-right"></i></span>
              <strong>${group.combatantName}</strong>
              <span class="wod-badge wod-badge-active">${actionCount}</span>
              <span class="wod-rr-group-init">Init ${group.initiative}</span>
            </div>
            <div class="wod-rr-group-body">${rowsHtml}</div>
          </div>`;
      }).join("");

      const content = `
        <div class="wod-palette wod-rr-container">
          <div class="wod-pal-header">
            <strong>Round ${combat.round ?? "?"}</strong>
            <span class="wod-badge wod-badge-active">${sorted.length} action${sorted.length !== 1 ? "s" : ""}</span>
            ${hasPlayerRequests ? `<span class="wod-rr-bulk" style="margin-left:auto; font-size:0.85em; display:inline-flex; gap:4px; align-items:center;">
              Bonus requests:
              <button type="button" class="wod-rr-approve-all" style="line-height:1.2; padding:0 6px; width:auto" title="Approve every player request this round">✓ Approve all</button>
              <button type="button" class="wod-rr-deny-all" style="line-height:1.2; padding:0 6px; width:auto" title="Deny every player request this round">✗ Deny all</button>
            </span>` : ""}
          </div>
          <div class="wod-rr-rows">${groupsHtml}</div>
        </div>`;

      // Resolve All must not close the window by itself: the "undecided requests" warning can
      // send the GM back to the review. finish() closes it once the round really resolves.
      class ReviewDialog extends Dialog {
        submit(button, event) {
          if (button === this.data?.buttons?.resolve) return button.callback?.(this.element, event);
          return super.submit(button, event);
        }
      }
      const dialog = new ReviewDialog({
        title: `Round ${combat.round} — Review Declarations`,
        content,
        buttons: {
          resolve: {
            icon: '<i class="fas fa-play"></i>',
            label: "Resolve All",
            callback: () => finish(true),
          },
          cancel: {
            icon: '<i class="fas fa-times"></i>',
            label: "Cancel Round",
            callback: () => finish(false),
          },
        },
        close: () => { if (!resolved) { resolved = true; WodRoundReviewDialog._isOpen = false; resolve({ resolved: false }); } },
      }, {
        classes: ["wod", "round-review-dialog"],
        width: 640,
        height: "auto",
        resizable: true,
      });

      dialog.render(true);

      // Attach listeners after render
      const attachInterval = setInterval(() => {
        let el = dialog.element?.[0] ?? dialog.element;
        if (el?.jquery) el = el[0];
        if (!el || typeof el.addEventListener !== "function") return;
        clearInterval(attachInterval);

        // Keep the window as tall as its content: "auto" height is measured only once, at the
        // first render — chips, a collapsed / expanded group or a veto badge change it later
        let fitQueued = false;
        const fit = () => {
          if (fitQueued) return;
          fitQueued = true;
          requestAnimationFrame(() => {
            fitQueued = false;
            try { dialog.setPosition({ height: "auto" }); } catch { /* closed meanwhile */ }
          });
        };
        const body = el.querySelector(".wod-rr-container");
        if (body && typeof MutationObserver !== "undefined") {
          new MutationObserver(fit).observe(body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style"] });
        }
        fit();

        // Group toggle (collapse/expand)
        el.querySelectorAll(".wod-rr-group-header").forEach(header => {
          header.addEventListener("click", (e) => {
            // Don't toggle when clicking buttons inside header
            if (e.target.closest("button")) return;
            const group = header.closest(".wod-rr-group");
            group?.classList.toggle("collapsed");
          });
        });

        const refreshChips = (key) => {
          el.querySelectorAll(`[data-adj-summary="${CSS.escape(key)}"]`).forEach(span => {
            span.innerHTML = adjSummary(key, span.dataset.adjLabel ?? "target's");
          });
        };

        // ✓ / ✗ on a chip: decide one request
        el.addEventListener("click", (ev) => {
          const btn = ev.target.closest?.(".wod-rr-chip-btn");
          if (!btn) return;
          ev.preventDefault();
          const { key, entryId, status } = btn.dataset;
          rollAdjustments.set(key, currentAdjustments(key).map(e => (e.id === entryId ? { ...e, status } : e)));
          refreshChips(key);
        });

        // Approve all / Deny all
        const setAll = (status) => {
          for (const { key } of storedList) {
            const list = currentAdjustments(key);
            if (!list.some(e => e.by !== "gm")) continue;
            rollAdjustments.set(key, setPlayerRequests(list, status));
            refreshChips(key);
          }
        };
        el.querySelector(".wod-rr-approve-all")?.addEventListener("click", () => setAll("approved"));
        el.querySelector(".wod-rr-deny-all")?.addEventListener("click", () => setAll("denied"));

        // Roll adjustments (± buttons): approve / deny requests, add GM adjustments
        el.querySelectorAll(".wod-rr-adjust").forEach(btn => {
          btn.addEventListener("click", async () => {
            const key = btn.dataset.adjKey;
            const kind = btn.dataset.adjKind;
            const result = await WodRollAdjustDialog.prompt({
              kind, review: true,
              selfName: btn.dataset.adjSelf ?? "", otherName: btn.dataset.adjOther ?? "",
              entries: currentAdjustments(key),
            });
            if (!result) return;
            rollAdjustments.set(key, [...result.kept, ...buildAdjustments(result.added, { byGm: true, kind })]);
            if (!storedList.some(x => x.key === key)) storedList.push({ key, entries: [] });
            refreshChips(key);
          });
        });

        // Per-row listeners
        el.querySelectorAll(".wod-rr-row").forEach(row => {
          const declId = row.dataset.declId;

          row.querySelector(".wod-rr-pool")?.addEventListener("change", (e) => {
            const existing = adjustments.get(declId) ?? {};
            const n = parseInt(e.target.value, 10); // a cleared box: back to the system's number
            adjustments.set(declId, { ...existing, pool: Number.isFinite(n) ? n : null });
            // a cast: the dice decide whether it's a ritual
            const castDecl = row.classList.contains("wod-rr-cast") ? sorted.find(d => d.id === declId) : null;
            const body = castDecl ? row.querySelector(".wod-rr-cast-body") : null;
            if (body) body.innerHTML = castDetails(castDecl);
          });

          row.querySelector(".wod-rr-diff")?.addEventListener("change", (e) => {
            const n = parseInt(e.target.value, 10);
            adjustments.set(declId, { ...(adjustments.get(declId) ?? {}), difficulty: Number.isFinite(n) ? n : null });
          });

          row.querySelector(".wod-rr-mass")?.addEventListener("change", (e) => {
            if (e.target.checked) massDamage.add(declId);
            else massDamage.delete(declId);
          });

          row.querySelector(".wod-rr-pause")?.addEventListener("change", (e) => {
            if (e.target.checked) pauseOn.add(declId);
            else pauseOn.delete(declId);
          });

          row.querySelector(".wod-rr-remove")?.addEventListener("click", () => {
            removed.add(declId);
            row.style.display = "none";
          });

          // PROP-009: cast classification / needs / result
          if (row.classList.contains("wod-rr-cast")) {
            const decl = sorted.find(d => d.id === declId);
            const redraw = () => {
              row.querySelector(".wod-rr-cast-body").innerHTML = castDetails(decl);
              const sphEl = row.querySelector(".wod-rr-who .wod-rr-action");
              if (sphEl) sphEl.textContent = castSpheres(decl); // a book pick can change the Spheres
              // The difficulty follows the classification unless the GM typed one
              if (adjustments.get(declId)?.difficulty == null) {
                const diff = castInfo(decl).built?.difficulty;
                const input = row.querySelector(".wod-rr-diff");
                if (input && diff != null) input.value = diff;
              }
            };
            row.addEventListener("click", (ev) => {
              const cur = castDecisions.get(declId) ?? {};
              const v = ev.target.closest(".wod-rr-cast-v");
              if (v) {
                castDecisions.set(declId, { ...cur, vulgarity: v.dataset.v });
                const existing = adjustments.get(declId);
                if (existing?.difficulty != null) { const { difficulty, ...rest } = existing; adjustments.set(declId, rest); }
                redraw();
                return;
              }
              const step = ev.target.closest(".wod-rr-cast-step");
              if (step) {
                const needed = Math.max(1, (cur.needed ?? ruledCast(decl).needed ?? 1) + Number(step.dataset.d));
                castDecisions.set(declId, { ...cur, needed });
                redraw();
                return;
              }
              const rit = ev.target.closest(".wod-rr-cast-ritual-pick");
              if (rit) {
                castDecisions.set(declId, { ...cur, ritual: rit.dataset.ritual });
                redraw();
                return;
              }
            });
            row.addEventListener("change", (ev) => {
              if (["wod-rr-mind-tier", "wod-rr-mind-blatant", "wod-rr-mind-compel"].some(c => ev.target.classList.contains(c))) {
                const cur = castDecisions.get(declId) ?? {};
                const next = ev.target.classList.contains("wod-rr-mind-tier") ? { ...cur, mindTier: ev.target.value || null }
                  : ev.target.classList.contains("wod-rr-mind-blatant") ? { ...cur, blatant: !!ev.target.checked }
                  : { ...cur, compel: !!ev.target.checked };
                castDecisions.set(declId, next);
                const existing = adjustments.get(declId);
                if (existing?.difficulty != null) { const { difficulty, ...r2 } = existing; adjustments.set(declId, r2); }
                redraw();
                return;
              }
              if (ev.target.classList.contains("wod-rr-disbelief-level") || ev.target.classList.contains("wod-rr-disbelief-method")) {
                const cur = castDecisions.get(declId) ?? {};
                const key = ev.target.classList.contains("wod-rr-disbelief-level") ? "level" : "method";
                castDecisions.set(declId, { ...cur, disbelief: { ...(cur.disbelief ?? {}), [key]: ev.target.value || null } });
                redraw();
                return;
              }
              if (ev.target.classList.contains("wod-rr-cast-nofast")) {
                castDecisions.set(declId, { ...(castDecisions.get(declId) ?? {}), noFastCast: !!ev.target.checked });
                const existing = adjustments.get(declId);
                if (existing?.difficulty != null) { const { difficulty, ...r2 } = existing; adjustments.set(declId, r2); }
                redraw();
                return;
              }
              if (ev.target.classList.contains("wod-rr-cast-fringe-box")) {
                castDecisions.set(declId, { ...(castDecisions.get(declId) ?? {}), fringe: !!ev.target.checked });
                const existing = adjustments.get(declId);
                if (existing?.difficulty != null) { const { difficulty, ...r2 } = existing; adjustments.set(declId, r2); }
                redraw();
                return;
              }
              if (ev.target.classList.contains("wod-rr-cast-spirit-box")) {
                const on = !!ev.target.checked;
                // the character keeps the choice for later casts — saved on Resolve, not on the tick
                castDecisions.set(declId, { ...(castDecisions.get(declId) ?? {}), bitOfSpirit: on });
                const existing = adjustments.get(declId);
                if (existing?.difficulty != null) { const { difficulty, ...r2 } = existing; adjustments.set(declId, r2); }
                redraw();
                return;
              }
              if (ev.target.classList.contains("wod-rr-ruling-remember")) {
                castDecisions.set(declId, { ...(castDecisions.get(declId) ?? {}), rememberRulings: !!ev.target.checked });
                return;
              }
              if (ev.target.classList.contains("wod-rr-ruling")) {
                // PROP-016: a book pick rebuilds the Effect — successes and difficulty follow it again
                const cur = castDecisions.get(declId) ?? {};
                // successes needed and the Mind tier follow the new book again (a tier one book lacks would linger unseen)
                const { needed, mindTier, ...rest } = cur;
                castDecisions.set(declId, { ...rest, rulingPicks: { ...(cur.rulingPicks ?? {}), [ev.target.dataset.ruling]: ev.target.value } });
                const existing = adjustments.get(declId);
                if (existing?.difficulty != null) { const { difficulty, ...r2 } = existing; adjustments.set(declId, r2); }
                redraw();
                return;
              }
              if (ev.target.classList.contains("wod-rr-cast-interference")) {
                castDecisions.set(declId, { ...(castDecisions.get(declId) ?? {}), interference: !!ev.target.checked });
                return;
              }
              if (ev.target.classList.contains("wod-rr-cast-aware-box")) {
                castDecisions.set(declId, { ...(castDecisions.get(declId) ?? {}), aware: !!ev.target.checked });
                return;
              }
              if (ev.target.classList.contains("wod-rr-cast-chart")) {
                const cur = castDecisions.get(declId) ?? {};
                const i = Number(ev.target.value) || 0;
                const e = decl.cast.effect;
                const rowData = e?.chartRows?.[i];
                const next = { ...cur, chartPick: i };
                if (rowData && e.chart && e.chartBy === "gm") next.needed = rowData.value;
                castDecisions.set(declId, next);
                const existing = adjustments.get(declId);
                if (existing?.difficulty != null) { const { difficulty, ...rest } = existing; adjustments.set(declId, rest); }
                redraw();
                return;
              }
            });
          }

          // Veto detail button
          row.querySelector(".wod-rr-veto")?.addEventListener("click", async () => {
            const decl = sorted.find(d => d.id === declId);
            if (!decl) return;
            const currentVetoes = vetos.get(declId) ?? new Set();
            const updatedVetoes = await WodVetoDetailDialog.open(decl, currentVetoes);
            if (updatedVetoes.size > 0) {
              vetos.set(declId, updatedVetoes);
            } else {
              vetos.delete(declId);
            }
            // Update badge
            const badge = row.querySelector(".wod-rr-veto-badge");
            if (badge) {
              if (updatedVetoes.size > 0) {
                badge.textContent = `${updatedVetoes.size} vetoed`;
                badge.style.display = "";
              } else {
                badge.style.display = "none";
              }
            }
          });
        });
      }, 50);
    });
  }

  /** @deprecated Use groupDeclarationsByCombatant() instead */
  static #groupByCombatant(sorted, combat) {
    return groupDeclarationsByCombatant(sorted, combat);
  }

  /**
   * ADR-017 "Pause" tick: stop the round just before this declaration rolls, so the GM can
   * re-check pool/difficulty against what has happened earlier in the round.
   * Same row markup as the review dialog.
   * @param {Object} info — { attackerName, targetName, label, pool, difficulty, damageType }
   * @returns {Promise<{pool:number, difficulty:number}|null>} null = skip this action
   */
  static pauseBeforeRoll(info) {
    if (typeof Dialog === "undefined") return Promise.resolve({ pool: info.pool, difficulty: info.difficulty });
    const t = (k) => game.i18n.localize(`WODSYSTEM.RoundPause.${k}`);
    const esc = (v) => foundry.utils.escapeHTML?.(String(v ?? "")) ?? String(v ?? "");
    return new Promise((resolve) => {
      let done = false;
      const finish = (value) => { if (!done) { done = true; resolve(value); } };
      const read = (html) => {
        let el = html?.[0] ?? html;
        if (el?.jquery) el = el[0];
        const num = (sel, fallback) => {
          const v = parseInt(el?.querySelector?.(sel)?.value, 10);
          return Number.isFinite(v) ? v : fallback;
        };
        return {
          pool: Math.max(0, num(".wod-rr-pool", info.pool)),
          difficulty: Math.max(3, Math.min(10, num(".wod-rr-diff", info.difficulty))),
        };
      };
      const content = `
        <div class="wod-palette wod-rr-container">
          <div class="wod-rr-row">
            <div class="wod-rr-who">
              <strong>${esc(info.attackerName)}</strong> → <strong>${esc(info.targetName ?? "—")}</strong>
              <span class="wod-rr-action">${esc(info.label)}</span>
            </div>
            <div class="wod-rr-details">
              <label>Pool <input type="number" class="wod-rr-pool" value="${Number(info.pool) || 0}"></label>
              <label>Diff <input type="number" class="wod-rr-diff" value="${Number(info.difficulty) || 6}" min="3" max="10"></label>
              <span class="wod-rr-dmgtype">${esc(info.damageType ?? "")}</span>
            </div>
            ${info.adjustment ? `<p class="hint">Includes approved adjustments: ${[
              info.adjustment.dice ? `${info.adjustment.dice > 0 ? "+" : ""}${info.adjustment.dice} dice` : "",
              info.adjustment.difficulty ? `${info.adjustment.difficulty > 0 ? "+" : ""}${info.adjustment.difficulty} diff` : "",
            ].filter(Boolean).join(", ")}${info.adjustment.reasons?.length ? ` (${esc(info.adjustment.reasons.join(", "))})` : ""}</p>` : ""}
            <p class="hint">${t("Hint")}</p>
          </div>
        </div>`;
      new Dialog({
        title: t("Title"),
        content,
        buttons: {
          roll: { icon: '<i class="fas fa-dice-d10"></i>', label: t("Roll"), callback: (html) => finish(read(html)) },
          skip: { icon: '<i class="fas fa-forward"></i>', label: t("Skip"), callback: () => finish(null) },
        },
        default: "roll",
        // Closing the window without choosing keeps the round going with the values unchanged.
        close: () => finish({ pool: info.pool, difficulty: info.difficulty }),
      }, { classes: ["wod", "round-review-dialog"], width: 420, height: "auto" }).render(true);
    });
  }
}

/**
 * Group declarations by combatant, preserving initiative order.
 * Exported for testability (STORY 9-5 review fix).
 * @param {Array} sorted — declarations sorted by initiative descending
 * @param {Combat} combat
 * @returns {Array<{ combatantId: string, combatantName: string, initiative: number, declarations: Array }>}
 */
export function groupDeclarationsByCombatant(sorted, combat) {
  const groupMap = new Map();
  const groupOrder = [];

  for (const decl of sorted) {
    const key = decl.combatantId;
    if (!groupMap.has(key)) {
      const name = decl.attackerName ?? combat?.combatants?.get?.(key)?.name ?? "?";
      const group = {
        combatantId: key,
        combatantName: name,
        initiative: decl.initiative ?? 0,
        declarations: [],
      };
      groupMap.set(key, group);
      groupOrder.push(group);
    }
    groupMap.get(key).declarations.push(decl);
  }

  return groupOrder;
}
