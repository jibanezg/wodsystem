import { newSteps, stepBase, stepAdd } from "../../record/roll-steps.js";
import { detectSpecialtyFromPool } from "../domain/specialty-detector.js";

/**
 * Attack CQC (Close Quarters Combat) — capability-aware pool.
 * STORY-067: Single button for all actor types.
 *
 * - Spirits: pool = Willpower, damage = Rage (R15)
 * - Others: pool = Dex + Brawl, damage = Strength
 *
 * Routing to CombatResolver vs SpiritCombatResolver happens at resolution time
 * based on capabilities (ADR-019), not at declaration time.
 */
export const AttackCqcAction = {
  label: "WODSYSTEM.Combat.Action.AttackCqc",
  isAbortReaction: false,
  group: "attack",
  groupOrder: 10,
  groupLabel: "Attack",

  buildAttackContext(snapshot, context = {}) {
    // ADR-019: capability-based pool selection
    if (snapshot.capabilities?.soaksWithWillpower) {
      // Spirit: Willpower for attack, Rage for damage
      const wpRaw = snapshot.system?.attributes?.willpower;
      const willpower = typeof wpRaw === "number" ? wpRaw : Number(wpRaw?.current ?? wpRaw?.permanent ?? 0);
      const rageRaw = snapshot.system?.attributes?.rage;
      const rage = typeof rageRaw === "number" ? rageRaw : Number(rageRaw?.current ?? 0);

      return {
        ...context,
        actionId: "attack-cqc",
        attackType: "spirit",
        pool: willpower,
        difficulty: 6,
        steps: stepBase(stepBase(newSteps(), "pool", "Willpower (spirit)", willpower), "difficulty", "spirit attack (M20)", 6),
        damageBase: rage,
        damageType: "B",
      };
    }

    // Non-spirit: Dex + Brawl, Strength damage
    const dex = snapshot.system?.attributes?.dexterity ?? 0;
    const brawl = snapshot.system?.abilities?.brawl ?? 0;

    // Specialty detection: use maneuver poolAbilities if available, else default CQC pool
    const poolAbilities = context._maneuverConfig?.poolAbilities ?? ["dexterity", "brawl"];
    const { specialty, source: specialtySource } = detectSpecialtyFromPool(snapshot, poolAbilities);

    return {
      ...context,
      actionId: "attack-cqc",
      attackType: "melee",
      pool: dex + brawl,
      difficulty: 6,
      steps: stepBase(stepAdd(stepBase(newSteps(), "pool", "Dexterity", dex), "pool", "Brawl", brawl), "difficulty", "brawl attack (M20)", 6),
      damageBase: snapshot.system?.attributes?.strength ?? 0,
      damageType: "B",
      specialty,
      specialtySource,
    };
  },

  async execute(combatant, context = {}) {
    const ctx = AttackCqcAction.buildAttackContext(combatant.snapshot ?? combatant, context);
    return game.wod.combat.resolveAction(combatant, ctx);
  },
};
