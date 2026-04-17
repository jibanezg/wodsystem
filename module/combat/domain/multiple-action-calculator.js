/**
 * MultipleActionCalculator — Computes split pool for multiple declared actions.
 * R09: base pool = min of all action pools; distributed across actions.
 *
 * Full Pool mode: Time Sphere or similar bypasses the split — each action uses its own pool.
 */
export class MultipleActionCalculator {

  /**
   * Calculate the split pool for declared actions.
   * @param {Object} snapshot - CombatSnapshot
   * @param {Array<{actionId: string, poolOverride?: number}>} declaredActions
   * @param {Object} [context={}] - { fullPoolMultipleActions }
   * @returns {MultipleActionResult}
   */
  static calculate(snapshot, declaredActions, context = {}) {
    if (!declaredActions || declaredActions.length === 0) {
      return { basePool: 0, actions: [], isMultiple: false, fullPool: false };
    }

    const fullPool = context.fullPoolMultipleActions === true;

    // Compute native pool for each action
    const actions = declaredActions.map(da => ({
      actionId: da.actionId,
      computedPool: da.poolOverride ?? MultipleActionCalculator.#computePool(da.actionId, snapshot),
      allocatedDice: 0,
    }));

    // Single action: no split
    if (actions.length === 1) {
      actions[0].allocatedDice = actions[0].computedPool;
      return { basePool: actions[0].computedPool, actions, isMultiple: false, fullPool: false };
    }

    // Multiple actions
    const basePool = Math.min(...actions.map(a => a.computedPool));

    if (fullPool) {
      // Time Sphere: each action uses its own full pool
      for (const action of actions) {
        action.allocatedDice = action.computedPool;
      }
    } else {
      // Default: even split of basePool; remainder to first action
      const perAction = Math.floor(basePool / actions.length);
      const remainder = basePool % actions.length;
      for (let i = 0; i < actions.length; i++) {
        actions[i].allocatedDice = perAction + (i === 0 ? remainder : 0);
      }
    }

    return { basePool, actions, isMultiple: true, fullPool };
  }

  /**
   * Compute native pool for an action from snapshot attributes.
   * Same formulas as the corresponding action handler's buildAttackContext.
   */
  static #computePool(actionId, snapshot) {
    const attrs = snapshot.system?.attributes ?? {};
    const abilities = snapshot.system?.abilities ?? {};

    switch (actionId) {
      case "attack-melee":   return (attrs.dexterity ?? 0) + (abilities.melee ?? 0);
      case "attack-cqc":     return (attrs.dexterity ?? 0) + (abilities.brawl ?? 0);
      case "attack-ranged":  return (attrs.dexterity ?? 0) + (abilities.firearms ?? 0);
      case "dodge":          return (attrs.dexterity ?? 0) + (abilities.athletics ?? 0);
      case "block":          return (attrs.dexterity ?? 0) + (abilities.brawl ?? 0);
      case "parry":          return (attrs.dexterity ?? 0) + (abilities.melee ?? 0);
      case "cast-effect":    return snapshot.system?.arete ?? snapshot.system?.primalUtility ?? 0;
      case "countermagick":  return snapshot.system?.arete ?? snapshot.system?.primalUtility ?? 0;
      default:               return 0;
    }
  }
}
