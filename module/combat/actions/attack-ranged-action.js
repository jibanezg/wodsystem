import { detectSpecialtyFromPool } from "../domain/specialty-detector.js";
import { parseWeaponDamage } from "./weapon-stats.js";
import { equippedRangedWeapon } from "../domain/ranged-weapon.js";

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
    // The weapon (or weapon profile) the player chose on the palette, else the first ranged one
    const weapon = equippedRangedWeapon(snapshot.items ?? [], context.weaponKey ?? null);

    // Thrown weapons use Athletics instead of Firearms
    const isThrown = weapon?.system?.weapon_category === "ranged-thrown";
    const skill = isThrown
      ? (snapshot.system?.abilities?.athletics ?? 0)
      : (snapshot.system?.abilities?.firearms ?? 0);

    let pool = dex + skill;
    // M20: within the listed Range the difficulty is 6, unless the weapon lists its own (DIF).
    // The range band (point-blank −2, long +2) is applied at resolution from token distance.
    const weaponDifficulty = Number(weapon?.system?.difficulty);
    let difficulty = context.rangeDifficulty
      ?? (Number.isFinite(weaponDifficulty) && weaponDifficulty > 0 ? weaponDifficulty : 6);
    // M20 untrained: Firearms is a Skill, so shooting with no dots is +1 difficulty.
    // (Thrown weapons use Athletics, a Talent — no untrained penalty.)
    const untrainedFirearms = !isThrown && skill <= 0;
    if (untrainedFirearms) difficulty += 1;

    // Fire mode modifiers (R13)
    // Strafing is full-auto hosed across several targets: same dice and difficulty (M20)
    if (context.fireMode === "autofire" || context.fireMode === "strafe") {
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
    // Sheet weapons store damage as text; thrown weapons may be "Str+1".
    const dmg = parseWeaponDamage(weapon?.system);
    const damageBase = dmg.bonus + (dmg.addsStrength ? (snapshot.system?.attributes?.strength ?? 0) : 0);

    // Specialty detection: use maneuver poolAbilities if available, else default ranged pool
    const defaultPoolAbilities = isThrown ? ["dexterity", "athletics"] : ["dexterity", "firearms"];
    const poolAbilities = context._maneuverConfig?.poolAbilities ?? defaultPoolAbilities;
    const { specialty, source: specialtySource } = detectSpecialtyFromPool(snapshot, poolAbilities);

    return {
      ...context,
      actionId: "attack-ranged",
      attackType: "ranged",
      pool,
      difficulty,
      damageBase,
      damageType: dmg.type ?? "L",
      weaponName: weapon?.name ?? "Ranged Weapon",
      weaponKey: weapon?.key ?? null,
      isAoE,
      blastArea: weapon?.system?.blast_area ?? 0,
      blastPower: weapon?.system?.blast_power ?? 0,
      specialty,
      specialtySource,
    };
  },

  async execute(combatant, context = {}) {
    const ctx = AttackRangedAction.buildAttackContext(combatant.snapshot ?? combatant, context);
    return game.wod.combat.resolveAction(combatant, ctx);
  },
};
