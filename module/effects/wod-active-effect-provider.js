import { IEffectProvider } from "./i-effect-provider.js";

/**
 * WodActiveEffectProvider — Reads WodActiveEffect changes[] from actor effects
 * and returns them as WodModifier objects for the EffectRegistry pipeline.
 *
 * ADR-021: Unified key paths — system.modifiers.pool, .difficulty, .stamina
 * ADR-022: Directional modifiers — effects with direction:"opponent" modify the
 *          attacker when they attack the bearer, not the bearer's own rolls.
 *
 * Two methods:
 *  - getModifiers(snapshot, rollContext) — returns direction:"self" modifiers
 *  - getOpponentModifiers(targetSnapshot, rollContext) — returns direction:"opponent" modifiers
 */
export class WodActiveEffectProvider extends IEffectProvider {

  /** Key paths we recognize as dice/difficulty modifiers */
  static MODIFIER_KEYS = {
    "system.modifiers.pool": "dice",
    "system.modifiers.difficulty": "difficulty",
    "system.modifiers.stamina": "dice", // stamina bonus treated as dice for soak rolls
    "system.modifiers.magickArmor": "dice", // magick armor soak bonus
  };

  /**
   * Get modifiers that apply to the ACTOR's own rolls (direction: "self" or unset).
   */
  getModifiers(snapshot, rollContext) {
    const effects = snapshot.effects ?? snapshot.system?.effects ?? [];
    return WodActiveEffectProvider.#extractModifiers(effects, "self", rollContext);
  }

  /**
   * Get modifiers from the TARGET's effects that apply to the ATTACKER's roll.
   * ADR-022: reads direction:"opponent", "opponent-melee", "opponent-ranged".
   */
  getOpponentModifiers(targetSnapshot, rollContext) {
    const effects = targetSnapshot.effects ?? targetSnapshot.system?.effects ?? [];
    return WodActiveEffectProvider.#extractModifiers(effects, "opponent", rollContext);
  }

  /**
   * Extract modifiers from an effects array, filtered by direction.
   * @param {Object[]} effects - Array of effect data (from snapshot)
   * @param {string} directionFilter - "self" or "opponent"
   * @param {Object} rollContext - { attackType, ... }
   * @returns {WodModifier[]}
   */
  static #extractModifiers(effects, directionFilter, rollContext) {
    const modifiers = [];

    for (const effect of effects) {
      if (effect.disabled) continue;
      const changes = effect.changes ?? [];

      for (const change of changes) {
        const modType = WodActiveEffectProvider.MODIFIER_KEYS[change.key];
        if (!modType) continue;

        const direction = change.direction ?? "self";

        if (directionFilter === "self" && direction !== "self") continue;
        if (directionFilter === "opponent") {
          if (direction === "self") continue;

          // Filter by attack type for melee/ranged variants
          if (direction === "opponent-melee" && rollContext.attackType === "ranged") continue;
          if (direction === "opponent-ranged" && rollContext.attackType === "melee") continue;
        }

        modifiers.push({
          source: effect.name ?? "ActiveEffect",
          label: effect.name ?? effect.id ?? "Effect",
          value: Number(change.value) || 0,
          type: modType,
        });
      }
    }

    return modifiers;
  }
}
