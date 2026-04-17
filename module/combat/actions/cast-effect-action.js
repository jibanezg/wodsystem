/**
 * Cast Effect — Opens WodCastDialog (STORY-018), then routes through SpellResolver.
 * ADR-017: Always sets requiresGmInput: true — spell casts always trigger GM intercept.
 * ADR-019: reads capabilities.aretePool.
 */
export const CastEffectAction = {
  label: "WODSYSTEM.Combat.Action.CastEffect",
  isAbortReaction: false,
  group: "magic",
  groupOrder: 30,
  groupLabel: "Magic",

  buildContext(snapshot, context = {}) {
    const aretePool = snapshot.capabilities?.aretePool ?? snapshot.system?.arete ?? 0;

    return {
      ...context,
      actionId: "cast-effect",
      attackType: "magick",
      pool: aretePool,
      difficulty: context.castingDifficulty ?? 5,
      requiresGmInput: true,
      requiresClassification: true,
      interceptReason: "Spell cast requires GM review (ADR-017)",
    };
  },

  async execute(combatant, context = {}) {
    const ctx = CastEffectAction.buildContext(combatant.snapshot ?? combatant, context);
    return game.wod.combat.resolveAction(combatant, ctx);
  },
};
