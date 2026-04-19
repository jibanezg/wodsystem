import { ActionPalette } from "./action-palette.js";
import { CombatSnapshot } from "../combat-snapshot.js";
import { WodCombatManager } from "../wod-combat-manager.js";
import { WodManeuverPickerDialog } from "./wod-maneuver-picker-dialog.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * WodActionPalettePanel — Floating combat action panel.
 * STORY-040b / STORY-061: Queue-based declaration phase.
 *
 * Actions are DECLARED (queued) during turns, not resolved immediately.
 * Defense intent is declared here. Defense TARGET selection happens at resolution (STORY-062).
 */
export class WodActionPalettePanel extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: "wod-action-palette-panel",
    classes: ["wod-action-palette-panel"],
    position: { width: 300, height: "auto" },
    window: {
      title: "Combat Actions",
      icon: "fa-solid fa-swords",
      minimizable: true,
      resizable: false,
    },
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
    showAdvanced: false,
    showSplit: false,
  };

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  open() {
    const pos = this.constructor.DEFAULT_OPTIONS.position;
    this.render(true, {
      position: {
        left: Math.max(10, (window.innerWidth - (pos.width ?? 300)) / 2),
        top: window.innerHeight - 400,
      },
    });
  }

  hide() { this.close(); }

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
        paletteCombatant = combat.combatants?.find(c => c.actor?.id === selectedToken.actor.id) ?? null;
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
      const actionsLocked = myDeclarations.length >= maxActions;

      // Get current defense intent
      const defenseIntents = WodCombatManager.getDefenseIntents(combat);
      const myDefenseIntent = defenseIntents.find(d => d.combatantId === paletteCombatant.id);

      const basePool = paletteData.splitData?.basePool ?? 0;
      const { allocation } = ActionPalette.computeAllocation(
        basePool, this._paletteState.declaredActionCount, this._paletteState.allocation,
      );

      context.wodPalette = {
        name: paletteCombatant.actor?.name ?? paletteCombatant.name ?? "Unknown",
        combatantId: paletteCombatant.id,
        isMyTurn,
        notMyTurn,
        isStunned: paletteData.isStunned ?? false,
        actionsLocked,
        attackGroups,
        defenseActions: defenseGroup?.actions ?? [],
        showAdvanced: this._paletteState.showAdvanced,
        showSplit: this._paletteState.showSplit,
        showAllocation: this._paletteState.showSplit
          && this._paletteState.declaredActionCount > 1
          && !this._paletteState.fullPool,
        position: "normal", // determined by spatial awareness at resolution time
        numOpponents: 1, // auto-detected by spatial awareness at resolution time
        fireMode: this._paletteState.fireMode,
        declaredActionCount: this._paletteState.declaredActionCount,
        allocation,
        splitData: paletteData.splitData,
        isGM,

        // Queue state
        myDeclarations: myDeclarations.map(d => ({
          id: d.id,
          actionId: d.actionId,
          targetName: d.attackerName ? `→ ${combat.combatants?.find(c => c.id === d.targetCombatantId)?.name ?? "?"}` : "",
          pool: d.pool,
          difficulty: d.difficulty,
        })),
        myDefenseIntent: myDefenseIntent ? {
          id: myDefenseIntent.id,
          defenseActionId: myDefenseIntent.defenseActionId,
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

    this.setPosition({ height: "auto" });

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

    // --- Fire mode (position + opponents handled by spatial awareness) ---
    el.querySelector(".wod-fire-mode-select")?.addEventListener("change", (e) => {
      this._paletteState.fireMode = e.target.value ?? "single";
    });

    // --- Allocation spinners ---
    el.querySelectorAll(".wod-alloc-spinner").forEach(spinner => {
      spinner.addEventListener("change", (e) => {
        const idx = parseInt(e.target.dataset.index ?? "0", 10);
        const val = Math.max(1, parseInt(e.target.value ?? "1", 10));
        const alloc = [...(this._paletteState.allocation ?? [])];
        alloc[idx] = val;
        this._paletteState.allocation = alloc;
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

    // Check action count
    const myDeclarations = WodCombatManager.getActionQueue(combat)
      .filter(d => d.combatantId === combatant.id);
    if (myDeclarations.length >= this._paletteState.declaredActionCount) {
      ui.notifications?.warn?.("All actions declared. Click End Turn to proceed.");
      return;
    }

    // Require target for attack actions
    const attackActions = ["attack-cqc", "attack-melee", "attack-ranged"];
    let target = null;
    if (attackActions.includes(actionId)) {
      target = [...(game.user?.targets ?? [])][0]?.actor ?? null;
      if (!target) {
        ui.notifications?.info?.("Select a target token on the canvas first, then click the attack.");
        return;
      }
    }

    // STORY-068: Open maneuver picker for CQC and Melee attacks
    let maneuverOverrides = {};
    const meleeActions = ["attack-cqc", "attack-melee"];
    if (meleeActions.includes(actionId)) {
      const actor = combatant.actor ?? combatant;
      const maneuverConfig = await WodManeuverPickerDialog.prompt(actor, actionId);
      if (!maneuverConfig) return; // Player cancelled the picker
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
        secondPhase: maneuverConfig.secondPhase ?? null,
        cooldownTurns: maneuverConfig.cooldownTurns ?? null,
        isPreparation: maneuverConfig.isPreparation ?? false,
        twoAction: maneuverConfig.twoAction ?? false,
        contestedAgainst: maneuverConfig.contestedAgainst ?? null,
        defenseType: maneuverConfig.defenseType ?? null,
        isDesperateDefense: maneuverConfig.isDesperateDefense ?? false,
      };
    }

    const result = await WodCombatManager.queueAction(combatant, {
      actionId,
      target,
      ...maneuverOverrides,
      position: "normal",
      numOpponents: 1,
      fireMode: this._paletteState.fireMode,
      declaredActionCount: this._paletteState.declaredActionCount,
      fullPool: this._paletteState.fullPool,
      allocatedPool: this._paletteState.allocation?.[myDeclarations.length] ?? null,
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

    const result = await WodCombatManager.queueDefense(combatant, maneuverId, { appliesEffect });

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
      "desperate-defense": { displayPool: pool(attrs.dexterity ?? 0), displayDiff: 6 },
      "countermagick":    { displayPool: pool(snapshot.capabilities?.aretePool ?? 0), displayDiff: 7 },
      "cast-effect":      { displayPool: pool(snapshot.capabilities?.aretePool ?? 0), displayDiff: 6 },
      "move":             { displayPool: null, displayDiff: null },
      "pass":             { displayPool: null, displayDiff: null },
    };

    return displays[actionId] ?? { displayPool: null, displayDiff: null };
  }
}
