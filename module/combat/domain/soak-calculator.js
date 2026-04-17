import { WodSettings } from "../../settings/wod-settings.js";

/**
 * SoakCalculator — Computes soak dice pool (or static value in Swift mode).
 * Returns a SoakRollContext — does NOT roll; CombatResolver calls WodDicePool.roll() with the result.
 *
 * ADR-019: capability-based branching (soaksWithWillpower, soakRulesDefined)
 * ADR-001: Swift Mode static soak
 * R07: Soak by actor type
 * R23a: Cinematic Damage
 * R23b: Swift as a Sword Blow
 * R26: Psychic Trauma
 */
export class SoakCalculator {
  /**
   * Build the soak context for a target.
   * @param {Object} snapshot - CombatSnapshot of the target
   * @param {string} damageType - "B" | "L" | "A"
   * @param {Object} context - { isPsychicAttack, armorSoaksAgg, ... }
   * @returns {SoakRollContext} { pool, static, hardened, difficulty, canSoak, source, dexPenalty }
   */
  static build(snapshot, damageType, context = {}) {
    const { armorBonus, dexPenalty } = SoakCalculator.#getArmorData(snapshot);
    const magickArmorBonus = snapshot.system?.modifiers?.magickArmor ?? 0;
    const totalArmorBonus = armorBonus + magickArmorBonus;
    const stamina = snapshot.system?.attributes?.stamina ?? 0;
    const willpower = snapshot.system?.attributes?.willpower ?? 0;

    // R26: Psychic Trauma override — soak with Willpower regardless of type/armor
    if (context.isPsychicAttack) {
      return SoakCalculator.#buildResult(willpower, 6, true, [`Willpower ${willpower} (psychic trauma)`], 0);
    }

    // ADR-019: soaksWithWillpower (Spirit or effect-granted)
    if (snapshot.capabilities?.soaksWithWillpower) {
      return SoakCalculator.#buildResult(willpower, 6, true, [`Willpower ${willpower}`], 0);
    }

    // Soak rules not defined for this actor type (Demon/Earthbound pending)
    if (!snapshot.capabilities?.soakRulesDefined) {
      return { pool: 0, static: null, hardened: null, difficulty: 6, canSoak: false, source: ["Soak rules pending for this actor type"], dexPenalty: 0 };
    }

    // Mortal / Mage / Technocrat — identical rules (R07)
    const hasArmor = totalArmorBonus > 0;
    let pool = 0;
    let difficulty = 6;
    const sources = [];

    if (damageType === "B") {
      pool = stamina + totalArmorBonus;
      difficulty = 6;
      sources.push(`Stamina ${stamina}`);
      if (totalArmorBonus > 0) sources.push(`Armor +${totalArmorBonus}`);

    } else if (damageType === "L") {
      if (!hasArmor && WodSettings.cinematicDamage) {
        // R23a: Cinematic — lethal soakable without armor at diff 8
        pool = stamina;
        difficulty = 8;
        sources.push(`Stamina ${stamina} (Cinematic, diff 8)`);
      } else if (!hasArmor) {
        return { pool: 0, static: null, hardened: null, difficulty: 6, canSoak: false, source: ["No armor — cannot soak Lethal"], dexPenalty: 0 };
      } else {
        pool = stamina + totalArmorBonus;
        difficulty = 6;
        sources.push(`Stamina ${stamina}`);
        if (totalArmorBonus > 0) sources.push(`Armor +${totalArmorBonus}`);
      }

    } else {
      // Aggravated — only soakable with special armor
      if (!context.armorSoaksAgg || !hasArmor) {
        return { pool: 0, static: null, hardened: null, difficulty: 6, canSoak: false, source: ["No soak vs Aggravated"], dexPenalty: 0 };
      }
      pool = stamina + totalArmorBonus;
      difficulty = 6;
      sources.push(`Stamina ${stamina}`, `Armor +${totalArmorBonus}`);
    }

    // R23b: Swift Mode — static soak, no roll
    if (WodSettings.swiftMode) {
      const hardened = Math.ceil(pool / 2);
      return { pool: 0, static: pool, hardened, difficulty, canSoak: pool > 0, source: sources, dexPenalty };
    }

    return SoakCalculator.#buildResult(pool, difficulty, true, sources, dexPenalty);
  }

  static #buildResult(pool, difficulty, canSoak, source, dexPenalty) {
    return { pool, static: null, hardened: null, difficulty, canSoak, source, dexPenalty };
  }

  static #getArmorData(snapshot) {
    const equipped = snapshot.items?.filter(i => i.type === "armor" && i.system?.equipped) ?? [];
    return {
      armorBonus: equipped.reduce((sum, i) => sum + (i.system?.soak_rating ?? 0), 0),
      dexPenalty: equipped.reduce((sum, i) => sum + (i.system?.dex_penalty ?? 0), 0),
    };
  }
}
