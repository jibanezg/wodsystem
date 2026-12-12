import { WodCombatManager } from "../wod-combat-manager.js";
import { CombatSnapshot } from "../combat-snapshot.js";
import { WodVetoDetailDialog } from "./wod-veto-detail-dialog.js";
import { getVetoableItems } from "./veto-field-config.js";
import { WodRollAdjustDialog } from "./wod-roll-adjust-dialog.js";
import { equippedRangedWeapon } from "../domain/ranged-weapon.js";
import { sightsFor, describeSights } from "../../items/item-effects.js";
import { buildAdjustments, describeAdjustment, pendingOnly, setPlayerRequests, finalizeRoundAdjustments } from "../domain/combat-roll-adjustments.js";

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
      return { resolved: true, adjustments: new Map(), pauseOn: new Set(), vetos: new Map(), rollAdjustments, massDamage: new Set() };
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

        resolve({ resolved: doResolve, adjustments, pauseOn, vetos, rollAdjustments, massDamage });
      };

      // Build grouped HTML
      const groupsHtml = groups.map((group, gIdx) => {
        const rowsHtml = group.declarations.map(decl => {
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
            adjustments.set(declId, { ...existing, pool: parseInt(e.target.value) });
          });

          row.querySelector(".wod-rr-diff")?.addEventListener("change", (e) => {
            adjustments.set(declId, { ...(adjustments.get(declId) ?? {}), difficulty: parseInt(e.target.value) });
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
