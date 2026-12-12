import { armorTotalAgainst } from "../../items/ammunition.js";
import { WodSettings } from "../../settings/wod-settings.js";
import { armorSoak, armorSoaksLethal, armorSoaksAggravated, armorDexPenalty } from "../actions/weapon-stats.js";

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
    // ADR-026 armorInteraction.bypasses (e.g. Shiv — "bypasses all armor"): the blow finds
    // the gap, so no armor of any kind adds soak dice or enables lethal/aggravated soak.
    const bypassesArmor = !!context._armorInteraction?.bypasses;
    // STORY-13.8: the round's armor piercing (Teflon −1; Flechettes −2, old armor double)
    const armorData = SoakCalculator.#getArmorData(snapshot, context._ammoArmor ?? null);
    const armorBonus = bypassesArmor ? 0 : armorData.armorBonus;
    // Worn armor ticked "soaks lethal" / "soaks aggravated" (Equipment tab)
    const lethalWorn = bypassesArmor ? 0 : armorData.lethalArmor;
    const aggWorn = bypassesArmor ? 0 : armorData.aggArmor;
    const dexPenalty = armorData.dexPenalty;
    const magickArmorBonus = bypassesArmor ? 0 : (snapshot.system?.modifiers?.magickArmor ?? 0);
    // Special Advantage "Armor" (hide, chitin, plating): one soak die per point, soaks lethal.
    const caps = snapshot.capabilities ?? {};
    const naturalArmor = bypassesArmor ? 0 : (caps.naturalArmor ?? 0);
    const totalArmorBonus = armorBonus + magickArmorBonus + naturalArmor;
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

    // Earthbound reliquary soak (capability from the snapshot — reliquarySoak)
    if (caps.reliquarySoak) {
      return SoakCalculator.#reliquarySoak(snapshot, caps.reliquarySoak, context,
        bypassesArmor ? 0 : magickArmorBonus + naturalArmor);
    }

    // Soak rules not defined for this actor type (Demon/Earthbound pending)
    if (!snapshot.capabilities?.soakRulesDefined) {
      return { pool: 0, static: null, hardened: null, difficulty: 6, canSoak: false, source: ["Soak rules pending for this actor type"], dexPenalty: 0 };
    }

    // Mortal / Mage / Technocrat — identical rules (R07)
    let pool = 0;
    let difficulty = 6;
    const sources = [];

    if (damageType === "B") {
      pool = stamina + totalArmorBonus;
      difficulty = 6;
      sources.push(`Stamina ${stamina}`);
      SoakCalculator.#pushArmorSources(sources, totalArmorBonus, naturalArmor);

      // STORY 11-3: Iron Shirt — passive Do soak bonus (bashing only, Do 2+)
      const doDots = snapshot.system?.abilities?.do ?? 0;
      if (doDots >= 2) {
        pool += doDots;
        sources.push(`Do +${doDots} (Iron Shirt)`);
      }

    } else if (damageType === "L") {
      // Only armor that soaks lethal counts here (padding ticked off doesn't)
      const lethalArmor = lethalWorn + magickArmorBonus + naturalArmor;
      const hasLethalArmor = lethalArmor > 0;
      if (!hasLethalArmor && caps.soaksLethalDamage) {
        // Special Advantage: Soak Lethal (or Aggravated) Damage — soak as if bashing
        pool = stamina;
        difficulty = 6;
        sources.push(`Stamina ${stamina} (Soak Lethal Damage)`);
      } else if (!hasLethalArmor && WodSettings.cinematicDamage) {
        // R23a: Cinematic — lethal soakable without armor at diff 8
        pool = stamina;
        difficulty = 8;
        sources.push(`Stamina ${stamina} (Cinematic, diff 8)`);
      } else if (!hasLethalArmor) {
        return { pool: 0, static: null, hardened: null, difficulty: 6, canSoak: false, source: ["No armor — cannot soak Lethal"], dexPenalty: 0 };
      } else {
        pool = stamina + lethalArmor;
        difficulty = 6;
        sources.push(`Stamina ${stamina}`);
        SoakCalculator.#pushArmorSources(sources, lethalArmor, naturalArmor);
      }

    } else {
      // Aggravated — only soakable with special armor, aggravated-grade natural Armor,
      // or the Soak Aggravated Damage Special Advantage.
      // Worn armor ticked "soaks aggravated"; context.armorSoaksAgg = every worn piece counts
      // An effect that grants aggravated soak (Effect Manager "Soaks aggravated") also lets
      // its own armor dice count against aggravated damage.
      const wornAggArmor = context.armorSoaksAgg
        ? armorBonus + magickArmorBonus
        : aggWorn + (caps.soaksAggravatedDamage ? magickArmorBonus : 0);
      const naturalAggArmor = caps.naturalArmorSoaksAggravated ? naturalArmor : 0;
      const aggArmor = wornAggArmor + naturalAggArmor;
      if (aggArmor <= 0 && !caps.soaksAggravatedDamage) {
        return { pool: 0, static: null, hardened: null, difficulty: 6, canSoak: false, source: ["No soak vs Aggravated"], dexPenalty: 0 };
      }
      pool = stamina + aggArmor;
      difficulty = 6;
      sources.push(caps.soaksAggravatedDamage ? `Stamina ${stamina} (Soak Aggravated Damage)` : `Stamina ${stamina}`);
      if (aggArmor > 0) sources.push(`Armor +${aggArmor}`);
    }

    // R23b: Swift Mode — static soak, no roll
    if (WodSettings.swiftMode) {
      const hardened = Math.ceil(pool / 2);
      return { pool: 0, static: pool, hardened, difficulty, canSoak: pool > 0, source: sources, dexPenalty };
    }

    return SoakCalculator.#buildResult(pool, difficulty, true, sources, dexPenalty);
  }

  /**
   * The Earthbound's reliquary takes the damage. Worn armor never counts (no kevlar on a
   * sarcophagus); armor from effects (apocalyptic-form or lore powers) adds dice to an
   * improvised reliquary's roll. Same rules for bashing, lethal and aggravated.
   */
  static #reliquarySoak(snapshot, reliquary, context, effectArmor) {
    const wp = snapshot.system?.miscellaneous?.willpower ?? {};
    if (reliquary === "location") {
      if (SoakCalculator.isImmune(snapshot, context)) {
        return { pool: 0, static: null, hardened: null, difficulty: 6, canSoak: true, immune: true,
          source: ["Location reliquary: only mass damage can harm it (GM: tick \"Mass dmg\" in the Round Review)"], dexPenalty: 0 };
      }
      return { pool: 0, static: null, hardened: null, difficulty: 6, canSoak: false,
        source: ["Location reliquary: mass damage, no soak"], dexPenalty: 0 };
    }
    if (reliquary === "perfect") {
      const permanent = Math.max(0, Number(wp.permanent) || 0);
      return { pool: 0, static: null, hardened: null, difficulty: 6, canSoak: true, autoSoak: permanent,
        source: [`Perfect reliquary: permanent Willpower ${permanent} off the damage (no roll)`], dexPenalty: 0 };
    }
    // Improvised: roll temporary Willpower (+ effect armor)
    const temporary = Math.max(0, Number(wp.temporary) || 0);
    const pool = temporary + effectArmor;
    const sources = [`Improvised reliquary: temporary Willpower ${temporary}`];
    if (effectArmor > 0) sources.push(`Armor +${effectArmor}`);
    if (WodSettings.swiftMode) {
      return { pool: 0, static: pool, hardened: Math.ceil(pool / 2), difficulty: 6, canSoak: pool > 0, source: sources, dexPenalty: 0 };
    }
    return SoakCalculator.#buildResult(pool, 6, true, sources, 0);
  }

  /**
   * Can this hit harm the target at all? False for a location reliquary (only mass damage
   * harms it) unless the attack is an area attack or the GM marked it as mass damage.
   * One rule for damage (build) and for maneuver effects (CombatResolver / resolveAction).
   */
  static isImmune(snapshot, context = {}) {
    return snapshot?.capabilities?.reliquarySoak === "location" && !(context.isAoE || context.massDamage);
  }

  static #pushArmorSources(sources, totalArmorBonus, naturalArmor) {
    if (totalArmorBonus <= 0) return;
    const worn = totalArmorBonus - naturalArmor;
    if (worn > 0) sources.push(`Armor +${worn}`);
    if (naturalArmor > 0) sources.push(`Natural armor +${naturalArmor}`);
  }

  static #buildResult(pool, difficulty, canSoak, source, dexPenalty) {
    return { pool, static: null, hardened: null, difficulty, canSoak, source, dexPenalty };
  }

  static #getArmorData(snapshot, ammoArmor = null) {
    const equipped = snapshot.items?.filter(i => i.type === "armor" && i.system?.equipped) ?? [];
    const sum = (list) => armorTotalAgainst(list.map(i => i.system), armorSoak, ammoArmor);
    return {
      armorBonus: sum(equipped),
      lethalArmor: sum(equipped.filter(i => armorSoaksLethal(i.system))),
      aggArmor: sum(equipped.filter(i => armorSoaksAggravated(i.system))),
      // Reported as a negative modifier (existing contract); 0 - x keeps +0 when unarmored
      dexPenalty: 0 - equipped.reduce((total, i) => total + armorDexPenalty(i.system), 0),
    };
  }
}
