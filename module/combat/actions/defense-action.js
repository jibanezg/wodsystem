import { detectSpecialtyFromPool } from "../domain/specialty-detector.js";

/**
 * Defense — Unified defensive action (STORY-077).
 * Replaces: dodge, block, parry, desperate-defense, countermagick.
 * Opens maneuver picker with defensive maneuvers from ManeuverRegistry.
 * Abort reaction — available even when turn-locked.
 *
 * Two sub-patterns:
 *  - Reactive (Dodge/Block/Parry/Desperate/Countermagick): returns pool/difficulty for defense roll
 *  - Proactive (Cover variants): applies status effect, no roll
 *
 * IMPORTANT: `maneuverId` and `actionId` are separate concerns.
 *  - actionId = "defense" (the registered action)
 *  - maneuverId = "dodge", "parry", "cover-partial", etc. (the selected maneuver)
 *  Never fall back from maneuverId to actionId — they serve different purposes.
 */
export const DefenseAction = {
  label: "WODSYSTEM.Combat.Action.Defense",
  isAbortReaction: true,
  group: "defense",
  groupOrder: 20,
  groupLabel: "Defense",

  /**
   * Build defense context from a selected defensive maneuver.
   * Called by CombatResolver during defense resolution.
   * @param {Object} snapshot - CombatSnapshot of the defender
   * @param {Object} context - Must include maneuverId for the selected defensive maneuver
   * @returns {Object} Defense context with pool, difficulty, defenseType, appliesEffect
   */
  buildDefenseContext(snapshot, context = {}) {
    // maneuverId is the selected defensive maneuver — never fall back to actionId
    const maneuverId = context.maneuverId || "dodge";

    const registry = game.wod?.maneuvers;
    if (registry) {
      const config = registry.compute(maneuverId, snapshot, context);
      if (config) {
        // Specialty detection from maneuver's poolAbilities
        const poolAbilities = config.poolAbilities ?? DefenseAction._defaultPoolAbilities(maneuverId);
        const { specialty, source: specialtySource } = detectSpecialtyFromPool(snapshot, poolAbilities);

        return {
          ...context,
          actionId: "defense",
          defenseType: config.defenseType || maneuverId,
          pool: config.pool,
          difficulty: config.difficulty,
          isDesperateDefense: config.isDesperateDefense || false,
          maneuverId: config.maneuverId,
          appliesEffect: config.appliesEffect || null,
          specialty,
          specialtySource,
        };
      }
    }

    // Fallback: if no registry available (tests), use dodge defaults
    const dex = snapshot.system?.attributes?.dexterity ?? 0;
    const athletics = snapshot.system?.abilities?.athletics ?? 0;
    const fallbackPool = DefenseAction._defaultPoolAbilities(maneuverId);
    const { specialty, source: specialtySource } = detectSpecialtyFromPool(snapshot, fallbackPool);
    return {
      ...context,
      actionId: "defense",
      defenseType: "dodge",
      pool: dex + athletics,
      difficulty: 6,
      maneuverId: "dodge",
      appliesEffect: null,
      specialty,
      specialtySource,
    };
  },

  /**
   * Default poolAbilities for common defense maneuvers (used when registry unavailable).
   * @param {string} maneuverId
   * @returns {string[]}
   */
  _defaultPoolAbilities(maneuverId) {
    switch (maneuverId) {
      case "block": return ["dexterity", "brawl"];
      case "parry": return ["dexterity", "melee"];
      case "shield-block": return ["dexterity", "melee"];
      case "dodge":
      default: return ["dexterity", "athletics"];
    }
  },

  async execute(combatant, context = {}) {
    const snapshot = combatant.snapshot ?? combatant;
    const ctx = DefenseAction.buildDefenseContext(snapshot, context);

    // Proactive defense (Cover): apply effect instead of rolling
    if (ctx.appliesEffect) {
      const actor = combatant.actor ?? combatant;
      if (game.wod?.coreEffectsManager) {
        await game.wod.coreEffectsManager.enableCoreEffect(actor, ctx.appliesEffect, "combat");
      }
      return { applied: true, effectId: ctx.appliesEffect, defenseType: "cover" };
    }

    return game.wod.combat.resolveAction(combatant, ctx);
  },
};
