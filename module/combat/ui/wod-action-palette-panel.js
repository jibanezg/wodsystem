import { ActionPalette } from "./action-palette.js";
import { gripModifiers } from "../../items/shield.js";
import { parseWeaponDamage, defaultDamageType } from "../actions/weapon-stats.js";
import { CombatSnapshot } from "../combat-snapshot.js";
import { findCombatantForActor } from "../combatant-lookup.js";
import { WodCombatManager } from "../wod-combat-manager.js";
import { WodManeuverPickerDialog } from "./wod-maneuver-picker-dialog.js";
import { ManeuverRegistry } from "../domain/maneuver-registry.js";
import { fireModeReasons } from "./fire-mode-gate.js";
import { WodRollAdjustDialog } from "./wod-roll-adjust-dialog.js";
import { describeAdjustment } from "../domain/combat-roll-adjustments.js";
import { drunkenStyleGate } from "../domain/maneuver-gates.js";
import { woundsIgnoredThisRound } from "../domain/willpower-wounds.js";
import { weaponOptions, selectWeapon } from "../domain/weapon-profiles.js";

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

  /** @override — dock into the left UI column, just above the players list. */
  _insertElement(element) {
    const existing = document.getElementById(element.id);
    if (existing) { existing.replaceWith(element); return; }
    const players = document.getElementById("players");
    const column = players?.parentElement ?? document.getElementById("ui-left-column-1");
    if (!column) { super._insertElement(element); return; }
    column.insertBefore(element, players && players.parentElement === column ? players : null);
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
    if (!panel.rendered) { panel.open(); return; }
    panel.setCollapsed(false);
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
        button: true,
        onChange: () => WodActionPalettePanel.show(),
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
        WodActionPalettePanel.show();
      });
      column.appendChild(btn);
    });

    game.keybindings?.register?.("wodsystem", "openActionPalette", {
      name: "WODSYSTEM.Combat.Palette.Keybinding.Name",
      hint: "WODSYSTEM.Combat.Palette.Keybinding.Hint",
      editable: [{ key: "KeyA", modifiers: ["Shift"] }],
      onDown: () => { WodActionPalettePanel.show(); return true; },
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
      else panel.open();
    };

    // Core combat lifecycle
    Hooks.on("combatStart", tryRender);
    Hooks.on("updateCombat", tryRender);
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

      const attackGroups = enrichedGroups.filter(g => g.id !== "defense");
      const defenseGroup = enrichedGroups.find(g => g.id === "defense");

      // Get current queue state for this combatant
      const actionQueue = WodCombatManager.getActionQueue(combat);
      const myDeclarations = actionQueue.filter(d => d.combatantId === paletteCombatant.id);
      const maxActions = this._paletteState.declaredActionCount;
      const actionsLocked = WodActionPalettePanel.usedActionSlots(combat, paletteCombatant.id) >= maxActions;

      // Get current defense intent
      const defenseIntents = WodCombatManager.getDefenseIntents(combat);
      const myDefenseIntent = defenseIntents.find(d => d.combatantId === paletteCombatant.id);

      // R09: the split of what's actually been declared (lowest pool, divided). Stored on
      // the declarations by the manager, so Round Review and resolution see the same dice.
      const split = WodCombatManager.computeSplit(combat, paletteCombatant.actor);
      const allocation = split.isSplit
        ? split.slots.map((slot, i) => ({ index: i, label: slot.label, dice: split.allocation[i] }))
        : [];

      // Weapon choice: every equipped weapon / weapon profile, per kind of attack. A selector
      // shows only when there's more than one to choose from.
      const weaponChoice = WodActionPalettePanel.weaponChoice(paletteCombatant.actor);
      const weaponList = (kind) => {
        const items = [...(paletteCombatant.actor?.items ?? [])].filter(i => i?.type === "weapon");
        const options = weaponOptions(items, kind);
        const chosen = selectWeapon(items, kind, weaponChoice[kind])?.key ?? null;
        return options.map(o => ({ key: o.key, label: o.label, selected: o.key === chosen }));
      };
      const rangedWeapons = weaponList("ranged");
      const meleeWeapons = weaponList("melee");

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
        myDefenseIntent: myDefenseIntent ? {
          id: myDefenseIntent.id,
          defenseActionId: myDefenseIntent.defenseActionId,
          adjustments: (myDefenseIntent.rollAdjustments ?? []).map(e => ({
            text: describeAdjustment(e, { targetLabel: "attacker's" }), status: e.by === "gm" ? "GM" : e.status,
          })),
          pool: myDefenseIntent.pool,
        } : null,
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

    // --- Defense intent buttons ---
    el.querySelectorAll(".wod-btn-react:not([disabled])").forEach(btn => {
      btn.addEventListener("click", this._onDeclareDefense.bind(this));
    });

    // --- Undo declaration ---
    el.querySelectorAll(".wod-undo-btn").forEach(btn => {
      btn.addEventListener("click", this._onUndoDeclaration.bind(this));
    });

    // --- Undo defense intent ---
    el.querySelector(".wod-undo-defense")?.addEventListener("click", this._onUndoDefense.bind(this));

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

    // --- Split select ---
    el.querySelector(".wod-split-select")?.addEventListener("change", (e) => {
      this._paletteState.declaredActionCount = parseInt(e.target.value ?? "1", 10);
      this._paletteState.allocation = null;
      this.render();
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
    el.querySelectorAll(".wod-alloc-spinner").forEach(spinner => {
      spinner.addEventListener("change", async () => {
        const combat = game.combat;
        const combatant = combat?.combatants?.get(el.querySelector(".wod-palette")?.dataset?.paletteCombatantId ?? "");
        const actor = combatant?.actor;
        if (!actor) return;
        const values = [...el.querySelectorAll(".wod-alloc-spinner")].map(s => Math.max(0, parseInt(s.value, 10) || 0));
        const split = await WodCombatManager.setSplitAllocation(combat, actor, values);
        if (split && !split.customValid) {
          ui.notifications?.warn?.(`The dice must add up to ${split.basePool}: using an even split until they do.`);
        }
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
      : (["attack-ranged", "reload"].includes(actionId) ? (choice.ranged ?? null) : null);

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
      const equippedWeapon = selectWeapon([...(actor.items ?? [])].filter(i => i?.type === "weapon"), "melee", weaponKey);
      if (equippedWeapon) {
        // M20 grips: Katana +1 damage two-handed, Polearm +2 difficulty one-handed (shield)
        const snap = CombatSnapshot.from(actor);
        const grip = gripModifiers(equippedWeapon.system, snap.capabilities?.shield ?? null);
        pickerContext.weaponDifficulty = (Number(equippedWeapon.system?.difficulty) || 6) + grip.difficulty;
        // Same parser the attack handlers use ("Str+2/L" → bonus incl. Strength, type L)
        const dmg = parseWeaponDamage(equippedWeapon.system);
        const str = snap.system?.attributes?.strength ?? 0;
        pickerContext.weaponDamage = dmg.bonus + (dmg.addsStrength ? str : 0) + grip.damage;
        pickerContext.weaponDamageType = dmg.type ?? defaultDamageType(equippedWeapon.system?.weapon_category);
      }
    }

    // Ranged: the firing maneuvers (3-Round Burst, Full Auto, Strafing) follow the chosen gun;
    // the ones it can't do right now show greyed out with the reason.
    if (actionId === "attack-ranged") {
      const { isGun, reasons } = fireModeReasons(combatant.actor ?? combatant, weaponKey);
      pickerContext.weaponKey = weaponKey;
      pickerContext.isGun = isGun;
      pickerContext.fireModeReasons = reasons;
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

    // A defense declared now IS one of the character's actions (R28): it needs a free slot,
    // unless it replaces a defense already declared. The manager splits the dice (R09).
    const hasDefense = WodCombatManager.getDefenseIntents(combat).some(d => d.combatantId === combatant.id);
    const used = WodActionPalettePanel.usedActionSlots(combat, combatant.id);
    if (!hasDefense && used >= this._paletteState.declaredActionCount) {
      ui.notifications?.warn?.("All actions declared. Raise the number of actions (split) to also declare a defense.");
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

  /** Undo defense intent. */
  async _onUndoDefense() {
    const combat = game.combat;
    const paletteEl = this.element?.querySelector(".wod-palette");
    const paletteCombatantId = paletteEl?.dataset?.paletteCombatantId;
    if (!combat || !paletteCombatantId) return;

    await WodCombatManager.removeDefenseIntent(combat, paletteCombatantId);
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

  /** Actions this combatant has declared this round: queued actions + a declared defense (R28). */
  static usedActionSlots(combat, combatantId) {
    const mine = WodCombatManager.getActionQueue(combat).filter(d => d.combatantId === combatantId);
    if (mine.some(d => d.fullTurn)) return Number.MAX_SAFE_INTEGER; // revolver reload: the whole turn
    const actions = mine.length;
    const defense = WodCombatManager.getDefenseIntents(combat).some(d => d.combatantId === combatantId) ? 1 : 0;
    return actions + defense;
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
