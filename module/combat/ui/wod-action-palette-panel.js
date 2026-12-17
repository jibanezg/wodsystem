import { ActionPalette } from "./action-palette.js";
import { gripModifiers } from "../../items/shield.js";
import { parseWeaponDamage, defaultDamageType } from "../actions/weapon-stats.js";
import { CombatSnapshot } from "../combat-snapshot.js";
import { findCombatantForActor } from "../combatant-lookup.js";
import { WodCombatManager } from "../wod-combat-manager.js";
import { WodManeuverPickerDialog } from "./wod-maneuver-picker-dialog.js";
import { ManeuverRegistry } from "../domain/maneuver-registry.js";
import { fireModeReasons } from "./fire-mode-gate.js";
import { equippedRangedWeapon, loadedRounds } from "../domain/ranged-weapon.js";
import { AttackRangedAction } from "../actions/attack-ranged-action.js";
import { WodRollAdjustDialog } from "./wod-roll-adjust-dialog.js";
import { describeAdjustment } from "../domain/combat-roll-adjustments.js";
import { drunkenStyleGate } from "../domain/maneuver-gates.js";
import { woundsIgnoredThisRound } from "../domain/willpower-wounds.js";
import { weaponOptions, selectWeapon } from "../domain/weapon-profiles.js";
import { compatibleAmmo, roundEffects } from "../../items/ammunition.js";
import { strengthPenalty } from "../../items/item-effects.js";
import { WodCastDialog } from "./wod-cast-dialog.js"; // PROP-009

/** Actor flag: the weapon / profile the player picked for each kind of attack. */
const WEAPON_CHOICE_FLAG = "weaponChoice";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * WodActionPalettePanel — Floating combat action panel.
 * STORY-040b / STORY-061: Queue-based declaration phase.
 *
 * Actions are DECLARED (queued) during turns, not resolved immediately.
 * Defense intent is declared here. Defense TARGET selection happens at resolution (STORY-062).
 */
export class WodActionPalettePanel extends HandlebarsApplicationMixin(ApplicationV2) {

  /**
   * Docked card: no window frame, not positioned. It's inserted into Foundry's left UI column
   * directly above the players list (see _insertElement), so it's part of the layout — it can't
   * be dragged and never sits on top of other interface elements.
   */
  static DEFAULT_OPTIONS = {
    id: "wod-action-palette-panel",
    classes: ["wod-action-palette-panel", "wod-action-card"],
    window: { frame: false, positioned: false, title: "Combat Actions" },
  };

  static PARTS = {
    palette: { template: "systems/wodsystem/templates/combat/wod-action-palette.hbs" },
  };

  /** Per-turn palette UI state — resets on End Turn. */
  _paletteState = {
    declaredActionCount: 1,
    fullPool: false,
    allocation: null,
    fireMode: "single",
    adjustRolls: false, // "± Adjust rolls": ask for dice / difficulty changes on the next declarations
    showAdvanced: false,
    showSplit: false,
  };

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  open() {
    this.render(true);
  }

  /**
   * @override — dock in the left UI, BESIDE the scene-control buttons (never over them), from
   * under the scene navigation down to just above the connected-players list.
   */
  _insertElement(element) {
    const existing = document.getElementById(element.id);
    if (existing) { existing.replaceWith(element); this._layoutDock(); return; }
    const uiLeft = document.getElementById("ui-left");
    if (!uiLeft) { super._insertElement(element); return; }
    uiLeft.appendChild(element);
    this._watchDock();
    this._layoutDock();
  }

  /** Place the docked card: left of it the control buttons, below it the players list. */
  _layoutDock() {
    const el = this.element ?? document.getElementById("wod-action-palette-panel");
    const uiLeft = document.getElementById("ui-left");
    if (!el || !uiLeft || el.parentElement !== uiLeft) return;
    const gap = 8;
    const box = uiLeft.getBoundingClientRect();
    const col2 = document.getElementById("ui-left-column-2")?.getBoundingClientRect();
    const controls = document.getElementById("scene-controls")?.getBoundingClientRect();
    const nav = document.getElementById("scene-navigation-active") ?? document.getElementById("scene-navigation");
    const navRect = nav?.getBoundingClientRect();
    const players = document.getElementById("players")?.getBoundingClientRect();

    const left = Math.max(col2?.left ?? 0, (controls?.right ?? 0) + gap) - box.left;
    const top = (navRect && navRect.height ? navRect.bottom + gap : box.top + 16) - box.top;
    const bottom = (players && players.height ? players.top - gap : box.bottom - 16) - box.top;
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
    el.style.setProperty("--wod-dock-height", `${Math.max(120, Math.round(bottom - top))}px`);
  }

