/**
 * EffectRegistry — Collects modifiers from all registered IEffectProvider instances.
 * Registered as game.wod.effects in the init hook.
 * ADR-003: Effect System Architecture
 * ADR-022: Supports both self-directed and opponent-directed modifier collection.
 */
export class EffectRegistry {
  #providers = [];

  /**
   * Register an effect provider.
   * @param {IEffectProvider} provider — Must implement getModifiers()
   * @throws {Error} if provider doesn't implement getModifiers
   */
  register(provider) {
    if (typeof provider.getModifiers !== "function") {
      throw new Error("EffectRegistry: provider must implement getModifiers()");
    }
    this.#providers.push(provider);
  }

  /**
   * Collect all self-directed modifiers from all providers for the given actor.
   * @param {Object} snapshot — CombatSnapshot of the rolling actor
   * @param {Object} rollContext — { rollType, sphere, weapon, attackType, ... }
   * @returns {WodModifier[]} Flat array of all modifiers from all providers
   */
  getModifiers(snapshot, rollContext) {
    return this.#providers.flatMap(p => p.getModifiers(snapshot, rollContext));
  }

  /**
   * Collect all opponent-directed modifiers from all providers for the given target.
   * ADR-022: Called with the TARGET's snapshot; returns modifiers that affect the ATTACKER.
   * @param {Object} targetSnapshot — CombatSnapshot of the actor being attacked
   * @param {Object} rollContext — { rollType, attackType ("melee"/"ranged"), ... }
   * @returns {WodModifier[]} Flat array of opponent-directed modifiers
   */
  getOpponentModifiers(targetSnapshot, rollContext) {
    return this.#providers
      .filter(p => typeof p.getOpponentModifiers === "function")
      .flatMap(p => p.getOpponentModifiers(targetSnapshot, rollContext));
  }

  /**
   * Get the number of registered providers. Useful for testing.
   * @returns {number}
   */
  get providerCount() {
    return this.#providers.length;
  }
}
