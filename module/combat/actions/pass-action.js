/**
 * Pass — End turn without acting. No rolls.
 */
export const PassAction = {
  label: "WODSYSTEM.Combat.Action.Pass",
  isAbortReaction: false,
  group: "other",
  groupOrder: 40,
  groupLabel: "Other",

  buildContext(snapshot, context = {}) {
    return {
      ...context,
      actionId: "pass",
    };
  },

  async execute(combatant, context = {}) {
    const ctx = PassAction.buildContext(combatant.snapshot ?? combatant, context);
    return game.wod.combat.resolveAction(combatant, ctx);
  },
};
