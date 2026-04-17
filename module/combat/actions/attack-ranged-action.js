/**
 * Attack Ranged — Dex + Firearms (or Athletics for thrown/bow), diff per range.
 * Reads fireMode, aimingBonus, coverModifier from context.
 * AoE detection: if weapon has blast_area > 0, enters AoE mode (STORY-058).
 */
export const AttackRangedAction = {
  label: "WODSYSTEM.Combat.Action.AttackRanged",
  isAbortReaction: false,
  group: "attack",
  groupOrder: 10,
  groupLabel: "Attack",

  buildAttackContext(snapshot, context = {}) {
    const dex = snapshot.system?.attributes?.dexterity ?? 0;
    const weapon = snapshot.items?.find(i =>
      i.system?.equipped && i.system?.weapon_category?.startsWith("ranged")
    );

    // Thrown weapons use Athletics instead of Firearms
    const isThrown = weapon?.system?.weapon_category === "ranged-thrown";
    const skill = isThrown
      ? (snapshot.system?.abilities?.athletics ?? 0)
      : (snapshot.system?.abilities?.firearms ?? 0);

    let pool = dex + skill;
    let difficulty = context.rangeDifficulty ?? 6;

    // Fire mode modifiers (R13)
    if (context.fireMode === "autofire") {
      pool += 10;
      difficulty += 2;
    } else if (context.fireMode === "burst") {
      pool += 3;
      difficulty += 1;
    }

    // Aiming bonus (R16): +1 die/turn, max Perception
    if (context.aimingBonus) {
      pool += context.aimingBonus;
    }

    // Cover modifier on difficulty (R17)
    if (context.coverModifier) {
      difficulty += context.coverModifier;
    }

    const isAoE = (weapon?.system?.blast_area ?? 0) > 0;

    return {
      ...context,
      actionId: "attack-ranged",
      attackType: "ranged",
      pool,
      difficulty,
      damageBase: weapon?.system?.damage_rating ?? 0,
      damageType: weapon?.system?.damage_type ?? "L",
      weaponName: weapon?.name ?? "Ranged Weapon",
      isAoE,
      blastArea: weapon?.system?.blast_area ?? 0,
      blastPower: weapon?.system?.blast_power ?? 0,
    };
  },

  async execute(combatant, context = {}) {
    const ctx = AttackRangedAction.buildAttackContext(combatant.snapshot ?? combatant, context);
    return game.wod.combat.resolveAction(combatant, ctx);
  },
};
