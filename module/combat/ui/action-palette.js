import { CombatSnapshot } from "../combat-snapshot.js";
import { ActionValidator } from "../domain/action-validator.js";
import { MultipleActionCalculator } from "../domain/multiple-action-calculator.js";
import { reloadedWeaponKeys } from "../domain/ranged-weapon.js";

/**
 * ActionPalette — Computes the data model for the combat tracker action palette.
 * Pure computation — no DOM, no Foundry rendering.
 *
 * STORY-040: Groups actions, computes valid/disabled state, handles split actions.
 */
export class ActionPalette {
  /**
   * Build the palette data for a combatant.
   * STORY-078: Groups discovered dynamically from registry.getGroups().
   * @param {Object} combatant — WodCombatant with .actor
   * @param {Object} registry — WodCombatActionRegistry
   * @param {Object} [options={}] — { declaredActionCount, fullPool, turnLocked }
   * @returns {PaletteData}
   */
  static build(combatant, registry, options = {}) {
    const actor = combatant?.actor;
    if (!actor) return ActionPalette.#emptyPalette();

    const snapshot = CombatSnapshot.from(actor);
    // An empty gun / un-nocked bow can still shoot after a reload of it declared earlier this turn
    const reloadedKeys = reloadedWeaponKeys(actor.getFlag?.("wodsystem", "combatDeclarations") ?? []);
    const validActions = ActionValidator.getValidActions(snapshot, registry, { reloadedKeys });
    const isStunned = validActions.length === 0;

    // STORY-078: Discover groups dynamically from registry
    const registryGroups = registry.getGroups();

    // Build grouped action buttons
    const groups = registryGroups.map(group => ({
      ...group,
      actions: group.actionIds
        .filter(id => registry.has(id))
        .map(id => {
          const def = registry.get(id);
          const isValid = validActions.includes(id);
          const isAbort = def.isAbortReaction ?? false;
          return {
            actionId: id,
            label: def.label,
            isAbortReaction: isAbort,
            disabled: !isValid && !isAbort,
            isValid,
          };
        }),
    })).filter(g => g.actions.length > 0);

    // Split action computation
    const declaredCount = options.declaredActionCount ?? 1;
    const fullPool = options.fullPool ?? false;
    let splitData = null;

    if (declaredCount > 1 && !fullPool) {
      // Compute base pool using MultipleActionCalculator
      const declaredActions = options.declaredActions ?? [];
      if (declaredActions.length > 0) {
        splitData = MultipleActionCalculator.calculate(snapshot, declaredActions, { fullPoolMultipleActions: false });
      }
    }

    return {
      actorName: actor.name,
      groups,
      isStunned,
      validActionIds: validActions,
      declaredActionCount: declaredCount,
      fullPool,
      splitData,
      turnLocked: options.turnLocked ?? false,
    };
  }

  /**
   * Compute dice allocation for split actions.
   * @param {number} basePool — total dice to distribute
   * @param {number} actionCount — number of actions
   * @param {number[]} [customAllocation] — optional player override
   * @returns {{ allocation: number[], basePool: number }}
   */
  static computeAllocation(basePool, actionCount, customAllocation = null) {
    if (actionCount <= 1) return { allocation: [basePool], basePool };

    if (customAllocation && customAllocation.length === actionCount) {
      // Validate: total must equal basePool, min 1 per action
      const total = customAllocation.reduce((s, v) => s + v, 0);
      const allValid = customAllocation.every(v => v >= 1);
      if (total === basePool && allValid) {
        return { allocation: customAllocation, basePool };
      }
    }

    // Default: even split with remainder to first action
    const perAction = Math.floor(basePool / actionCount);
    const remainder = basePool % actionCount;
    const allocation = Array.from({ length: actionCount }, (_, i) =>
      i === 0 ? perAction + remainder : perAction
    );

    // Ensure minimum 1 per action
    for (let i = 0; i < allocation.length; i++) {
      if (allocation[i] < 1) allocation[i] = 1;
    }

    return { allocation, basePool };
  }

  static #emptyPalette() {
    return {
      actorName: null,
      groups: [],
      isStunned: true,
      validActionIds: [],
      declaredActionCount: 1,
      fullPool: false,
      splitData: null,
      turnLocked: false,
    };
  }
}
