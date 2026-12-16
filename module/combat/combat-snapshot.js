import { areteOf, sphereRatings, avatarRating, quintessenceOf, paradoxOf } from "./domain/mage-traits.js";
import { getTraitSpecialties, getSecondaryEntrySpecialties } from "../migration/specialty-migration.js";
import { computeSpecialAdvantageCapabilities } from "./special-advantage-capabilities.js";
import { CombatMemory } from "./domain/combat-memory.js";
import { armorDexPenalty } from "./actions/weapon-stats.js";
import { equippedShield } from "../items/shield.js";
import { movementRates, movementActionPenalty } from "./domain/movement-rates.js";
import { toMeters } from "./domain/assimilate.js";
import { woundsIgnoredThisRound } from "./domain/willpower-wounds.js";

/**
 * CombatSnapshot — Immutable read of actor state at the start of a resolution chain.
 * Domain classes always read from a snapshot, never directly from a live actor.
 * ADR-010: Race condition safety
 * ADR-019: Capability-based gates — all game logic reads snapshot.capabilities.*
 * ADR-022: Effects array included for directional modifier reading
 */
export class CombatSnapshot {
  /**
   * Create a frozen snapshot of actor state.
   * @param {Actor} actor
   * @returns {Readonly<Object>}
   */
  static from(actor) {
    const items = actor.items?.map?.(i => (typeof i.toObject === "function" ? i.toObject() : { ...i })) ?? [];
    const effects = actor.effects?.map?.(e => (typeof e.toObject === "function" ? e.toObject() : { ...e })) ?? [];

    // Flatten nested attributes/abilities into simple {name: value} maps.
    // Actor data stores: system.attributes.physical.Dexterity = 3
    // Combat domain expects: snapshot.system.attributes.dexterity = 3
    // STORY-10.1: Also builds a parallel specialties map for combat specialty lookup.
    const flatAttrs = CombatSnapshot.#flatten(actor.system?.attributes ?? {});
    const flatAbils = CombatSnapshot.#flatten(actor.system?.abilities ?? {});
    const specialties = {};

    // Build specialties map from attributes and abilities. Values are string[].
    // STORY-10.1 (2026-04-24): multi-specialty shape — each trait may have N specialties.
    for (const cat of ["physical", "social", "mental"]) {
      const attrs = actor.system?.attributes?.[cat];
      if (!attrs || typeof attrs !== "object") continue;
      for (const name of Object.keys(attrs)) {
        const specs = getTraitSpecialties(actor, name);
        if (specs.length > 0) specialties[name.toLowerCase()] = specs;
      }
    }
    for (const cat of ["talents", "skills", "knowledges"]) {
      const abils = actor.system?.abilities?.[cat];
      if (!abils || typeof abils !== "object") continue;
      for (const name of Object.keys(abils)) {
        const specs = getTraitSpecialties(actor, name);
        if (specs.length > 0) specialties[name.toLowerCase()] = specs;
      }
    }

    // Merge secondary abilities (custom player-defined: system.secondaryAbilities.{category}[])
    // Each entry is { name, value, specialties: string[] }. Secondary abilities override
    // standard abilities if names collide (player chose to specialize).
    const secondary = actor.system?.secondaryAbilities ?? {};
    for (const category of ["talents", "skills", "knowledges"]) {
      const entries = secondary[category];
      if (!Array.isArray(entries)) continue;
      for (const entry of entries) {
        if (entry?.name && entry.value != null) {
          const key = String(entry.name).trim().toLowerCase();
          const val = Number(entry.value);
          if (!isNaN(val) && val > 0) {
            flatAbils[key] = val;
          }
          // Read the entry's own specialties: a lookup by name would return the
          // primary trait's list when names collide (e.g. secondary "Martial Arts").
          const specs = getSecondaryEntrySpecialties(entry);
          if (specs.length > 0) specialties[key] = specs;
        }
      }
    }

    // ADR-021: Stamina / Magick Armor effects are trait bonuses, not loose dice. "+1 Stamina"
    // raises effective Stamina wherever combat reads it (soak, Stamina pools); Magick Armor
    // is armor in SoakCalculator (soaks lethal, works in Swift mode).
    const effectTraits = CombatSnapshot.#sumTraitEffects(effects);
    if (effectTraits.stamina) flatAttrs.stamina = (flatAttrs.stamina ?? 0) + effectTraits.stamina;

    // Items rules R05: worn armor's Dexterity penalty applies to every Dexterity-based pool in
    // combat (attacks, dodge...). Lowering effective Dexterity covers them all in one place.
    // Armor with the "no Dexterity penalty" property is exempt.
    const armorPenalty = items
      .filter(i => i.type === "armor" && i.system?.equipped)
      .reduce((total, i) => total + armorDexPenalty(i.system), 0);
    if (armorPenalty > 0 && flatAttrs.dexterity != null) {
      flatAttrs.dexterity = Math.max(0, flatAttrs.dexterity - armorPenalty);
    }

    // M20 movement: how far the token has moved this round, and the dice that costs its actions
    const movement = CombatSnapshot.#roundMovement(actor, flatAttrs.dexterity);

    const data = foundry.utils.deepClone({
      id: actor.id,
      name: actor.name,
      type: actor.type,
      system: {
        health: actor.system?.health ?? actor.system?.miscellaneous?.health ?? {},
        attributes: flatAttrs,
        abilities: flatAbils,
        specialties,
        // PROP-009: Sphere ratings as numbers and Arete from where the sheets keep them
        spheres: sphereRatings(actor.system),
        combat: actor.system?.combat ?? {},
        essence: actor.system?.advantages?.essence?.current ?? actor.system?.essence,
        arete: areteOf(actor.system) || actor.system?.arete,
        quintessence: quintessenceOf(actor.system),
        paradox: paradoxOf(actor.system),
        primalUtility: actor.system?.primalUtility,
        miscellaneous: actor.system?.miscellaneous ?? {},
        modifiers: effectTraits,
        // the instruments written on the sheet (Biography → Focus → Instruments), for the cast window
        focusInstruments: (Array.isArray(actor.system?.biography?.focus?.instruments) ? actor.system.biography.focus.instruments : [])
          .map((n) => String(n ?? "").trim()).filter(Boolean),
      },
      items,
      effects,
      // STORY-084: combat memory (cooldowns, accumulators) travels with the snapshot so
      // maneuver gates can read it — the snapshot has no getFlag().
      flags: { wodsystem: { [CombatMemory.FLAG_KEY]: CombatMemory.get(actor) } },
      movement,
      // M20: a Willpower point spent this round to ignore wound penalties
      woundsIgnored: woundsIgnoredThisRound(actor),
      // M20: Effects the character keeps running by concentration (+1 difficulty per two)
      runningEffects: (actor.getFlag?.("wodsystem", "runningEffects") ?? []).length,
      capabilities: CombatSnapshot.#computeCapabilities(actor),
    });
    return Object.freeze(data);
  }

