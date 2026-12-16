import { newSteps, stepBase, stepAdd } from "../../record/roll-steps.js";
import { detectSpecialtyFromPool } from "../domain/specialty-detector.js";
import { parseWeaponDamage, defaultDamageType } from "./weapon-stats.js";
import { selectWeapon, asWeapon } from "../domain/weapon-profiles.js";
import { gripModifiers } from "../../items/shield.js";
import { strengthPenalty, statusCauses } from "../../items/item-effects.js";
import { hasFeature } from "../../items/feature-registry.js";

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
    // The melee weapon the player chose on the palette, else the first equipped one
    const weapon = asWeapon(selectWeapon(snapshot.items ?? [], "melee", context.weaponKey ?? null));
    // Sheet weapons store damage as text ("2", "Str+2", "Str+2/L"); schema items use damage_rating.
    const dmg = parseWeaponDamage(weapon?.system);
    const strength = snapshot.system?.attributes?.strength ?? 0;
    // M20 grips: Katana +1 damage two-handed, Polearm +2 difficulty one-handed (shield in hand)
    const grip = gripModifiers(weapon?.system, snapshot.capabilities?.shield ?? null);
    const weaponBonus = dmg.bonus + (dmg.addsStrength ? strength : 0) + grip.damage;

    // Specialty detection: use maneuver poolAbilities if available, else default melee pool
    const poolAbilities = context._maneuverConfig?.poolAbilities ?? ["dexterity", "melee"];
    const { specialty, source: specialtySource } = detectSpecialtyFromPool(snapshot, poolAbilities);

    // M20 melee weapons carry their own difficulty (knife 4, sword 6, axe 7). Anyone can swing
    // a weapon; without a single Melee dot it's +1 difficulty (untrained).
    const weaponDifficulty = Number(weapon?.system?.difficulty);
    const untrainedMelee = melee <= 0;
    // STORY-13.9: too heavy for this Strength — +1 difficulty per missing dot
    const heavy = strengthPenalty(weapon?.system, strength);
    const difficulty = (Number.isFinite(weaponDifficulty) && weaponDifficulty > 0 ? weaponDifficulty : 6)
      + (untrainedMelee ? 1 : 0) + grip.difficulty + (heavy?.value ?? 0);
    // PROP-013: how the pool and difficulty are built
    const steps = newSteps();
    stepBase(steps, "pool", "Dexterity", dex);
    stepAdd(steps, "pool", "Melee", melee);
    stepBase(steps, "difficulty", Number.isFinite(weaponDifficulty) && weaponDifficulty > 0 ? `${weapon?.name ?? "weapon"} difficulty` : "melee attack (M20)",
      Number.isFinite(weaponDifficulty) && weaponDifficulty > 0 ? weaponDifficulty : 6);
    if (untrainedMelee) stepAdd(steps, "difficulty", "untrained (no Melee)", 1);
    stepAdd(steps, "difficulty", grip.note ?? "grip", grip.difficulty);
    if (heavy) stepAdd(steps, "difficulty", heavy.label ?? "too heavy for this Strength", heavy.value);

    return {
      ...context,
      actionId: "attack-melee",
      attackType: "melee",
      pool: dex + melee,
      difficulty,
      steps,
      untrainedMelee,
      weaponBonus,
      damageBase: weaponBonus,
      damageType: dmg.type ?? defaultDamageType(weapon?.system?.weapon_category),
      weaponName: weapon?.name ?? "Melee Weapon",
      weaponKey: weapon?.key ?? null,
      gripNote: grip.note,
      // STORY-13.9: what the weapon / mode does beyond its numbers
      itemModifiers: heavy ? [heavy] : [],
      itemCauses: statusCauses(weapon?.system),
      noSuccessDamage: hasFeature(weapon?.system ?? {}, "flatDamage"),
      specialty,
      specialtySource,
    };
  },

  async execute(combatant, context = {}) {
    const ctx = AttackMeleeAction.buildAttackContext(combatant.snapshot ?? combatant, context);
    return game.wod.combat.resolveAction(combatant, ctx);
  },
};
