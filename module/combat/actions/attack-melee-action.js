/**
 * Attack Melee — Dex + Melee + weapon bonus, diff 6.
 * Requires an equipped melee weapon.
 */
export const AttackMeleeAction = {
  label: "WODSYSTEM.Combat.Action.AttackMelee",
  isAbortReaction: false,
  group: "attack",
  groupOrder: 10,
  groupLabel: "Attack",

  buildAttackContext(snapshot, context = {}) {
    const dex = snapshot.system?.attributes?.dexterity ?? 0;
    const melee = snapshot.system?.abilities?.melee ?? 0;
    const weapon = snapshot.items?.find(i =>
      i.system?.equipped && ["melee-blade", "melee-club", "melee-axe"].includes(i.system?.weapon_category)
    );
    const weaponBonus = weapon?.system?.damage_rating ?? 0;

    return {
      ...context,
      actionId: "attack-melee",
      attackType: "melee",
      pool: dex + melee,
      difficulty: 6,
      weaponBonus,
      damageBase: weaponBonus,
      damageType: weapon?.system?.damage_type ?? "L",
      weaponName: weapon?.name ?? "Melee Weapon",
    };
  },

  async execute(combatant, context = {}) {
    const ctx = AttackMeleeAction.buildAttackContext(combatant.snapshot ?? combatant, context);
    return game.wod.combat.resolveAction(combatant, ctx);
  },
};