  /**
   * Distance the actor's combat token has moved this round (its movement history — cleared at
   * the start of each round by WodCombat) and the resulting action penalty.
   * @returns {{ yards: number, penaltyDice: number }}
   */
  static #roundMovement(actor, dexterity) {
    const none = { yards: 0, penaltyDice: 0 };
    try {
      if (dexterity == null || !globalThis.game?.combat?.started) return none;
      const token = actor?.token
        ?? game.combat.combatants?.find?.(c => c.actorId === actor?.id && c.token)?.token
        ?? null;
      const history = token?.movementHistory ?? [];
      if (!token?.measureMovementPath || history.length < 2) return none;
      const distance = token.measureMovementPath(history)?.distance ?? 0;
      const yards = toMeters(distance, token.parent?.grid?.units ?? "") / 0.9144;
      const health = actor.system?.miscellaneous?.health ?? actor.system?.health ?? {};
      const levels = Array.isArray(health.levels) ? health.levels : Object.values(health.levels ?? {});
      const rates = movementRates({ dexterity, healthLevels: levels });
      return { yards, penaltyDice: movementActionPenalty(yards, rates) };
    } catch {
      return none;
    }
  }

  /** Keys summed from the actor's own (direction "self") enabled effects. */
  static TRAIT_EFFECT_KEYS = {
    "system.modifiers.stamina": "stamina",
    "system.modifiers.magickArmor": "magickArmor",
  };

  static #sumTraitEffects(effects) {
    const totals = { stamina: 0, magickArmor: 0 };
    for (const effect of effects) {
      if (!effect || effect.disabled) continue;
      for (const change of effect.changes ?? []) {
        const field = CombatSnapshot.TRAIT_EFFECT_KEYS[change?.key];
        if (!field || (change.direction ?? "self") !== "self") continue;
        totals[field] += Number(change.value) || 0;
      }
    }
    return totals;
  }

  /**
   * Create a frozen pair of snapshots.
   * @param {Actor} attacker
   * @param {Actor} target
   * @returns {{ attacker: Readonly<Object>, target: Readonly<Object> }}
   */
  static fromPair(attacker, target) {
    return {
      attacker: CombatSnapshot.from(attacker),
      target: CombatSnapshot.from(target),
    };
  }

  /**
   * Flatten a nested attribute/ability structure into a simple {name: value} map.
   * Handles both flat ({dexterity: 3}) and nested ({physical: {Dexterity: 3}}) formats.
   * Keys are lowercased for consistent access (Dexterity → dexterity).
   * Object values like {current: 5, maximum: 10} are preserved as-is.
   */
  /**
   * Does the free-text Practices field list a martial practice? "Martial Arts" / "Kung Fu" anywhere; "Do"
   * only as a practice of its own in the list ("Do", "the Do", "Akashic Do") — not the word in a sentence.
   */
  static #isMartialPractice(text) {
    const s = String(text ?? "");
    if (/martial[\s-]*arts?|kung[\s-]*fu/i.test(s)) return true;
    return s.split(/[,;/\n]+|\band\b/i).map((e) => e.trim()).some((e) => /^(the\s+)?([a-z'-]+\s+)?do\b\.?(\s*\(.*\))?$/i.test(e));
  }

  static #flatten(nested) {
    const flat = {};
    if (!nested || typeof nested !== "object") return flat;

    // Convert Foundry data proxy to plain object first
    const plain = JSON.parse(JSON.stringify(nested));

    for (const key of Object.keys(plain)) {
      const val = plain[key];
      if (val === null || val === undefined) continue;

      // Direct numeric value (number or numeric string)
      const numVal = Number(val);
      if (!isNaN(numVal) && typeof val !== "object") {
        flat[key.toLowerCase()] = numVal;
      } else if (typeof val === "object" && !Array.isArray(val)) {
        // Check if it's a value object like { current: 5, maximum: 10 }
        if ("current" in val || "permanent" in val || "temporary" in val) {
          flat[key.toLowerCase()] = val;
        // STORY-10.1: Nested specialty shape — canonical { value, specialties: [] } or legacy { value, specialty: "" }
        } else if ("value" in val && ("specialties" in val || "specialty" in val)) {
          flat[key.toLowerCase()] = Number(val.value) || 0;
        } else {
          // Category object like { Dexterity: "3", Stamina: "2" }
          for (const subKey of Object.keys(val)) {
            const subVal = val[subKey];
            const subNum = Number(subVal);
            if (!isNaN(subNum) && typeof subVal !== "object") {
              flat[subKey.toLowerCase()] = subNum;
            } else if (subVal !== null && typeof subVal === "object") {
              // STORY-10.1: Nested specialty shape within a category (both canonical and legacy)
              if ("value" in subVal && ("specialties" in subVal || "specialty" in subVal)) {
                flat[subKey.toLowerCase()] = Number(subVal.value) || 0;
              } else {
                flat[subKey.toLowerCase()] = subVal;
              }
            }
          }
        }
      }
    }
    return flat;
  }

  /**
   * Compute capability flags from ALL sources.
   * ADR-019: domain classes read capabilities — never actor type or sphere names directly.
   * To add a new capability source, update ONLY this method.
   * @param {Actor} actor
   * @returns {Object}
   */
  static #computeCapabilities(actor) {
    const spheres = sphereRatings(actor.system);
    const items = actor.items ?? [];
    const effects = actor.effects ?? [];
    const type = actor.type;

    const hasSphere = (name, min) => (spheres[name] ?? 0) >= min;
    const hasItemFlag = (flag) => items.some(i => i.system?.[flag]);
    // An enabled effect grants a capability through its flag, or through a "system.behaviors.<flag>"
    // change (how the Effect Manager and status-effect templates express it).
    const behaviorOn = (c, flag) => c?.key === `system.behaviors.${flag}`
      && ![0, "0", false, "false", "", null, undefined].includes(c.value);
    const hasEffectFlag = (flag) => effects.some(e => !e.disabled
      && (e.flags?.wodsystem?.[flag] || (e.changes ?? []).some(c => behaviorOn(c, flag))));

    // Casting
    const aretePool = areteOf(actor.system);
    const canCastEffects = aretePool > 0
      || hasItemFlag("grantsCasting")
      || hasEffectFlag("grantsCasting");

    const inApocalypticForm = effects.some(e => !e.disabled
      && ["conditionId", "coreEffectId", "sourceTemplateId"].some(k => e.flags?.wodsystem?.[k] === "apocalypticForm"));

    return {
      // Casting
      canCastEffects,
      aretePool,
      canAccumulateParadox: canCastEffects || hasEffectFlag("grantsParadox"),
      // M20: Quintessence spendable per turn = Avatar (Genius) rating
      quintessencePerTurn: avatarRating(actor.system),
      canCountermagick: canCastEffects && Object.values(spheres).some(v => v >= 1),
      requiresInstrumentsToCast: type === "Technocrat" || hasEffectFlag("requiresInstruments"),

      // Spirit combat
      canAttackSpirits: type === "Spirit"
        || hasSphere("spirit", 2) || hasSphere("dimensionalScience", 2)
        || hasItemFlag("grantsEphemeralTouch"),
      canTouchEphemeralSpirits: type === "Spirit"
        || hasSphere("spirit", 2) || hasSphere("dimensionalScience", 2)
        || hasItemFlag("grantsEphemeralTouch") || hasEffectFlag("grantsEphemeralTouch"),
      canHarmEphemeralSpirits: type === "Spirit"
        || hasSphere("spirit", 3) || hasSphere("dimensionalScience", 3)
        || hasItemFlag("grantsEphemeralHarm") || hasEffectFlag("grantsEphemeralHarm"),
      canSoakSpiritDamageAtDiff6: hasSphere("spirit", 1) || hasSphere("dimensionalScience", 1)
        || hasEffectFlag("grantsSpiritSoak"),
      isMaterialized: hasEffectFlag("isMaterialized"),
      soaksWithWillpower: (type === "Spirit" && !hasEffectFlag("isMaterialized"))
        || hasEffectFlag("soaksWithWillpower"),

      // Magick dodge & countermagick
      canUseMagickDodge: canCastEffects && (
        hasSphere("entropy", 2) || hasSphere("forces", 2) || hasSphere("life", 2)
        || hasSphere("matter", 2) || hasSphere("time", 2)
        || hasEffectFlag("grantsMagickDodge")
      ),
      canWeaveReality: hasSphere("prime", 1) || hasSphere("primalUtility", 1)
        || hasEffectFlag("grantsWeaving"),

      // Martial arts (or Do) as a practice: no fast-casting penalty in a fight (core C 2214–2216).
      // Read from the focus' free-text practices — the GM can override per cast in the Round Review.
      martialPractice: CombatSnapshot.#isMartialPractice(actor.system?.biography?.focus?.practices)
        || hasEffectFlag("martialPractice"),

      // Weapon as instrument
      isWeaponAnInstrument: items.some(i =>
        i.system?.equipped && i.system?.instrument?.isInstrument
        && (i.system?.weapon_category?.startsWith("melee-") ?? false)
      ) || hasEffectFlag("weaponIsInstrument"),

      // Soak rules (NPC variants share their base type's soak rules — R07). Demons and the
      // Earthbound soak like mortals (Stamina vs bashing; armor and effects for lethal /
      // aggravated). In apocalyptic form a demon also soaks lethal with Stamina (D:tF): the
      // "Apocalyptic Form" status condition grants soaksLethal. The Earthbound always soak
      // lethal (no mortal guise) — see soaksLethalDamage below. Table ruling 2026-12-02.
      soakRulesDefined: [
        "Mortal", "Mage", "Technocrat", "Spirit", "Demon", "Earthbound",
        "Mortal-NPC", "Mage-NPC", "Technocrat-NPC", "Paragon-NPC", "Demon-NPC", "Earthbound-NPC",
      ].includes(type)
        || hasEffectFlag("soakRulesDefined"),

      // Special Advantages (natural weapons, natural armor, soak lethal/aggravated).
      // The Earthbound have no mortal guise: they always soak lethal with Stamina (table
      // ruling 2026-12-02). Demons need the "Apocalyptic Form" condition for that.
      ...(() => {
        const sa = computeSpecialAdvantageCapabilities(actor.system, hasEffectFlag);
        if (["Earthbound", "Earthbound-NPC"].includes(type)) sa.soaksLethalDamage = true;
        return sa;
      })(),

      // In apocalyptic form (the "Apocalyptic Form" status condition — applied as a core effect,
      // or from the status-effect library, which only records sourceTemplateId)
      inApocalypticForm,
      // The Earthbound soak through their reliquary (D:tF, table ruling 2026-12-03):
      //   "improvised" — roll temporary Willpower (+ armor from apocalyptic-form / lore effects)
      //   "perfect"    — permanent Willpower comes off the damage, no roll
      //   "location"   — only mass damage (explosions, area attacks, GM call) harms it
      // In apocalyptic form they use the normal rules (Stamina + armor) instead.
      reliquarySoak: (["Earthbound", "Earthbound-NPC"].includes(type)
        && ["improvised", "perfect", "location"].includes(actor.system?.reliquary)
        && !inApocalypticForm)
        ? actor.system.reliquary : null,

      // M20 shields: the best equipped one ({ name, rating, difficulty, soaksAggravated,
      // occupiesHand }) or null — attack difficulty in hand-to-hand, success reduction vs projectiles
      shield: equippedShield([...items]),
    };
  }
}
