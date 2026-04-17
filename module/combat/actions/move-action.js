/**
 * Move — Updates combatant state only. No combat rolls.
 * Walk 7yd / Jog 12+Dex / Run 20+3×Dex (R02).
 */
export const MoveAction = {
  label: "WODSYSTEM.Combat.Action.Move",
  isAbortReaction: false,
  group: "other",
  groupOrder: 40,
  groupLabel: "Other",

  buildContext(snapshot, context = {}) {
    const dex = snapshot.system?.attributes?.dexterity ?? 0;

    return {
      ...context,
      actionId: "move",
      walkYards: 7,
      jogYards: 12 + dex,
      runYards: 20 + (3 * dex),
    };
  },

  async execute(combatant, context = {}) {
    const ctx = MoveAction.buildContext(combatant.snapshot ?? combatant, context);
    return game.wod.combat.resolveAction(combatant, ctx);
  },
};