  /** Re-place it when the window, the players list, the controls or the scene bar change size. */
  _watchDock() {
    if (this._dockWatched) return;
    this._dockWatched = true;
    const relayout = () => requestAnimationFrame(() => this._layoutDock());
    window.addEventListener("resize", relayout);
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(relayout);
      for (const id of ["players", "scene-controls", "scene-navigation", "ui-left"]) {
        const node = document.getElementById(id);
        if (node) ro.observe(node);
      }
      this._dockObserver = ro;
    }
  }

  /** Collapsed = one-line strip (name, turn status, declared actions). Expands on your turn. */
  _collapsed = false;
  _wasMyTurn = false;

  setCollapsed(collapsed) {
    this._collapsed = !!collapsed;
    this.element?.classList.toggle("collapsed", this._collapsed);
  }

  hide() { this.close(); }

  /**
   * Bring the palette back — from the token toolbar, the token HUD, the hotkey or the tracker.
   * Reopens it if closed, restores it if minimised, brings it to the front if hidden behind.
   */
  static show() {
    const panel = game.wod?.actionPalette;
    if (!panel) return;
    if (!game.combat?.started) {
      ui.notifications?.info?.(game.i18n.localize("WODSYSTEM.Combat.Palette.NoCombat"));
      return;
    }
    panel._userHidden = false;
    if (!panel.rendered) panel.open();
    else panel.setCollapsed(false);
    WodActionPalettePanel.#syncControlButton();
  }

  /**
   * The Combat Actions button (toolbar, token HUD, Shift+A): shows the palette when it's hidden,
   * hides it when it's showing. Hidden by the player, it stays hidden — combat updates don't
   * bring it back — until they click the button again (or a new combat starts).
   */
  static toggle() {
    const panel = game.wod?.actionPalette;
    if (!panel) return;
    if (panel.rendered && !panel._userHidden) {
      panel._userHidden = true;
      panel.close();
      WodActionPalettePanel.#syncControlButton();
      return;
    }
    WodActionPalettePanel.show();
  }

  /** Light up the toolbar button while the palette is showing. */
  static #syncControlButton() {
    try { ui.controls?.render?.(); } catch { /* controls not ready */ }
  }

  /** A combatant this user plays: a player's own character; for the GM, one no player owns. */
  static isMyCombatant(combatant) {
    if (!combatant) return false;
    if (game.user?.isGM) return !combatant.hasPlayerOwner;
    return !!(combatant.isOwner ?? combatant.actor?.isOwner);
  }

  /** Is the palette showing (for the toolbar button's on / off look)? */
  static isShowing() {
    const panel = game.wod?.actionPalette;
    return !!panel && !panel._userHidden && !!game.combat?.started;
  }

  /**
   * Easy ways back to the palette after closing it by mistake (call once, at init):
   *  - a "Combat Actions" button on the Token controls (left toolbar), for every user
   *  - a crossed-swords button on the token HUD (right-click a token in combat)
   *  - a hotkey (default Shift+A, rebindable under Configure Controls)
   */
  static registerAccessPoints() {
    Hooks.on("getSceneControlButtons", (controls) => {
      const tokens = controls?.tokens;
      if (!tokens?.tools || tokens.tools["wod-combat-actions"]) return;
      tokens.tools["wod-combat-actions"] = {
        name: "wod-combat-actions",
        title: game.i18n.localize("WODSYSTEM.Combat.Palette.Open"),
        icon: "fa-solid fa-swords",
        order: 50,
        visible: true,
        toggle: true,
        active: WodActionPalettePanel.isShowing(),
        onChange: () => WodActionPalettePanel.toggle(),
      };
    });

    Hooks.on("renderTokenHUD", (hud, html) => {
      const root = html instanceof HTMLElement ? html : html?.[0];
      const tokenDoc = hud.document ?? hud.object?.document;
      const combat = game.combat;
      if (!root || !tokenDoc || !combat?.started) return;
      const inCombat = combat.combatants?.some?.(c => c.tokenId === tokenDoc.id);
      if (!inCombat) return;
      const column = root.querySelector(".col.left") ?? root.querySelector(".left");
      if (!column || column.querySelector(".wod-hud-combat-actions")) return;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "control-icon wod-hud-combat-actions";
      btn.dataset.tooltip = game.i18n.localize("WODSYSTEM.Combat.Palette.Open");
      btn.innerHTML = '<i class="fa-solid fa-swords"></i>';
      btn.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        WodActionPalettePanel.toggle();
      });
      column.appendChild(btn);
    });

    game.keybindings?.register?.("wodsystem", "openActionPalette", {
      name: "WODSYSTEM.Combat.Palette.Keybinding.Name",
      hint: "WODSYSTEM.Combat.Palette.Keybinding.Hint",
      editable: [{ key: "KeyA", modifiers: ["Shift"] }],
      onDown: () => { WodActionPalettePanel.toggle(); return true; },
      restricted: false,
    });
  }

  static registerHooks(panel) {
    // Single reactive render function — called by all hooks
    const tryRender = () => {
      const combat = game.combat;
      if (!combat?.started) {
        if (panel.rendered) panel.hide();
        return;
      }
      // Only render when combat data is ready (combatants loaded)
      if ((combat.combatants?.size ?? 0) === 0) return;
      if (panel.rendered) panel.render();
      else if (!panel._userHidden) panel.open(); // hidden with the Combat Actions button: stay hidden
    };

    // Core combat lifecycle — a new combat shows the palette again
    Hooks.on("combatStart", (...args) => { panel._userHidden = false; tryRender(...args); });
    Hooks.on("updateCombat", (combat, changes, ...rest) => {
      // Your turn starts: the palette comes back even if you hid it (players: their own
      // characters; the GM: characters no player owns). The toolbar button still hides it.
      const turnChanged = changes && ("turn" in changes || "round" in changes);
      const current = combat?.combatant;
      if (turnChanged && current && WodActionPalettePanel.isMyCombatant(current)) {
        panel._userHidden = false;
        if (panel.rendered) panel.setCollapsed(false);
      }
      tryRender(combat, changes, ...rest);
      if (turnChanged) WodActionPalettePanel.#syncControlButton();
    });
    Hooks.on("deleteCombat", () => panel.hide());

    // Combatant data changes (handles late loading on all clients)
    Hooks.on("createCombatant", tryRender);
    Hooks.on("updateCombatant", tryRender);
    Hooks.on("deleteCombatant", tryRender);

    // Actor data changes (health, effects)
    Hooks.on("updateActor", (actor) => {
      if (!panel.rendered || !game.combat) return;
      const inCombat = game.combat.combatants?.some(c => c.actor?.id === actor.id);
      if (inCombat) panel.render();
    });

    // GM: re-render when selecting a different token
    Hooks.on("controlToken", () => {
      if (!panel.rendered || !game.combat?.started || !game.user?.isGM) return;
      panel.render();
    });
  }

  // ---------------------------------------------------------------------------
  // Data preparation
  // ---------------------------------------------------------------------------

  async _prepareContext(options) {
    const context = {};
    const combat = game.combat;

    context.hasCombat = !!(combat?.started);
    if (!context.hasCombat) {
      context.wodPalette = null;
      return context;
    }

    const isGM = game.user?.isGM ?? false;
    const activeCombatant = combat.combatant ?? null;

    // Don't show palette until all combatants have rolled initiative
    const allHaveInitiative = combat.turns?.every(t => t.initiative !== null && t.initiative !== undefined);
    if (!allHaveInitiative) {
      context.wodPalette = null;
      context.user = { isGM };
      context.waitingForInitiative = true;
      return context;
    }

    // Determine which combatant's palette to show:
    // GM → selected token's combatant (falls back to active combatant)
    // Player → always their own combatant
    let paletteCombatant = null;
    if (isGM) {
      // Check if GM has a token selected that's in the combat
      const selectedToken = canvas?.tokens?.controlled?.[0];
      if (selectedToken?.actor) {
        // Match the selected token itself — unlinked NPC tokens share one actor id
        paletteCombatant = combat.combatants?.find(c => c.tokenId === selectedToken.id)
          ?? findCombatantForActor(combat, selectedToken.actor);
      }
      // Fallback to active combatant if no selection or selection not in combat
      if (!paletteCombatant) paletteCombatant = activeCombatant;
    } else {
      paletteCombatant = combat.combatants?.find(c =>
        c.actor?.testUserPermission?.(game.user, "OWNER")
      ) ?? null;
    if (!paletteCombatant) {
      // No combatant found — could be loading or genuinely unassigned
      context.wodPalette = null;
      context.user = { isGM };
      context.loading = true; // show loading state, not error
      return context;
    }
    }

    if (!paletteCombatant) {
      context.wodPalette = null;
      context.user = { isGM };
      return context;
    }

    const registry = game.wod?.actions ?? null;
    if (!registry) {
      context.wodPalette = null;
      context.user = { isGM };
      return context;
    }

    // If no active combatant (combat not started or between rounds), no one can declare
    const isMyTurn = !!activeCombatant
      && activeCombatant.id === paletteCombatant.id
      && (paletteCombatant.actor?.testUserPermission?.(game.user, "OWNER") ?? isGM);
    const notMyTurn = !isMyTurn;

    try {
      const paletteData = ActionPalette.build(paletteCombatant, registry, {
        declaredActionCount: this._paletteState.declaredActionCount,
        fullPool: this._paletteState.fullPool,
        turnLocked: notMyTurn,
      });

      const snapshot = CombatSnapshot.from(paletteCombatant.actor ?? paletteCombatant);
      const enrichedGroups = paletteData.groups.map(group => ({
        ...group,
        notMyTurn,
        actions: group.actions.map(action => ({
          ...action,
          ...WodActionPalettePanel._computeActionDisplay(action.actionId, snapshot),
        })),
      }));

      // M20 sets no limit on multiple actions; each needs at least one die, so the ceiling is
      // the character's best combat pool.
      const bestPool = Math.max(1, ...enrichedGroups.flatMap(g => g.actions)
        .map(a => Number(a.displayPool) || 0));
      const maxActionCount = Math.max(1, bestPool);
      if (this._paletteState.declaredActionCount > maxActionCount) this._paletteState.declaredActionCount = maxActionCount;

      // PROP-009: quick casts under Magic — the last cast and each saved one, 1 click
      const castAction = enrichedGroups.flatMap(g => g.actions).find(a => a.actionId === "cast-effect");
      if (castAction?.isValid) {
        const group = enrichedGroups.find(g => g.actions.includes(castAction));
        const actor = paletteCombatant.actor;
        const quick = [];
        // A ritual in progress (M20 pp.538–540): the next roll — or the turn holding a botch together
        const ritual = actor.getFlag?.("wodsystem", WodCombatManager.RITUAL_FLAG);
        if (ritual && (!ritual.combatId || ritual.combatId === game.combat?.id)) {
          const v = { name: ritual.name ?? "", successes: ritual.successes ?? 0, total: ritual.total ?? 0, n: (ritual.rolls ?? 0) + 1, max: ritual.maxRolls ?? 0 };
          quick.push({ ...castAction, quickCast: "ritual",
            label: game.i18n.format(ritual.holding ? "WODSYSTEM.Combat.Cast.RitualHold" : "WODSYSTEM.Combat.Cast.RitualContinue", v),
            hint: game.i18n.format("WODSYSTEM.Combat.Cast.RitualHint", v), displayPool: null });
        }
        // K-4: the last failed cast — try again (+1) or continue a partial success
        const attempt = actor.getFlag?.("wodsystem", "castAttempt");
        if (attempt && (!attempt.combatId || attempt.combatId === game.combat?.id)) {
          quick.push({ ...castAction, quickCast: "retry",
            label: game.i18n.format(attempt.carried ? "WODSYSTEM.Combat.Cast.Continue" : "WODSYSTEM.Combat.Cast.TryAgain", { n: attempt.failures }),
            hint: game.i18n.format("WODSYSTEM.Combat.Cast.TryAgainHint", { name: attempt.name ?? "", carried: attempt.carried ?? 0 }), displayPool: null });
        }
        if (WodCastDialog.lastCast(actor)) quick.push({ ...castAction, quickCast: "last", label: game.i18n.localize("WODSYSTEM.Combat.Cast.LastCast"), hint: WodCastDialog.autoName(actor, WodCastDialog.lastCast(actor)), displayPool: null });
        for (const sc of WodCastDialog.savedCasts(actor)) quick.push({ ...castAction, quickCast: sc.id, label: `★ ${sc.name}`, hint: game.i18n.localize("WODSYSTEM.Combat.Cast.QuickHint"), displayPool: null });
        group.actions.splice(group.actions.indexOf(castAction) + 1, 0, ...quick);
      }

      const attackGroups = enrichedGroups.filter(g => g.id !== "defense");
      const defenseGroup = enrichedGroups.find(g => g.id === "defense");

      // Get current queue state for this combatant
      const actionQueue = WodCombatManager.getActionQueue(combat);
      const myDeclarations = actionQueue.filter(d => d.combatantId === paletteCombatant.id);
      const maxActions = this._paletteState.declaredActionCount;
      const actionsLocked = WodActionPalettePanel.usedActionSlots(combat, paletteCombatant.id) >= maxActions;

      // Get current defense intent
      const defenseIntents = WodCombatManager.getDefenseIntents(combat);
      // Each declared dodge / parry defends one attack (M20) — a character may declare several
      const myDefenseIntents = defenseIntents.filter(d => d.combatantId === paletteCombatant.id);
      const hasDesperate = myDefenseIntents.some(d => d.isDesperateDefense);

      // R09: the split of what's actually been declared (lowest pool, divided). Stored on
      // the declarations by the manager, so Round Review and resolution see the same dice.
      const split = WodCombatManager.computeSplit(combat, paletteCombatant.actor);
      const allocation = split.isSplit
        ? split.slots.map((slot, i) => ({
          index: i, label: slot.label, dice: split.allocation[i],
          rolls: split.rolling?.[i] !== false,
          canLower: (split.allocation[i] ?? 0) > 1,
        }))
        : [];
      // R09 check, shown while declaring: count matches, and the lowest pool covers 1 die each
      const declarationProblem = WodCombatManager.validateDeclaredActions(
        combat, paletteCombatant.actor, this._paletteState.declaredActionCount);

      // Weapon choice: every equipped weapon / weapon profile, per kind of attack. A selector
      // shows only when there's more than one to choose from.
      const weaponChoice = WodActionPalettePanel.weaponChoice(paletteCombatant.actor);
      const weaponList = (kind) => {
        const items = [...(paletteCombatant.actor?.items ?? [])]; // any item's attack modes (STORY-13.6)
        const options = weaponOptions(items, kind);
        const chosen = selectWeapon(items, kind, weaponChoice[kind])?.key ?? null;
        // STORY-13.8: what's loaded shows beside a gun ("Shotgun (Flechettes)")
        return options.map(o => {
          const round = kind === "ranged" ? roundEffects(items, o.system).name : null;
          return { key: o.key, label: round ? `${o.label} (${round})` : o.label, selected: o.key === chosen };
        });
      };
      const rangedWeapons = weaponList("ranged");
      const meleeWeapons = weaponList("melee");
      // What's loaded shows on the Ranged / Reload buttons' hover text too — with one gun there's
      // no selector to show it (review 2026-12-12)
      {
        const items = [...(paletteCombatant.actor?.items ?? [])];
        const gun = selectWeapon(items, "ranged", weaponChoice.ranged);
        const round = gun ? roundEffects(items, gun.system).name : null;
        if (round) {
          const hint = game.i18n.format?.("WODSYSTEM.Combat.Ammo.LoadedHint", { weapon: gun.label, round }) ?? `${gun.label}: ${round} loaded`;
          for (const g of attackGroups) {
            g.actions = (g.actions ?? []).map(a => (["attack-ranged", "reload"].includes(a.actionId) ? { ...a, hint } : a));
          }
        }
      }

      // Fire modes (burst / full auto / strafing) are picked as maneuvers in the ranged attack's
      // maneuver picker (see _onDeclareAction), not on the bar.

      context.wodPalette = {
        name: paletteCombatant.actor?.name ?? paletteCombatant.name ?? "Unknown",
        combatantId: paletteCombatant.id,
        isMyTurn,
        notMyTurn,
        isStunned: paletteData.isStunned ?? false,
        // Which conditions stop this character from acting, and when they end
        blockingConditions: WodActionPalettePanel.blockingConditions(snapshot, combat),
        actionsLocked,
        attackGroups,
        defenseActions: defenseGroup?.actions ?? [],
        showAdvanced: this._paletteState.showAdvanced,
        showSplit: this._paletteState.showSplit,
        showAllocation: split.isSplit,
        // R09 Time 3 full pool and R33 Drunken Style stance — per round, stored on the actor
        showFullPoolToggle: this._paletteState.declaredActionCount > 1 || split.fullPool,
        fullPoolOn: split.fullPool,
        canDrunken: (() => { try { return drunkenStyleGate()(snapshot); } catch { return false; } })(),
        drunkenOn: !!paletteCombatant.actor?.getFlag?.("wodsystem", "drunkenStance"),
        // M20: 1 Willpower ignores wound penalties for the round
        ...(() => {
          const health = paletteCombatant.actor?.system?.miscellaneous?.health?.derived ?? {};
          const penalty = health.isIncapacitated ? 0 : Number(health.currentPenalty) || 0;
          const on = woundsIgnoredThisRound(paletteCombatant.actor, combat);
          const wp = Number(paletteCombatant.actor?.system?.miscellaneous?.willpower?.temporary) || 0;
          return { woundPenalty: penalty, ignoreWoundsOn: on, canIgnoreWounds: penalty < 0 && (on || wp > 0) };
        })(),
        position: "normal", // determined by spatial awareness at resolution time
        numOpponents: 1, // auto-detected by spatial awareness at resolution time
        rangedWeapons,
        meleeWeapons,
        showRangedWeapon: rangedWeapons.length > 1,
        showMeleeWeapon: meleeWeapons.length > 1,
        declaredActionCount: this._paletteState.declaredActionCount,
        maxActionCount,
        canAddAction: this._paletteState.declaredActionCount < maxActionCount,
        declarationProblem,
        canRemoveAction: this._paletteState.declaredActionCount > 1,
        adjustRollsOn: this._paletteState.adjustRolls === true,
        allocation,
        splitData: { basePool: split.basePool, customValid: split.customValid },
        isGM,

        // Queue state
        myDeclarations: myDeclarations.map(d => ({
          id: d.id,
          actionId: d.actionId,
          targetName: d.strafeTargets?.length
            ? `→ ${d.strafeTargets.map(t => t.name).join(", ")}`
            : (d.attackerName ? `→ ${combat.combatants?.find(c => c.id === d.targetCombatantId)?.name ?? "?"}` : ""),
          weaponName: d.weaponName ?? null,
          fireMode: d.fireMode && d.fireMode !== "single" ? d.fireMode : null,
          pool: d.pool,
          difficulty: d.difficulty,
          // Roll adjustments asked for / entered on this declaration (magic etc.)
          adjustments: (d.rollAdjustments ?? []).map(e => ({
            text: describeAdjustment(e), status: e.by === "gm" ? "GM" : e.status,
          })),
        })),
        myDefenseIntents: myDefenseIntents.map(d => ({
          id: d.id,
          defenseActionId: d.defenseActionId,
          adjustments: (d.rollAdjustments ?? []).map(e => ({
            text: describeAdjustment(e, { targetLabel: "attacker's" }), status: e.by === "gm" ? "GM" : e.status,
          })),
          pool: d.allocatedPool ?? d.pool,
          note: d.isDesperateDefense ? "every attack, −1 die each after the first"
            : (d.appliesEffect ? "stance" : "one attack"),
        })),
        // More defenses can be declared while action slots are free (not after Desperate Defense)
        canDeclareDefense: !hasDesperate && !actionsLocked,
      };
    } catch (err) {
      console.error("WodActionPalettePanel | palette build error:", err);
      context.wodPalette = null;
    }

    context.user = { isGM };
    return context;
  }

  // ---------------------------------------------------------------------------
  // Event listeners
  // ---------------------------------------------------------------------------

  _onRender(context, options) {
    const el = this.element;
    if (!el) return;
    this._layoutDock();

    // Collapse / expand (the bar's own header button). It opens up by itself when your turn starts.
    const myTurn = !!context?.wodPalette?.isMyTurn;
    if (myTurn && !this._wasMyTurn) this._collapsed = false;
    this._wasMyTurn = myTurn;
    el.classList.toggle("collapsed", this._collapsed);
    el.querySelector(".wod-bar-collapse")?.addEventListener("click", (e) => {
      e.preventDefault();
      this.setCollapsed(!this._collapsed);
    });

    // --- Attack action buttons → queue, not resolve ---
    el.querySelectorAll(".wod-btn:not([disabled]):not(.wod-btn-react)").forEach(btn => {
      btn.addEventListener("click", this._onDeclareAction.bind(this));
    });
    // PROP-009: right-click a saved quick cast to remove it
    el.querySelectorAll(".wod-btn[data-quick-cast]:not([data-quick-cast='last'])").forEach(btn => {
      btn.addEventListener("contextmenu", async (ev) => {
        ev.preventDefault();
        const combatant = game.combat?.combatants?.get(el.querySelector(".wod-palette")?.dataset?.paletteCombatantId);
        const actor = combatant?.actor;
        if (!actor) return;
        const ok = await foundry.applications?.api?.DialogV2?.confirm?.({
          window: { title: game.i18n.localize("WODSYSTEM.Combat.Cast.RemoveTitle") },
          content: `<p>${game.i18n.format("WODSYSTEM.Combat.Cast.RemoveQuestion", { name: foundry.utils.escapeHTML?.(btn.textContent.trim()) ?? "" })}</p>`,
        }).catch(() => false);
        if (!ok) return;
        if (btn.dataset.quickCast === "retry") await actor.unsetFlag?.("wodsystem", "castAttempt"); // give up the failed cast
        else if (btn.dataset.quickCast === "ritual") await WodCombatManager.abandonRitual(actor); // give the ritual up
        else await WodCastDialog.forget(actor, btn.dataset.quickCast);
        this.render();
      });
    });

    // --- Defense intent buttons ---
    el.querySelectorAll(".wod-btn-react:not([disabled])").forEach(btn => {
      btn.addEventListener("click", this._onDeclareDefense.bind(this));
    });

    // --- Undo declaration ---
    el.querySelectorAll(".wod-undo-btn").forEach(btn => {
      btn.addEventListener("click", this._onUndoDeclaration.bind(this));
    });

    // --- Undo defense intent ---
    el.querySelectorAll(".wod-undo-defense").forEach(b => b.addEventListener("click", this._onUndoDefense.bind(this)));

    // --- Toggle advanced ---
    el.querySelector(".wod-toggle-advanced")?.addEventListener("click", () => {
      this._paletteState.showAdvanced = !this._paletteState.showAdvanced;
      this.render();
    });

    // --- Toggle split ---
    el.querySelector(".wod-toggle-split")?.addEventListener("click", () => {
      this._paletteState.showSplit = !this._paletteState.showSplit;
      if (!this._paletteState.showSplit) this._paletteState.declaredActionCount = 1;
      this.render();
    });

    // --- Number of actions: − n + (M20: no fixed limit; at least one die each) ---
    el.querySelectorAll(".wod-actions-step").forEach(btn => {
      btn.addEventListener("click", () => {
        const step = Number(btn.dataset.step) || 0;
        const max = Number(btn.dataset.max) || 1;
        this._paletteState.declaredActionCount = Math.max(1, Math.min(max, this._paletteState.declaredActionCount + step));
        this._paletteState.allocation = null;
        this.render();
      });
    });

    // --- Weapon / weapon profile choice (kept on the actor so it lasts between turns) ---
    el.querySelectorAll(".wod-weapon-select").forEach(select => {
      select.addEventListener("change", async (e) => {
        const actor = game.combat?.combatants?.get(el.querySelector(".wod-palette")?.dataset?.paletteCombatantId ?? "")?.actor;
        const kind = e.target.dataset.kind;
        if (!actor || !kind) return;
        await actor.setFlag("wodsystem", WEAPON_CHOICE_FLAG, { ...WodActionPalettePanel.weaponChoice(actor), [kind]: e.target.value });
        this.render();
      });
    });

    // --- Time 3 full pool / Drunken Style stance (actor flags, cleared each round) ---
    const paletteActor = () => game.combat?.combatants?.get(el.querySelector(".wod-palette")?.dataset?.paletteCombatantId ?? "")?.actor ?? null;
    el.querySelector(".wod-full-pool-toggle")?.addEventListener("change", async (e) => {
      const actor = paletteActor();
      if (!actor) return;
      await actor.setFlag("wodsystem", "fullPoolMultipleActions", !!e.target.checked);
      await WodCombatManager.applySplit(game.combat, actor);
      this.render();
    });
    el.querySelector(".wod-ignore-wounds-toggle")?.addEventListener("change", async (e) => {
      const actor = paletteActor();
      if (!actor) return;
      const res = await WodCombatManager.setIgnoreWounds(actor, !!e.target.checked);
      if (!res.ok) ui.notifications?.warn?.(res.error);
      this.render();
    });
    // --- ± Adjust rolls: the next declarations open the roll adjustment dialog ---
    el.querySelector(".wod-adjust-rolls-toggle")?.addEventListener("change", (e) => {
      this._paletteState.adjustRolls = e.target.checked === true;
    });

    el.querySelector(".wod-drunken-toggle")?.addEventListener("change", async (e) => {
      const actor = paletteActor();
      if (!actor) return;
      await actor.setFlag("wodsystem", "drunkenStance", !!e.target.checked);
      this.render();
    });

    // --- Allocation spinners: the player divides the split dice (must add up to the base) ---
    // Split dice: + / − move one die between actions, so the total always adds up
    el.querySelectorAll(".wod-alloc-step").forEach(btn => {
      btn.addEventListener("click", async () => {
        const combat = game.combat;
        const combatant = combat?.combatants?.get(el.querySelector(".wod-palette")?.dataset?.paletteCombatantId ?? "");
        const actor = combatant?.actor;
        if (!actor) return;
        const cells = [...el.querySelectorAll(".wod-alloc-value")];
        const values = cells.map(s => Math.max(0, parseInt(s.dataset.dice, 10) || 0));
        const rolls = cells.map(s => s.dataset.rolls !== "false");
        const moved = WodActionPalettePanel.moveDie(values, Number(btn.dataset.index), Number(btn.dataset.step), rolls);
        if (!moved) return;
        await WodCombatManager.setSplitAllocation(combat, actor, moved);
        this.render();
      });
    });

    // --- End Turn (advance, no resolution) ---
    el.querySelector(".wod-end-turn")?.addEventListener("click", async () => {
      const combat = game.combat;
      const combatant = combat?.combatant;
      if (!combatant) return;

      // Auto-pass: if no action was declared this turn, queue a "pass" declaration
      const myDeclarations = WodCombatManager.getActionQueue(combat)
        .filter(d => d.combatantId === combatant.id);
      const myDefenses = WodCombatManager.getDefenseIntents(combat).filter(d => d.combatantId === combatant.id);
      // R09: the declared actions must match the number chosen, 1 die each from the lowest pool
      if (myDeclarations.length || myDefenses.length) {
        const problem = WodCombatManager.validateDeclaredActions(combat, combatant.actor, this._paletteState.declaredActionCount);
        if (problem) {
          ui.notifications?.warn?.(problem);
          return;
        }
      }
      // Auto-pass when no action was queued — also for a character who only declared defenses:
      // the "pass" marks their turn as done, so the round can move on to the Round Review
      if (myDeclarations.length === 0) {
        await WodCombatManager.queueAction(combatant, { actionId: "pass" });
      }

      this._paletteState = {
        declaredActionCount: 1, fullPool: false, allocation: null,
        fireMode: "single",
        showAdvanced: false, showSplit: false,
      };

      // Advance turn via Foundry's native API
      if (game.user?.isGM) {
        await game.wod?.combat?.endTurn?.(combatant);
      }
      await combat.nextTurn?.();
    });
  }

  /** Declare an offensive action → queue it. */
  async _onDeclareAction(event) {
    const btn = event.currentTarget;
    const actionId = btn.dataset.wodAction;
    if (!actionId) return;

    const combat = game.combat;
    const paletteEl = this.element?.querySelector(".wod-palette");
    const paletteCombatantId = paletteEl?.dataset?.paletteCombatantId;
    const combatant = combat?.combatants?.get(paletteCombatantId) ?? combat?.combatant;
    if (!combatant) return;

    // Must be your turn to declare offensive actions
    const isActiveTurn = combat.combatant?.id === combatant.id;
    if (!isActiveTurn) {
      ui.notifications?.warn?.("It's not this combatant's turn to declare.");
      return;
    }

    // Check action count (a declared defense is one of the character's actions - R28)
    const myDeclarations = WodCombatManager.getActionQueue(combat)
      .filter(d => d.combatantId === combatant.id);
    if (WodActionPalettePanel.usedActionSlots(combat, combatant.id) >= this._paletteState.declaredActionCount) {
      ui.notifications?.warn?.("All actions declared. Click End Turn to proceed.");
      return;
    }

    // PROP-009: Cast Effect — a quick cast (1 click) or the cast window (one window, ≤ 4 clicks)
    if (actionId === "cast-effect") {
      await this.#declareCast(combatant, btn.dataset.quickCast ?? null, myDeclarations.length);
      return;
    }

    // Require target for attack actions
    const attackActions = ["attack-cqc", "attack-melee", "attack-ranged"];
    let target = null;
    const targeted = [...(game.user?.targets ?? [])].map(t => t.actor).filter(Boolean);
    if (attackActions.includes(actionId)) {
      target = targeted[0] ?? null;
      if (!target) {
        ui.notifications?.info?.("Select a target token on the canvas first, then click the attack.");
        return;
      }
    }

    // The weapon / profile chosen on the palette for this kind of attack
    const choice = WodActionPalettePanel.weaponChoice(combatant.actor);
    const weaponKey = actionId === "attack-melee" ? (choice.melee ?? null)
      : (["attack-ranged", "reload", "refill-clip"].includes(actionId) ? (choice.ranged ?? null) : null);

    // STORY-13.8: Reload — standard in one click; a short pick list only when the character
    // carries special ammunition this gun takes
    let ammoId;
    if (actionId === "reload") {
      const items = [...(combatant.actor?.items ?? [])];
      const gun = selectWeapon(items, "ranged", weaponKey);
      const options = gun ? compatibleAmmo(items, gun.system) : [];
      if (options.length) {
        ammoId = await WodActionPalettePanel.pickAmmo(gun.label, options, gun.system?.loaded_ammo ?? null);
        if (ammoId === undefined) return; // closed: nothing declared
      }
    }

    // STORY 11-1: Build target-aware context for maneuver picker
    let pickerContext = {};
    if (target) {
      const targetSnapshot = CombatSnapshot.from(target);
      pickerContext.targetSnapshot = targetSnapshot;
      // Check target conditions for maneuver gating
      const targetEffects = targetSnapshot.effects ?? [];
      const hasEffect = (id) => targetEffects.some(e => !e.disabled && e.flags?.wodsystem?.coreEffectId === id);
      pickerContext.targetGrappled = hasEffect("grappled") || hasEffect("held");
      pickerContext.targetStunned = ManeuverRegistry.hasTargetCondition(targetSnapshot, "blocksActions");
      pickerContext.targetImmobilized = ManeuverRegistry.hasTargetCondition(targetSnapshot, "isImmobilized");
    }

    // Add weapon context for melee attacks
    if (actionId === "attack-melee") {
      const actor = combatant.actor ?? combatant;
      // STORY-11.10: weapon_category is the single source of truth (ADR-027). The chosen
      // melee weapon / profile, else the first equipped one.
      const equippedWeapon = selectWeapon([...(actor.items ?? [])], "melee", weaponKey);
      if (equippedWeapon) {
        // M20 grips: Katana +1 damage two-handed, Polearm +2 difficulty one-handed (shield)
        const snap = CombatSnapshot.from(actor);
        const grip = gripModifiers(equippedWeapon.system, snap.capabilities?.shield ?? null);
        // Too heavy for this Strength: +1 difficulty per missing dot, on maneuvers too (STORY-13.9)
        const heavy = strengthPenalty(equippedWeapon.system, snap.system?.attributes?.strength ?? 0);
        pickerContext.weaponDifficulty = (Number(equippedWeapon.system?.difficulty) || 6) + grip.difficulty + (heavy?.value ?? 0);
        // Same parser the attack handlers use ("Str+2/L" → bonus incl. Strength, type L)
        const dmg = parseWeaponDamage(equippedWeapon.system);
        const str = snap.system?.attributes?.strength ?? 0;
        pickerContext.weaponDamage = dmg.bonus + (dmg.addsStrength ? str : 0) + grip.damage;
        pickerContext.weaponDamageType = dmg.type ?? defaultDamageType(equippedWeapon.system?.weapon_category);
        // BoS p.106: which "(Ability)" fits the weapon (Fencing / Kenjutsu: blades only)
        pickerContext.weaponCategory = equippedWeapon.system?.weapon_category || null;
      }
    }
    // Close combat with a short blade (Shiv, BoS p.108): the melee weapon's damage, kept apart from
    // weaponDamage (a CQC Jab Pistol uses the gun, not the knife)
    if (actionId === "attack-cqc") {
      const actor = combatant.actor ?? combatant;
      const blade = selectWeapon([...(actor.items ?? [])], "melee", null);
      if (blade) {
        const dmg = parseWeaponDamage(blade.system);
        const str = CombatSnapshot.from(actor).system?.attributes?.strength ?? 0;
        pickerContext.meleeWeaponDamage = dmg.bonus + (dmg.addsStrength ? str : 0);
        pickerContext.meleeWeaponDamageType = dmg.type ?? defaultDamageType(blade.system?.weapon_category);
      }
    }

    // Ranged: the firing maneuvers (3-Round Burst, Full Auto, Strafing) follow the chosen gun;
    // the ones it can't do right now show greyed out with the reason.
    if (actionId === "attack-ranged") {
      const { isGun, reasons } = fireModeReasons(combatant.actor ?? combatant, weaponKey);
      pickerContext.weaponKey = weaponKey;
      pickerContext.isGun = isGun;
      pickerContext.fireModeReasons = reasons;
      // the chosen ranged weapon, for the techniques a marksman can use (BoS p.108: Lash, Spinning Bloodbath)
      const actor = combatant.actor ?? combatant;
      const ranged = equippedRangedWeapon([...(actor.items ?? [])], weaponKey);
      if (ranged) {
        pickerContext.weaponCategory = ranged.system?.weapon_category || null;
        try {
          const rc = AttackRangedAction.buildAttackContext(CombatSnapshot.from(actor), { weaponKey });
          pickerContext.weaponDamage = rc.damageBase;
          pickerContext.weaponDamageType = rc.damageType;
        } catch { /* partial data */ }
        if (isGun) pickerContext.rangedLoaded = loadedRounds(ranged.system);
      }
    }

    // STORY-068: Open maneuver picker for CQC, Melee and Ranged attacks
    // (Ranged: Fire, 3-Round Burst, Full Auto, Strafing, Aim)
    let maneuverOverrides = {};
    let fireMode = "single";
    const pickerActions = ["attack-cqc", "attack-melee", "attack-ranged"];
    if (pickerActions.includes(actionId)) {
      const actor = combatant.actor ?? combatant;
      const maneuverConfig = await WodManeuverPickerDialog.prompt(actor, actionId, pickerContext);
      if (!maneuverConfig) return; // Player cancelled the picker
      if (actionId === "attack-ranged") fireMode = maneuverConfig.fireMode ?? "single";
      // Plain shot ("Fire"): declare with NO overrides so the ranged handler computes pool,
      // range, fire mode and damage exactly as before.
      if (!maneuverConfig.isStandardAttack) {
        // STORY-092: Pass ALL ManeuverConfig fields to declaration
        maneuverOverrides = {
          maneuverId: maneuverConfig.maneuverId,
          maneuverLabel: maneuverConfig.label,
          pool: maneuverConfig.pool,
          difficulty: maneuverConfig.difficulty,
          weaponRating: maneuverConfig.damagePool,
          damageType: maneuverConfig.damageType,
          ...(maneuverConfig.ownOpponentPenalty ? { ownOpponentPenalty: true } : {}),
          specialEffects: maneuverConfig.specialEffects ?? [],
          // Tier 3 fields
          appliesEffect: maneuverConfig.appliesEffect ?? null,
          appliesEffectToSelf: maneuverConfig.appliesEffectToSelf ?? null,
          damageTypeChoice: maneuverConfig.damageTypeChoice ?? null,
          secondaryRoll: maneuverConfig.secondaryRoll ?? null,
          selfEffect: maneuverConfig.selfEffect ?? null,
          ongoingEffect: maneuverConfig.ongoingEffect ?? null,
          armorInteraction: maneuverConfig.armorInteraction ?? null,
          damageUsesTargetStat: maneuverConfig.damageUsesTargetStat ?? null,
          addsSuccessesToDamage: maneuverConfig.addsSuccessesToDamage ?? false,
          dodgeDoesNotReduceDamageBonus: maneuverConfig.dodgeDoesNotReduceDamageBonus ?? false,
          secondPhase: maneuverConfig.secondPhase ?? null,
          cooldownTurns: maneuverConfig.cooldownTurns ?? null,
          isPreparation: maneuverConfig.isPreparation ?? false,
          fullTurn: maneuverConfig.fullTurn ?? false,
          twoAction: maneuverConfig.twoAction ?? false,
          contestedAgainst: maneuverConfig.contestedAgainst ?? null,
          defenseType: maneuverConfig.defenseType ?? null,
          isDesperateDefense: maneuverConfig.isDesperateDefense ?? false,
        };
      }
    }

    // M20 strafing: the spray covers every targeted token (hold Shift while targeting to add more)
    const strafing = actionId === "attack-ranged" && fireMode === "strafe";
    if (strafing && targeted.length < 2) {
      ui.notifications?.info?.(game.i18n.localize("WODSYSTEM.Combat.Strafe.NeedTargets"));
      return;
    }

    // ± Adjust rolls: dice / difficulty changes for this exchange (a player's need GM approval)
    let rollAdjustments;
    if (this._paletteState.adjustRolls && attackActions.includes(actionId)) {
      const adj = await WodRollAdjustDialog.prompt({
        kind: "attack",
        selfName: combatant.actor?.name ?? combatant.name,
        otherName: strafing ? "Targets" : (target?.name ?? ""),
      });
      if (!adj) return; // cancelled: nothing declared
      rollAdjustments = adj.added;
    }

    const result = await WodCombatManager.queueAction(combatant, {
      actionId,
      target,
      ...maneuverOverrides,
      position: "normal",
      numOpponents: 1,
      fireMode,
      weaponKey,
      ammoId: ammoId ?? null,
      strafeTargets: strafing ? targeted.slice(1) : undefined,
      rollAdjustments,
      declaredActionCount: this._paletteState.declaredActionCount,
      fullPool: this._paletteState.fullPool,
      actionIndex: myDeclarations.length,
    });

    if (result && !result.error) {
      ui.notifications?.info?.(`Declared: ${actionId}${target ? ` → ${target.name}` : ""}`);
      this.render();
    } else if (result?.error) {
      ui.notifications?.warn?.(result.error);
    }
  }

  /** PROP-009: declare a cast at the canvas targets (or self). */
  async #declareCast(combatant, quickCastId, actionIndex) {
    const actor = combatant.actor;
    let targets = [...(game.user?.targets ?? [])].map(t => t.actor).filter(Boolean);
    let cast;
    let picked = null;
    if (quickCastId === "retry") cast = { continueAttempt: true };
    else if (quickCastId === "ritual") cast = { continueRitual: true };
    else if (quickCastId === "last") cast = WodCastDialog.lastCast(actor);
    else if (quickCastId) cast = WodCastDialog.savedCasts(actor).find(c => c.id === quickCastId)?.cast ?? null;
    if (!cast) {
      // the canvas targets start picked; the window can add or remove anyone in the combat
      picked = await WodCastDialog.prompt(actor, { combat: combatant.combat ?? combatant.parent ?? game.combat, casterCombatantId: combatant.id, targets });
      if (!picked) return; // closed: nothing declared
      cast = picked.cast;
      targets = picked.targets ?? [];
    }
    // PROP-014: a remembered catalog Effect is rebuilt for these targets
    if (!picked && !cast.continueAttempt && !cast.continueRitual) cast = await WodCastDialog.rebuild(actor, cast, targets.map(t => t.id));
    const result = await WodCombatManager.queueAction(combatant, {
      actionId: "cast-effect",
      target: targets[0] ?? null,
      cast: { ...cast, targets },
      position: "normal",
      numOpponents: 1,
      declaredActionCount: this._paletteState.declaredActionCount,
      fullPool: this._paletteState.fullPool,
      actionIndex,
    });
    if (result?.error) {
      ui.notifications?.warn?.(result.error);
      return;
    }
    if (!cast.continueAttempt && !cast.continueRitual) await WodCastDialog.remember(actor, cast, { save: !!picked?.save, name: picked?.saveName || null });
    ui.notifications?.info?.(game.i18n.format("WODSYSTEM.Combat.Cast.Declared", {
      name: result?.maneuverLabel ?? "Cast", targets: (result?.cast?.targets ?? []).map(t => t.name).join(", "),
    }));
    this.render();
  }

  /**
   * Which round to load (STORY-13.8): one click — Standard or a carried special ammunition.
   * @returns {Promise<string|null|undefined>} ammo item id, null = standard, undefined = closed
   */
  static async pickAmmo(gunName, options, current = null) {
    const DialogV2 = foundry.applications?.api?.DialogV2;
    if (!DialogV2) return null;
    const esc = (v) => foundry.utils.escapeHTML?.(String(v ?? "")) ?? String(v ?? "");
    const mark = (id) => ((id ?? null) === (current ?? null) ? " ✓" : "");
    const buttons = [
      { action: "standard", label: `${esc(game.i18n.localize("WODSYSTEM.Combat.Ammo.Standard"))}${mark(null)}`, default: !current },
      // Item names are typed by players: escaped (DialogV2 renders labels as HTML)
      ...options.map(o => ({ action: `ammo:${o.id}`, label: `${esc(o.name)}${mark(o.id)}`, default: o.id === current })),
    ];
    const choice = await DialogV2.wait({
      window: { title: game.i18n.format("WODSYSTEM.Combat.Ammo.Title", { weapon: esc(gunName) }) },
      content: `<p>${esc(game.i18n.localize("WODSYSTEM.Combat.Ammo.Question"))}</p>`,
      buttons,
      rejectClose: false,
    });
    if (!choice) return undefined;
    return choice === "standard" ? null : choice.slice("ammo:".length);
  }

  /**
   * Declare defense intent. STORY-077: Opens maneuver picker for "defense" action.
   * Player selects a defensive maneuver (dodge, block, parry, etc.) or Cover.
   */
  async _onDeclareDefense(event) {
    const btn = event.currentTarget;
    const defenseActionId = btn.dataset.wodAction;
    if (!defenseActionId) return;

    const combat = game.combat;
    const paletteEl = this.element?.querySelector(".wod-palette");
    const paletteCombatantId = paletteEl?.dataset?.paletteCombatantId;
    const combatant = combat?.combatants?.get(paletteCombatantId) ?? combat?.combatant;
    if (!combatant) return;

    // STORY-077/095: Open maneuver picker for defensive maneuvers
    let maneuverId = defenseActionId;
    let appliesEffect = null;
    if (defenseActionId === "defense") {
      const actor = combatant.actor ?? combatant;
      const maneuverConfig = await WodManeuverPickerDialog.prompt(actor, "defense");
      if (!maneuverConfig) return; // Player cancelled

      maneuverId = maneuverConfig.maneuverId;
      // STORY-095: Cover goes through queue — GM can veto in round review
      if (maneuverConfig.appliesEffect) {
        appliesEffect = maneuverConfig.appliesEffect;
      }
    }

    // A defense declared now IS one of the character's actions (R28) and defends ONE attack:
    // it needs a free slot. The manager splits the dice (R09). Desperate Defense is the whole
    // turn on its own.
    const used = WodActionPalettePanel.usedActionSlots(combat, combatant.id);
    if (maneuverId !== "desperate-defense" && used >= this._paletteState.declaredActionCount) {
      ui.notifications?.warn?.("All actions declared. Raise the number of actions to declare another defense — each dodge or parry defends one attack.");
      return;
    }
    // ± Adjust rolls: own defense / soak, or the incoming attack / damage (GM approves a player's)
    let rollAdjustments;
    if (this._paletteState.adjustRolls) {
      const adj = await WodRollAdjustDialog.prompt({ kind: "defense", selfName: combatant.actor?.name ?? combatant.name, otherName: "Attacker" });
      if (!adj) return;
      rollAdjustments = adj.added;
    }
    const result = await WodCombatManager.queueDefense(combatant, maneuverId, { appliesEffect, rollAdjustments });

    if (result && !result.error) {
      ui.notifications?.info?.(`Defense intent: ${maneuverId} (${result.pool}d)`);
      this.render();
    } else if (result?.error) {
      ui.notifications?.warn?.(result.error);
    }
  }

  /** Undo a queued action declaration. */
  async _onUndoDeclaration(event) {
    const btn = event.currentTarget;
    const declId = btn.dataset.declarationId;
    if (!declId) return;

    const combat = game.combat;
    if (!combat) return;

    await WodCombatManager.removeQueuedAction(combat, declId);
    ui.notifications?.info?.("Declaration removed.");
    this.render();
  }

  /** Undo one declared defense. */
  async _onUndoDefense(event) {
    const combat = game.combat;
    const paletteEl = this.element?.querySelector(".wod-palette");
    const paletteCombatantId = paletteEl?.dataset?.paletteCombatantId;
    if (!combat || !paletteCombatantId) return;

    await WodCombatManager.removeDefenseIntent(combat, paletteCombatantId, event?.currentTarget?.dataset?.defenseId ?? null);
    ui.notifications?.info?.("Defense intent removed.");
    this.render();
  }

  // ---------------------------------------------------------------------------
  // Static helpers
  // ---------------------------------------------------------------------------

  /**
   * Conditions that block all actions, with a plain "when does it end" note.
   * Stunned (autoRemove nextTurn): lost this turn if applied in an earlier round, otherwise next turn.
   */
  static blockingConditions(snapshot, combat) {
    const round = combat?.round ?? 0;
    return (snapshot?.effects ?? [])
      .filter(e => !e.disabled && (e.flags?.wodsystem?.blocksActions || e.flags?.wodsystem?.isIncapacitated))
      .map(e => {
        const auto = e.flags?.wodsystem?.autoRemove;
        const started = e.duration?.startRound;
        let ends = "";
        if (auto === "nextTurn") ends = (started != null && round > started) ? "can act again after this turn" : "loses their next turn";
        else if (auto === "r39Recovery") ends = "until they recover";
        else if (auto === "gmManual") ends = "until the GM removes it";
        return { name: e.name ?? "Condition", ends };
      });
  }

  /** The weapon / profile keys the player picked: { ranged?, melee? }. */
  static weaponChoice(actor) {
    const v = actor?.getFlag?.("wodsystem", WEAPON_CHOICE_FLAG);
    return v && typeof v === "object" ? v : {};
  }

  /**
   * Split dice + / −: one die moves to (or from) action `index`, taken from (or given to) the
   * next action in line that can spare it. The total never changes; every action that rolls
   * keeps at least 1 die (M20); actions that roll nothing (aim, reload) take no dice.
   * null = nothing to move.
   * @param {boolean[]} [rolls] — which actions roll (default: all)
   */
  static moveDie(values, index, step, rolls = null) {
    const v = [...values];
    const rollsAt = (i) => !rolls || rolls[i] !== false;
    if (!v.length || index < 0 || index >= v.length || v.length < 2 || !rollsAt(index)) return null;
    const others = [];
    for (let k = 1; k < v.length; k++) {
      const j = (index + k) % v.length;
      if (rollsAt(j)) others.push(j);
    }
    if (step > 0) {
      const from = others.find(j => v[j] > 1);
      if (from === undefined) return null;
      v[from] -= 1; v[index] += 1;
      return v;
    }
    if (step < 0 && v[index] > 1 && others.length) {
      v[index] -= 1; v[others[0]] += 1;
      return v;
    }
    return null;
  }

  /** Actions this combatant has declared this round: queued actions + each declared defense (R28). */
  static usedActionSlots(combat, combatantId) {
    const mine = WodCombatManager.getActionQueue(combat).filter(d => d.combatantId === combatantId);
    if (mine.some(d => d.fullTurn)) return Number.MAX_SAFE_INTEGER; // aim / revolver reload: the whole turn
    const actions = mine.length;
    const defenses = WodCombatManager.getDefenseIntents(combat).filter(d => d.combatantId === combatantId);
    if (defenses.some(d => d.isDesperateDefense)) return Number.MAX_SAFE_INTEGER; // the whole turn
    return actions + defenses.length;
  }

  static _computeActionDisplay(actionId, snapshot) {
    const attrs = snapshot.system?.attributes ?? {};
    const abs = snapshot.system?.abilities ?? {};
    const penalty = snapshot.system?.miscellaneous?.health?.derived?.currentPenalty
      ?? snapshot.system?.health?.derived?.currentPenalty ?? 0;

    const pool = (base) => Math.max(0, base + penalty);

    // Willpower: Mortals/Mages at miscellaneous.willpower, Spirits at attributes.willpower
    const misc = snapshot.system?.miscellaneous ?? {};
    const attrWp = attrs.willpower;
    const miscWp = misc.willpower;
    const wpRaw = attrWp ?? miscWp;
    const wp = typeof wpRaw === "number" ? wpRaw : (wpRaw?.current ?? wpRaw?.permanent ?? 0);

    // STORY-067: attack-cqc is capability-aware (spirits use Willpower)
    const cqcPool = snapshot.capabilities?.soaksWithWillpower
      ? pool(Number(wp))
      : pool((attrs.dexterity ?? 0) + (abs.brawl ?? 0));

    const displays = {
      "attack-cqc":       { displayPool: cqcPool, displayDiff: 6 },
      "attack-melee":     { displayPool: pool((attrs.dexterity ?? 0) + (abs.melee ?? 0)), displayDiff: 6 },
      "attack-ranged":    { displayPool: pool((attrs.dexterity ?? 0) + (abs.firearms ?? 0)), displayDiff: 6 },
      "dodge":            { displayPool: pool((attrs.dexterity ?? 0) + (abs.athletics ?? 0)), displayDiff: 6 },
      "block":            { displayPool: pool((attrs.dexterity ?? 0) + (abs.brawl ?? 0)), displayDiff: 6 },
      "parry":            { displayPool: pool((attrs.dexterity ?? 0) + (abs.melee ?? 0)), displayDiff: 6 },
      "shield-block":     { displayPool: pool((attrs.dexterity ?? 0) + (abs.melee ?? 0)), displayDiff: 6 },
      "desperate-defense": { displayPool: pool(attrs.dexterity ?? 0), displayDiff: 6 },
      "countermagick":    { displayPool: pool(snapshot.capabilities?.aretePool ?? 0), displayDiff: 7 },
      "cast-effect":      { displayPool: pool(snapshot.capabilities?.aretePool ?? 0), displayDiff: 6 },
      "move":             { displayPool: null, displayDiff: null },
      "pass":             { displayPool: null, displayDiff: null },
    };

    return displays[actionId] ?? { displayPool: null, displayDiff: null };
  }
}
