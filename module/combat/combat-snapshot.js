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
    const flatAttrs = CombatSnapshot.#flatten(actor.system?.attributes ?? {});
    const flatAbils = CombatSnapshot.#flatten(actor.system?.abilities ?? {});

    // Merge secondary abilities (custom player-defined: system.secondaryAbilities.{category}[])
    // Each entry is { name: string, value: number }. Merged into same flat map so gates work.
    // Secondary abilities override standard abilities if names collide (player chose to specialize).
    const secondary = actor.system?.secondaryAbilities ?? {};
    for (const category of ["talents", "skills", "knowledges"]) {
      const entries = secondary[category];
      if (!Array.isArray(entries)) continue;
      for (const entry of entries) {
        if (entry?.name && entry.value != null) {
          const key = entry.name.toLowerCase();
          const val = Number(entry.value);
          if (!isNaN(val) && val > 0) {
            flatAbils[key] = val;
          }
        }
      }
    }

    const data = foundry.utils.deepClone({
      id: actor.id,
      name: actor.name,
      type: actor.type,
      system: {
        health: actor.system?.health ?? actor.system?.miscellaneous?.health ?? {},
        attributes: flatAttrs,
        abilities: flatAbils,
        spheres: actor.system?.spheres ?? {},
        combat: actor.system?.combat ?? {},
        essence: actor.system?.essence,
        arete: actor.system?.arete,
        primalUtility: actor.system?.primalUtility,
        miscellaneous: actor.system?.miscellaneous ?? {},
      },
      items,
      effects,
      capabilities: CombatSnapshot.#computeCapabilities(actor),
    });
    return Object.freeze(data);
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
        } else {
          // Category object like { Dexterity: "3", Stamina: "2" }
          for (const subKey of Object.keys(val)) {
            const subVal = val[subKey];
            const subNum = Number(subVal);
            if (!isNaN(subNum) && typeof subVal !== "object") {
              flat[subKey.toLowerCase()] = subNum;
            } else if (subVal !== null && typeof subVal === "object") {
              flat[subKey.toLowerCase()] = subVal;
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
    const spheres = actor.system?.spheres ?? {};
    const items = actor.items ?? [];
    const effects = actor.effects ?? [];
    const type = actor.type;

    const hasSphere = (name, min) => (spheres[name] ?? 0) >= min;
    const hasItemFlag = (flag) => items.some(i => i.system?.[flag]);
    const hasEffectFlag = (flag) => effects.some(e => e.flags?.wodsystem?.[flag]);

    // Casting
    const canCastEffects = (actor.system?.arete ?? 0) > 0
      || (actor.system?.primalUtility ?? 0) > 0
      || hasItemFlag("grantsCasting")
      || hasEffectFlag("grantsCasting");

    const aretePool = (actor.system?.arete ?? 0) || (actor.system?.primalUtility ?? 0);

    return {
      // Casting
      canCastEffects,
      aretePool,
      canAccumulateParadox: canCastEffects || hasEffectFlag("grantsParadox"),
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

      // Weapon as instrument
      isWeaponAnInstrument: items.some(i =>
        i.system?.equipped && i.system?.instrument?.isInstrument
        && ["melee-blade", "melee-club", "melee-axe"].includes(i.system?.weapon_category)
      ) || hasEffectFlag("weaponIsInstrument"),

      // Soak rules
      soakRulesDefined: ["Mortal", "Mage", "Technocrat", "Spirit"].includes(type)
        || hasEffectFlag("soakRulesDefined"),
    };
  }
}
