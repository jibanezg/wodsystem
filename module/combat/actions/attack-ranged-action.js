import { detectSpecialtyFromPool } from "../domain/specialty-detector.js";
import { equippedRangedWeapon, isBow } from "../domain/ranged-weapon.js";
import { roundEffects, shotArea, shotDamage } from "../../items/ammunition.js";
import { strengthPenalty, statusCauses, sightsFor, lingeringFromRound } from "../../items/item-effects.js";
import { hasFeature } from "../../items/feature-registry.js";
import { newSteps, stepBase, stepAdd } from "../../record/roll-steps.js";

/**
 * Attack Ranged — Dex + Firearms (Athletics for thrown weapons, Archery for bows), diff per range.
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
    // M20 bows: Dexterity + Archery (a secondary Skill); without it, +2 difficulty
    const bow = isBow(weapon?.system);
    const skill = isThrown
      ? (snapshot.system?.abilities?.athletics ?? 0)
      : bow ? (snapshot.system?.abilities?.archery ?? 0)
        : (snapshot.system?.abilities?.firearms ?? 0);

    let pool = dex + skill;
    // PROP-013: how the pool and difficulty are built
    const skillName = isThrown ? "Athletics" : bow ? "Archery" : "Firearms";
    const steps = newSteps();
    stepBase(steps, "pool", "Dexterity", dex);
    stepAdd(steps, "pool", skillName, skill);
    // M20: within the listed Range the difficulty is 6, unless the weapon lists its own (DIF).
    // The range band (point-blank −2, long +2) is applied at resolution from token distance.
    const weaponDifficulty = Number(weapon?.system?.difficulty);
    let difficulty = context.rangeDifficulty
      ?? (Number.isFinite(weaponDifficulty) && weaponDifficulty > 0 ? weaponDifficulty : 6);
    if (context.rangeDifficulty != null) stepBase(steps, "difficulty", "range difficulty (given)", difficulty);
    else if (Number.isFinite(weaponDifficulty) && weaponDifficulty > 0) stepBase(steps, "difficulty", `${weapon?.name ?? "weapon"} difficulty`, difficulty);
    else stepBase(steps, "difficulty", "ranged attack (M20)", difficulty);
    // M20 untrained: Firearms is a Skill, so shooting with no dots is +1 difficulty.
    // (Thrown weapons use Athletics, a Talent — no untrained penalty.)
    const untrainedFirearms = !isThrown && !bow && skill <= 0;
    if (untrainedFirearms) { difficulty += 1; stepAdd(steps, "difficulty", "untrained (no Firearms)", 1); }
    if (bow && skill <= 0) { difficulty += 2; stepAdd(steps, "difficulty", "untrained (no Archery)", 2); }

    // Fire mode modifiers (R13)
    // Strafing is full-auto hosed across several targets: same dice and difficulty (M20)
    if (context.fireMode === "autofire" || context.fireMode === "strafe") {
      pool += 10;
      difficulty += 2;
      stepAdd(steps, "pool", context.fireMode === "strafe" ? "strafing" : "full auto", 10);
      stepAdd(steps, "difficulty", context.fireMode === "strafe" ? "strafing" : "full auto", 2);
    } else if (context.fireMode === "burst") {
      pool += 3;
      difficulty += 1;
      stepAdd(steps, "pool", "3-round burst", 3);
      stepAdd(steps, "difficulty", "3-round burst", 1);
    }

    // Aiming bonus (R16): +1 die/turn, max Perception
    if (context.aimingBonus) {
      pool += context.aimingBonus;
      stepAdd(steps, "pool", "aiming", context.aimingBonus);
    }

    // Cover modifier on difficulty (R17)
    if (context.coverModifier) {
      difficulty += context.coverModifier;
      stepAdd(steps, "difficulty", "cover", context.coverModifier);
    }

    // STORY-13.9: too heavy for this Strength (the Bolan: Strength 3) — +1 difficulty per dot short
    const heavy = strengthPenalty(weapon?.system, snapshot.system?.attributes?.strength ?? 0);
    if (heavy) { difficulty += heavy.value; stepAdd(steps, "difficulty", heavy.label ?? "too heavy for this Strength", heavy.value); }

    // STORY-13.8: the round loaded in this clip (special ammo; a launcher's grenade / rocket)
    const round = weapon ? roundEffects(snapshot.items ?? [], weapon.system) : null;
    // STORY-13.7: the area the shot hits — the round's, else the chosen weapon / mode's own
    const area = weapon ? shotArea(weapon.system, round) : null;
    const isAoE = !!area;
    // Sheet weapons store damage as text; thrown weapons may be "Str+1". A round's damage
    // replaces the gun's (Rubber: bashing; Incendiary 4/A...).
    const dmg = shotDamage(weapon?.system ?? {}, round);
    const damageBase = dmg.bonus + (dmg.addsStrength ? (snapshot.system?.attributes?.strength ?? 0) : 0);

    // Specialty detection: use maneuver poolAbilities if available, else default ranged pool
    const defaultPoolAbilities = isThrown ? ["dexterity", "athletics"] : bow ? ["dexterity", "archery"] : ["dexterity", "firearms"];
    const poolAbilities = context._maneuverConfig?.poolAbilities ?? defaultPoolAbilities;
    const { specialty, source: specialtySource } = detectSpecialtyFromPool(snapshot, poolAbilities);

    return {
      ...context,
      actionId: "attack-ranged",
      attackType: "ranged",
      pool,
      difficulty,
      steps,
      damageBase,
      damageType: dmg.type ?? "L",
      weaponName: round?.name ? `${weapon?.name ?? "Ranged Weapon"} (${round.name})` : (weapon?.name ?? "Ranged Weapon"),
      // STORY-13.8: the loaded round — its name, armor piercing, and effects for 13-9
      ammo: round?.name ? {
        name: round.name,
        armor: (round.armorReduction || round.armorOldDouble) ? { reduction: round.armorReduction, oldDouble: round.armorOldDouble } : null,
        effects: round.effects,
      } : null,
      weaponKey: weapon?.key ?? null,
      isAoE,
      blastArea: area?.size ?? 0,
      blastPower: area?.power ?? 0,
      area,
      // STORY-13.9: what the weapon / mode / round does beyond its numbers. The sight is applied
      // at resolution (it needs the Aim spent on this shot).
      itemModifiers: heavy ? [heavy] : [],
      // the weapon / mode's statuses, then the loaded round's own (Tear Gas Rounds, a gas grenade)
      itemCauses: [...statusCauses(weapon?.system), ...(round?.causes ?? [])],
      lingering: lingeringFromRound(round),
      // every sight that could help; the best one that works on this shot is picked at resolution
      sights: sightsFor(snapshot.items ?? [], weapon),
      // a launcher's loaded grenade / rocket is gone: it must be reloaded (checked at the shot)
      roundMissing: round?.missing === true,
      roundItemId: round?.itemId ?? null,
      noSuccessDamage: hasFeature(weapon?.system ?? {}, "flatDamage"),
      specialty,
      specialtySource,
    };
  },

  async execute(combatant, context = {}) {
    const ctx = AttackRangedAction.buildAttackContext(combatant.snapshot ?? combatant, context);
    return game.wod.combat.resolveAction(combatant, ctx);
  },
};
