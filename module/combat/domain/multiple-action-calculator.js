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
   * R09 split for actions already declared, in declaration order (M20 p. 388–389 — no
   * extra penalty per action; the 20th Anniversary rules replaced the old split system).
   * Base = the LOWEST of their normal pools; the player divides it however they like, at
   * least 1 die per action (a custom allocation must add up to the base), otherwise an even
   * split with the remainder on the first action. Full pool (Time 3 or equivalent): each
   * keeps its own pool.
   *
   * Actions that roll nothing (aim, reload — pool 0) still count as actions but take no
   * dice and don't set the lowest pool.
   *
   * impossible: more rolling actions than dice in the lowest pool (each needs 1 die).
   *
   * @param {number[]} nativePools — each action's normal pool, declaration order
   * @param {number[]|null} [custom] — the player's chosen dice per action
   * @param {{ fullPool?: boolean }} [opts]
   * @returns {{ basePool: number, allocation: number[], isSplit: boolean, customValid: boolean, impossible: boolean, rolling: boolean[] }}
   */
  static splitPools(nativePools, custom = null, { fullPool = false } = {}) {
    const pools = (nativePools ?? []).map(p => Math.max(0, Number(p) || 0));
    const rolling = pools.map(p => p > 0);
    if (pools.length <= 1 || fullPool) {
      return { basePool: pools[0] ?? 0, allocation: pools, isSplit: false, customValid: false, impossible: false, rolling };
    }
    const rollingPools = pools.filter(p => p > 0);
    const basePool = rollingPools.length ? Math.min(...rollingPools) : 0;
    const rollingCount = rollingPools.length;
    const impossible = rollingCount > basePool;

    const customValid = !impossible
      && Array.isArray(custom)
      && custom.length === pools.length
      && custom.every((v, i) => Number.isInteger(v) && (rolling[i] ? v >= 1 : v === 0))
      && custom.reduce((s, v) => s + v, 0) === basePool;
    if (customValid) return { basePool, allocation: [...custom], isSplit: true, customValid, impossible, rolling };

    const per = rollingCount ? Math.floor(basePool / rollingCount) : 0;
    let remainder = rollingCount ? basePool % rollingCount : 0;
    const allocation = pools.map((_, i) => {
      if (!rolling[i]) return 0;
      const dice = per + remainder;
      remainder = 0;
      return dice;
    });
    return { basePool, allocation, isSplit: true, customValid: false, impossible, rolling };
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
      case "shield-block":   return (attrs.dexterity ?? 0) + (abilities.melee ?? 0);
      case "cast-effect":    return snapshot.system?.arete ?? snapshot.system?.primalUtility ?? 0;
      case "countermagick":  return snapshot.system?.arete ?? snapshot.system?.primalUtility ?? 0;
      default:               return 0;
    }
  }
}
