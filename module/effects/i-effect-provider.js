/**
 * IEffectProvider — Abstract base class for effect modifier providers.
 * All providers registered with EffectRegistry must implement getModifiers().
 * ADR-003: Effect System Architecture
 * ADR-022: getOpponentModifiers() for directional modifiers
 */
export class IEffectProvider {
  /**
   * Get modifiers that apply to the ACTOR's own rolls (direction: "self").
   * @param {Object} snapshot — CombatSnapshot of the rolling actor
   * @param {Object} rollContext — { rollType, sphere, weapon, attackType, ... }
   * @returns {WodModifier[]} Array of { source, label, value, type }
   */
  getModifiers(snapshot, rollContext) {
    throw new Error("IEffectProvider.getModifiers() must be implemented");
  }

  /**
   * Get modifiers from this actor's effects that apply to OPPONENTS rolling against them.
   * ADR-022: Called by CombatResolver on the TARGET snapshot to get modifiers for the ATTACKER.
   * Default returns [] — only WodActiveEffectProvider overrides this.
   * @param {Object} targetSnapshot — CombatSnapshot of the actor being attacked
   * @param {Object} rollContext — { rollType, attackType ("melee"/"ranged"), ... }
   * @returns {WodModifier[]}
   */
  getOpponentModifiers(targetSnapshot, rollContext) {
    return [];
  }
}
