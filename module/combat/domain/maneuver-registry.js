/**
 * ManeuverRegistry — Data-driven registry of combat maneuvers (R30/R31/R34/R40/R41).
 * Each maneuver is registered with eligibility gates, pool formula, and special effects.
 * New maneuver = one register() call, no code changes.
 *
 * ADR-019: Eligibility uses snapshot capabilities, not actor.type.
 */
import { CombatMemory } from "./combat-memory.js";
export class ManeuverRegistry {
  #maneuvers = new Map();

  /**
   * Check if any Gate-role status effect on the snapshot enables a maneuver.
   * Reads flags.wodsystem.gatesManeuvers from active effects (STORY-079).
   * @param {Object} snapshot — CombatSnapshot
   * @param {string} maneuverId — The maneuver to check
   * @returns {boolean}
   */
  static hasGateEffect(snapshot, maneuverId) {
    if (!snapshot.effects) return false;
    return snapshot.effects.some(e => {
      if (e.disabled) return false;
      const flags = e.flags?.wodsystem;
      if (flags?.role !== "gate") return false;
      return flags.gatesManeuvers?.includes(maneuverId) ?? false;
    });
  }

  /**
   * Check if the target has a specific condition flag active.
   * @param {Object} targetSnapshot — CombatSnapshot of target
   * @param {string} flagName — e.g., "blocksActions", "isImmobilized"
   * @returns {boolean}
   */
  static hasTargetCondition(targetSnapshot, flagName) {
    if (!targetSnapshot?.effects) return false;
    return targetSnapshot.effects.some(e => !e.disabled && e.flags?.wodsystem?.[flagName] === true);
  }

  /**
   * Register a maneuver.
   * @param {string} id
   * @param {ManeuverDef} def
   */
  register(id, def) {
    this.#maneuvers.set(id, { id, ...def });
  }

  /** @returns {ManeuverDef|null} */
  get(id) {
    return this.#maneuvers.get(id) ?? null;
  }

  /** @returns {boolean} */
  has(id) {
    return this.#maneuvers.has(id);
  }

  /** @returns {number} */
  get size() {
    return this.#maneuvers.size;
  }

  /**
   * Get all maneuvers available for a given action and snapshot.
   * When a restrictsToGated effect is active (e.g., grappled), only maneuvers
   * gated by that effect (plus counter-grapple) are available.
   * @param {string} actionId — "attack-cqc" or "attack-melee"
   * @param {Object} snapshot — CombatSnapshot
   * @param {Object} [context={}] — { declaredActions, targetConditions, justParried }
   * @returns {ManeuverDef[]}
   */
  getAvailable(actionId, snapshot, context = {}) {
    // Check for restrictsToGated effects (e.g., grappled restricts to escape-grapple only)
    const restrictedAllowed = this.#getRestrictedManeuverIds(snapshot);

    const results = [];
    for (const [, def] of this.#maneuvers) {
      if (!def.actionIds.includes(actionId)) continue;
      if (def.gate && !def.gate(snapshot, context)) continue;
      // If restricted, only allow maneuvers in the restricted set + grapple (counter-grapple)
      if (restrictedAllowed && !restrictedAllowed.has(def.id)) continue;
      results.push(def);
    }
    return results;
  }

  /**
   * Check if any active effect has restrictsToGated: true. If so, return the set
   * of maneuver IDs allowed (union of all such effects' gatesManeuvers + "grapple" for counter-grapple).
   * @param {Object} snapshot
   * @returns {Set<string>|null} — null if no restriction, Set of allowed IDs otherwise
   * @private
   */
  #getRestrictedManeuverIds(snapshot) {
    if (!snapshot?.effects) return null;
    let allowed = null;
    for (const e of snapshot.effects) {
      // Skip disabled effects (stale from previous combat, GM-disabled, etc.)
      if (e.disabled) continue;
      const flags = e.flags?.wodsystem;
      // Only consider effects that were applied by the core effect system
      if (!flags?.coreEffectId) continue;
      // Check template for restrictsToGated (flag propagated during effect application)
      const template = game.wod?.statusEffectManager?.getEffectTemplate?.(flags.conditionId);
      if (template?.restrictsToGated || flags?.restrictsToGated) {
        if (!allowed) allowed = new Set();
        const gated = template?.gatesManeuvers ?? flags?.gatesManeuvers ?? [];
        for (const m of gated) allowed.add(m);
      }
    }
    return allowed;
  }

  /**
   * Compute the roll config for a maneuver given a snapshot.
   * @param {string} maneuverId
   * @param {Object} snapshot
   * @param {Object} [context={}]
   * @returns {ManeuverConfig|null}
   */
  compute(maneuverId, snapshot, context = {}) {
    const def = this.get(maneuverId);
    if (!def) return null;

    const attrs = snapshot.system?.attributes ?? {};
    const abilities = snapshot.system?.abilities ?? {};
    const penalty = snapshot.system?.health?.derived?.currentPenalty ?? 0;

    const pool = Math.max(0, (def.pool?.(attrs, abilities, snapshot) ?? 0) + penalty);
    const difficulty = typeof def.difficulty === "function"
      ? def.difficulty(context)
      : (def.difficulty ?? 6);
    const damagePool = def.damagePool?.(attrs, abilities, context) ?? 0;
    const damageType = def.damageType ?? "B";

    return {
      maneuverId: def.id,
      label: def.label,
      group: def.group,
      pool,
      difficulty,
      damagePool,
      damageType,
      specialEffects: def.specialEffects ?? [],
      twoAction: def.twoAction ?? false,
      defenseType: def.defenseType ?? null,
      isDesperateDefense: def.isDesperateDefense ?? false,
      appliesEffect: def.appliesEffect ?? null,
      appliesEffectToSelf: def.appliesEffectToSelf ?? null,
      // Tier 3 fields (STORY-082 — ADR-026)
      damageTypeChoice: def.damageTypeChoice ?? null,
      secondaryRoll: def.secondaryRoll ?? null,
      selfEffect: def.selfEffect ?? null,
      ongoingEffect: def.ongoingEffect ?? null,
      armorInteraction: def.armorInteraction ?? null,
      damageUsesTargetStat: def.damageUsesTargetStat ?? null,
      addsSuccessesToDamage: def.addsSuccessesToDamage ?? false,
      secondPhase: def.secondPhase ?? null,
      cooldownTurns: def.cooldownTurns ?? null,
      isPreparation: def.isPreparation ?? false,
      contestedAgainst: def.contestedAgainst ?? null,
    };
  }
}

/**
 * Register all standard maneuvers.
 * @param {ManeuverRegistry} registry
 */
export function registerManeuvers(registry) {
  // --- General H2H (R30) — available for attack-cqc ---
  registry.register("punch", {
    label: "Punch",
    description: "Standard unarmed strike. Fast, reliable, bashing damage.",
    group: "general-h2h",
    actionIds: ["attack-cqc"],
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.brawl ?? 0),
    difficulty: 6,
    damagePool: (a) => a.strength ?? 0,
    damageType: "B",
  });

  registry.register("kick", {
    label: "Kick",
    description: "Harder hit than a punch (+1 damage) but harder to land (diff 7).",
    group: "general-h2h",
    actionIds: ["attack-cqc"],
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.brawl ?? 0),
    difficulty: 7,
    damagePool: (a) => (a.strength ?? 0) + 1,
    damageType: "B",
  });

  registry.register("tackle", {
    label: "Tackle",
    description: "Charge and knock down. Requires 2+ yards momentum. Both roll Dex+Athletics or fall.",
    group: "general-h2h",
    actionIds: ["attack-cqc"],
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.brawl ?? 0),
    difficulty: 7,
    damagePool: (a) => a.strength ?? 0,
    damageType: "B",
    specialEffects: ["knockdown"],
  });

  registry.register("sweep", {
    label: "Sweep",
    description: "Leg sweep. No damage but knocks target prone (diff 8).",
    group: "general-h2h",
    actionIds: ["attack-cqc", "attack-melee"],
    pool: (a, ab) => (a.dexterity ?? 0) + Math.max(ab.brawl ?? 0, ab.melee ?? 0),
    difficulty: 8,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["knockdown"],
  });

  registry.register("disarm", {
    label: "Disarm",
    description: "Force opponent to drop their weapon. No damage (diff 8).",
    group: "general-h2h",
    actionIds: ["attack-cqc", "attack-melee"],
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.melee ?? ab.brawl ?? 0),
    difficulty: 8,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["disarm"],
  });

  // --- Dirty Fighting (R31) — Brawl 3+ gate ---
  registry.register("haymaker", {
    label: "Haymaker",
    description: "Wild powerful swing. Str+2/B + knockdown. Brawl 3+.",
    group: "dirty-fighting",
    actionIds: ["attack-cqc"],
    gate: (snap) => (snap.system?.abilities?.brawl ?? 0) >= 3,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.brawl ?? 0),
    difficulty: 7,
    damagePool: (a) => (a.strength ?? 0) + 2,
    damageType: "B",
    specialEffects: ["knockdown"],
  });

  registry.register("low-blow", {
    label: "Low Blow",
    description: "Cheap shot below the belt. Str/B or L. Target stunned 1 turn per health level taken. Brawl 3+.",
    group: "dirty-fighting",
    actionIds: ["attack-cqc"],
    gate: (snap) => (snap.system?.abilities?.brawl ?? 0) >= 3,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.brawl ?? 0),
    difficulty: 7,
    damagePool: (a) => a.strength ?? 0,
    damageType: "B",
    damageTypeChoice: ["B", "L"],
    specialEffects: ["stun-per-health-level"],
  });

  registry.register("head-butt", {
    label: "Head Butt",
    description: "Headfirst strike. If all damage soaked, YOU get stunned. Brawl 3+.",
    group: "dirty-fighting",
    actionIds: ["attack-cqc"],
    gate: (snap) => (snap.system?.abilities?.brawl ?? 0) >= 3,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.brawl ?? 0),
    difficulty: 6,
    damagePool: (a) => (a.strength ?? 0) + 1,
    damageType: "B",
    selfEffect: { condition: "stunned", when: "allDamageSoaked", duration: "1-turn" },
  });

  registry.register("body-slam", {
    label: "Body Slam",
    description: "Slam a grappled opponent. Str+2/B or L. Requires active grapple. Brawl 3+.",
    group: "dirty-fighting",
    actionIds: ["attack-cqc"],
    gate: (snap, ctx) => (snap.system?.abilities?.brawl ?? 0) >= 3 && ctx.targetGrappled,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.brawl ?? 0),
    difficulty: 6,
    damagePool: (a) => (a.strength ?? 0) + 2,
    damageType: "B",
    damageTypeChoice: ["B", "L"],
    specialEffects: ["knockdown"],
  });

  // --- Advanced Weapon (R34) — Melee 3+ gate + weapon required ---
  // All R34 maneuvers require a weapon (ctx.weaponDifficulty != null).
  // Weapon-relative difficulties use ctx.weaponDifficulty as base.
  const advGate = (snap, ctx) => (snap.system?.abilities?.melee ?? 0) >= 3 && ctx.weaponDifficulty != null;
  const wDiff = (mod) => (ctx) => (ctx.weaponDifficulty ?? 6) + mod;

  registry.register("thrust", {
    label: "Thrust",
    description: "Precise piercing strike. Weapon+2/L. 3+ successes causes bleeding (+1L/turn). Melee 3+.",
    group: "advanced-weapon",
    actionIds: ["attack-melee"],
    gate: advGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.melee ?? 0),
    difficulty: wDiff(1),
    damagePool: (a, ab, ctx) => (ctx.weaponDamage ?? 0) + 2,
    damageType: "L",
    specialEffects: ["bleeding-on-3-successes"],
    ongoingEffect: { damage: "fixed:1", damageType: "L", perTurn: true, until: "treated", condition: "bleeding" },
  });

  registry.register("feint", {
    label: "Feint",
    description: "Deceptive move then strike. Manip+(Ability) then Dex+(Ability), both diff 6. Weapon+2 damage. 2-action, Melee 3+.",
    group: "advanced-weapon",
    actionIds: ["attack-melee"],
    gate: (snap, ctx) => advGate(snap, ctx) && (ctx.declaredActions ?? 1) >= 2,
    pool: (a, ab) => (a.manipulation ?? 0) + (ab.melee ?? 0),
    difficulty: 6,
    damagePool: (a, ab, ctx) => (ctx.weaponDamage ?? 0) + 2,
    damageType: "L",
    twoAction: true,
    secondPhase: { pool: "dexterity+weaponAbility", difficulty: 6, label: "Strike", diffReduction: true },
  });

  registry.register("great-blow", {
    label: "Great Blow",
    description: "Massive two-handed strike. Weapon+3/L. 2-action, -1 diff to attacks against you. Melee 3+.",
    group: "advanced-weapon",
    actionIds: ["attack-melee"],
    gate: (snap, ctx) => advGate(snap, ctx) && (ctx.declaredActions ?? 1) >= 2,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.melee ?? 0),
    difficulty: wDiff(2),
    damagePool: (a, ab, ctx) => (ctx.weaponDamage ?? 0) + 3,
    damageType: "L",
    twoAction: true,
    selfEffect: { condition: "vulnerability", when: "always", duration: "until-end-of-turn", modifier: -1 },
    secondPhase: { pool: "dexterity+weaponAbility", difficulty: "weaponDifficulty+2", label: "Strike" },
  });

  registry.register("riposte", {
    label: "Riposte",
    description: "Counter-attack after parry. Weapon damage/L. Must follow successful block or parry. Melee 3+.",
    group: "advanced-weapon",
    actionIds: ["attack-melee"],
    gate: (snap, ctx) => advGate(snap, ctx) && ctx.justParried && (ctx.declaredActions ?? 1) >= 2,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.melee ?? 0),
    difficulty: wDiff(-2),
    damagePool: (a, ab, ctx) => ctx.weaponDamage ?? 0,
    damageType: "L",
    twoAction: true,
  });

  registry.register("bash", {
    label: "Bash (Blunt)",
    description: "Non-lethal strike with a lethal weapon. Weapon-1/B. Melee 3+.",
    group: "advanced-weapon",
    actionIds: ["attack-melee"],
    gate: advGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.brawl ?? 0),
    difficulty: wDiff(1),
    damagePool: (a, ab, ctx) => Math.max(0, (ctx.weaponDamage ?? 0) - 1),
    damageType: "B",
  });

  registry.register("bind", {
    label: "Bind",
    description: "Lock weapons together. Immobilizes both weapons until escape (as Grapple). Diff 8, or 6 after Feint. Melee 3+.",
    group: "advanced-weapon",
    actionIds: ["attack-melee"],
    gate: advGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.melee ?? 0),
    difficulty: (ctx) => ctx.justFeinted ? 6 : 8,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["bind-weapons"],
  });

  registry.register("curtain-of-blood", {
    label: "Curtain of Blood",
    description: "Slash to blind with blood. Min 2 successes. Target at half dice until vision cleared. Melee 3+.",
    group: "advanced-weapon",
    actionIds: ["attack-melee"],
    gate: advGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.melee ?? 0),
    difficulty: 8,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["curtain-of-blood"],
  });

  registry.register("fleche", {
    label: "Fleche / Charge",
    description: "Rushing lunge. Weapon+1/L at diff 7. Melee 3+.",
    group: "advanced-weapon",
    actionIds: ["attack-melee"],
    gate: advGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.melee ?? 0),
    difficulty: 7,
    damagePool: (a, ab, ctx) => (ctx.weaponDamage ?? 0) + 1,
    damageType: "L",
  });

  registry.register("jab-weapon", {
    label: "Jab (Weapon)",
    description: "Quick poke. Weapon-2 damage but adds +1 diff to target's next attack. Melee 3+.",
    group: "advanced-weapon",
    actionIds: ["attack-melee"],
    gate: advGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.melee ?? 0),
    difficulty: wDiff(1),
    damagePool: (a, ab, ctx) => Math.max(0, (ctx.weaponDamage ?? 0) - 2),
    damageType: "L",
    specialEffects: ["target-next-attack-plus-1-diff"],
  });

  registry.register("lash", {
    label: "Lash",
    description: "Strike at small objects — knock, flip, or shatter. Weapon damage/L, diff 8. Melee 3+.",
    group: "advanced-weapon",
    actionIds: ["attack-melee"],
    gate: advGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.melee ?? 0),
    difficulty: 8,
    damagePool: (a, ab, ctx) => ctx.weaponDamage ?? 0,
    damageType: "L",
    specialEffects: ["lash"],
  });

  // shiv: STORY-080/082 — registered as gate-dependent maneuver below

  registry.register("slash", {
    label: "Slash",
    description: "Wide cutting arc. Weapon+2/L. Melee 3+.",
    group: "advanced-weapon",
    actionIds: ["attack-melee"],
    gate: advGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.melee ?? 0),
    difficulty: wDiff(1),
    damagePool: (a, ab, ctx) => (ctx.weaponDamage ?? 0) + 2,
    damageType: "L",
  });

  registry.register("stabbing-frenzy", {
    label: "Stabbing Frenzy",
    description: "Rapid stabs with short blade. Weapon+3/L at diff 4. Useless vs Armor 3+. Attacker -2 diff to be hit. Melee 3+.",
    group: "advanced-weapon",
    actionIds: ["attack-melee"],
    gate: advGate,
    pool: (a, ab) => (a.dexterity ?? 0) + Math.max(ab.brawl ?? 0, ab.melee ?? 0),
    difficulty: 4,
    damagePool: (a, ab, ctx) => (ctx.weaponDamage ?? 0) + 3,
    damageType: "L",
    specialEffects: ["short-blade-only"],
    armorInteraction: { bypasses: false, uselessAbove: 3 },
    selfEffect: { condition: "vulnerability", when: "always", duration: "until-end-of-turn", modifier: -2 },
  });

  // --- Stunts (R41) — gated by stuntsEnabled ---
  registry.register("knockout-blow", {
    label: "Knockout Blow",
    description: "Aimed blow to knock unconscious. Normal bashing damage, diff 8. 5+ successes = KO. Stunts enabled.",
    group: "stunts",
    actionIds: ["attack-cqc"],
    gate: (snap, ctx) => ctx.stuntsEnabled === true,
    pool: (a, ab) => (a.dexterity ?? 0) + Math.max(ab.brawl ?? 0, ab["martial arts"] ?? ab.martialarts ?? 0, ab.do ?? 0),
    difficulty: 8,
    damagePool: (a) => a.strength ?? 0,
    damageType: "B",
    specialEffects: ["knockout-on-5-successes"],
  });

  registry.register("spinning-bloodbath", {
    label: "Spinning Bloodbath",
    description: "Whirling weapon strike. Each success KOs one mook. Dex 3+ & weapon Ability 3+. Mooks only. Stunts enabled.",
    group: "stunts",
    actionIds: ["attack-melee"],
    gate: (snap, ctx) => ctx.stuntsEnabled === true
      && (snap.system?.attributes?.dexterity ?? 0) >= 3
      && (snap.system?.abilities?.melee ?? 0) >= 3,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.melee ?? 0),
    difficulty: 6,
    damagePool: () => 0,
    damageType: "L",
    specialEffects: ["mook-kill-per-success"],
  });

  registry.register("reading-opponent", {
    label: "Reading Opponent",
    description: "Study opponent's patterns. Resisted: Perception + Combat Trait vs Wits + Combat Trait. Winner adds +1 die per success to next action.",
    group: "general-h2h",
    actionIds: ["attack-cqc", "attack-melee"],
    pool: (a, ab) => (a.perception ?? 0) + Math.max(ab.brawl ?? 0, ab.melee ?? 0, ab["martial arts"] ?? ab.martialarts ?? 0, ab.do ?? 0),
    difficulty: 6,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["reading-opponent-bonus"],
  });

  // --- R29 — Grapple + follow-up options (Hold, Clinch) ---
  registry.register("grapple", {
    label: "Grapple",
    description: "Seize and hold opponent. Establishes grapple — hold or clinch next turn. (R29)",
    group: "general-h2h",
    actionIds: ["attack-cqc"],
    gate: (snap) => !snap.effects?.some(e => !e.disabled && e.flags?.wodsystem?.coreEffectId === "grappling"),
    pool: (a, ab) => (a.strength ?? 0) + (ab.brawl ?? 0),
    difficulty: 6,
    damagePool: () => 0, // No damage on contact (R29)
    damageType: "B",
    specialEffects: ["grapple"],
    appliesEffect: "grappled",
    appliesEffectToSelf: "grappling",
    contestedAgainst: { maneuverIds: ["hold", "clinch", "grapple"], threshold: 2 },
  });

  // hold and clinch: STORY-080 — registered as gate-dependent maneuvers below (line ~1009)

  // --- R30 — Missing General H2H ---
  registry.register("bite", {
    label: "Bite",
    description: "Natural bite attack. Lower diff (5), Str+1 damage. Requires natural weapon.",
    group: "general-h2h",
    actionIds: ["attack-cqc"],
    gate: (snap) => snap.capabilities?.hasNaturalWeapons ?? false,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.brawl ?? 0),
    difficulty: 5,
    damagePool: (a) => (a.strength ?? 0) + 1,
    damageType: "B",
    damageTypeChoice: ["B", "L"],
  });

  registry.register("claw", {
    label: "Claw",
    description: "Natural claw attack. Str+2 lethal damage. Requires natural weapon.",
    group: "general-h2h",
    actionIds: ["attack-cqc"],
    gate: (snap) => snap.capabilities?.hasNaturalWeapons ?? false,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.brawl ?? 0),
    difficulty: 6,
    damagePool: (a) => (a.strength ?? 0) + 2,
    damageType: "L",
  });

  // --- R31 — Missing Dirty Fighting ---
  registry.register("blinding", {
    label: "Blinding",
    description: "Throw dirt, gouge eyes. No damage — 1 turn blind per success. Brawl 3+.",
    group: "dirty-fighting",
    actionIds: ["attack-cqc"],
    gate: (snap) => (snap.system?.abilities?.brawl ?? 0) >= 3,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.subterfuge ?? 0),
    difficulty: 9,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["blind"],
  });

  // curbstomp: STORY-079/080 — registered as gate-dependent maneuver below

  registry.register("jab-pistol", {
    label: "Jab Pistol",
    description: "Strike with a pistol barrel. Firearm+2/L at diff 6. Brawl 3+.",
    group: "dirty-fighting",
    actionIds: ["attack-cqc"],
    gate: (snap) => (snap.system?.abilities?.brawl ?? 0) >= 3,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.brawl ?? 0),
    difficulty: 6,
    damagePool: (a, ab, ctx) => (ctx.weaponDamage ?? 0) + 2,
    damageType: "L",
  });

  registry.register("pistol-whip", {
    label: "Pistol Whip",
    description: "Club with a gun. Str+2/L. Target rolls Stamina diff 8 or stunned. Brawl 3+.",
    group: "dirty-fighting",
    actionIds: ["attack-melee"],
    gate: (snap) => (snap.system?.abilities?.brawl ?? 0) >= 3,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.melee ?? 0),
    difficulty: 7,
    damagePool: (a) => (a.strength ?? 0) + 2,
    damageType: "L",
    secondaryRoll: { roller: "defender", pool: "stamina", difficulty: 8, onFail: "stunned" },
  });

  // --- R32 — Martial Arts ---
  const maGate = (snap) => (snap.system?.abilities?.["martial arts"] ?? snap.system?.abilities?.martialarts ?? 0) >= 1;
  const ma3Gate = (snap) => (snap.system?.abilities?.["martial arts"] ?? snap.system?.abilities?.martialarts ?? 0) >= 3;

  registry.register("snap-kick", {
    label: "Snap Kick",
    description: "Quick martial arts kick. Low diff (5), Str+1/B.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    gate: maGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    difficulty: 5,
    damagePool: (a) => (a.strength ?? 0) + 1,
    damageType: "B",
  });

  registry.register("elbow-knee", {
    label: "Elbow / Knee Strike",
    description: "Close-range elbow or knee. Low diff (5), Str+1/B.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    gate: maGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    difficulty: 5,
    damagePool: (a) => (a.strength ?? 0) + 1,
    damageType: "B",
  });

  registry.register("spinning-kick", {
    label: "Spinning Kick",
    description: "Powerful spinning kick. Str+3/B at diff 6.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    gate: maGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    difficulty: 6,
    damagePool: (a) => (a.strength ?? 0) + 3,
    damageType: "B",
  });

  registry.register("flying-kick", {
    label: "Flying Kick",
    description: "Leaping kick. Str+2/B at diff 7.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    gate: maGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    difficulty: 7,
    damagePool: (a) => (a.strength ?? 0) + 2,
    damageType: "B",
  });

  registry.register("death-strike", {
    label: "Death Strike",
    description: "Lethal precision strike. Str+2/L at diff 5.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    gate: maGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    difficulty: 5,
    damagePool: (a) => (a.strength ?? 0) + 2,
    damageType: "L",
  });

  registry.register("vital-strike", {
    label: "Vital Strike",
    description: "Strike a vital point. Str/L at diff 7.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    gate: maGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    difficulty: 7,
    damagePool: (a) => a.strength ?? 0,
    damageType: "L",
  });

  registry.register("hard-strike", {
    label: "Hard Strike",
    description: "Direct powerful blow (hard style). Str+1/B at diff 5.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    gate: maGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    difficulty: 5,
    damagePool: (a) => (a.strength ?? 0) + 1,
    damageType: "B",
  });

  registry.register("soft-strike", {
    label: "Soft Strike",
    description: "Flowing redirection blow (soft style). Str+1/B at diff 6.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    gate: maGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    difficulty: 6,
    damagePool: (a) => (a.strength ?? 0) + 1,
    damageType: "B",
  });

  registry.register("nerve-strike", {
    label: "Nerve / Pressure Point",
    description: "Target a nerve cluster. Str+3/B at diff 7. 3+ successes: target stunned. MA 3+.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    gate: ma3Gate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    difficulty: 7,
    damagePool: (a) => (a.strength ?? 0) + 3,
    damageType: "B",
    secondaryRoll: { roller: "defender", pool: "stamina", difficulty: 8, onFail: "stunned", threshold: 3 },
  });

  // joint-lock: STORY-080 — registered as gate-dependent maneuver below (line ~1020)

  registry.register("ma-throw", {
    label: "Throw",
    description: "Throw opponent. Str+movement/B at diff 7. 1 yard per success. Damage adds distance.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    gate: maGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    difficulty: 7,
    damagePool: (a) => a.strength ?? 0,
    damageType: "B",
    specialEffects: ["knockdown", "throw"],
    addsSuccessesToDamage: true,
  });

  registry.register("counter-throw", {
    label: "Counter Throw",
    description: "Deflect and throw attacker. Resisted roll. Diff 6.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    gate: maGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    difficulty: 6,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["counter", "throw"],
  });

  registry.register("deflecting-block", {
    label: "Deflecting Block",
    description: "Block that can redirect force back. Each success negates 1 attacker success.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    gate: maGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    difficulty: 6,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["deflect"],
  });

  registry.register("dragon-tail-sweep", {
    label: "Dragon Tail Sweep",
    description: "Low spinning sweep. Opponent's Str/B damage + knockdown. Diff 8.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    gate: maGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    difficulty: 8,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["knockdown"],
    damageUsesTargetStat: "strength",
  });

  registry.register("ma-disarm", {
    label: "Disarm (MA)",
    description: "Bare-handed weapon removal. No damage, diff 7. MA 3+.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    gate: ma3Gate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    difficulty: 7,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["disarm"],
  });

  registry.register("withering-grasp", {
    label: "Withering Grasp",
    description: "Grip that weakens and disarms. Str/B + disarm at 3 succ, take weapon at 5. Diff 7.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    gate: maGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    difficulty: 7,
    damagePool: (a) => a.strength ?? 0,
    damageType: "B",
    specialEffects: ["disarm", "grapple"],
  });

  registry.register("thunder-kick", {
    label: "Thunder Kick",
    description: "Devastating kick. Str+3+successes/B. Once per 5 turns. MA 3+ & Athletics/Acrobatics 2+.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    gate: (snap, ctx) => {
      const ma = snap.system?.abilities?.["martial arts"] ?? snap.system?.abilities?.martialarts ?? 0;
      const ath = Math.max(snap.system?.abilities?.athletics ?? 0, snap.system?.abilities?.acrobatics ?? 0);
      if (ma < 3 || ath < 2) return false;
      // STORY-084: Cooldown check — once per 5 turns
      const currentRound = ctx?.currentRound ?? game?.combat?.round ?? 0;
      return !CombatMemory.isOnCooldown(snap, "thunder-kick", 5, currentRound);
    },
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    difficulty: 7,
    damagePool: (a) => (a.strength ?? 0) + 3,
    damageType: "B",
    addsSuccessesToDamage: true,
    cooldownTurns: 5,
  });

  registry.register("snake-step", {
    label: "Snake Step",
    description: "Defensive evasive movement. Adds 3 dice to dodge pool. Diff 6.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    gate: maGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    difficulty: 6,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["dodge-bonus"],
  });

  // --- Do / Akashic Art (R33) — Do 2+ gate ---
  // Core Do advantages (passive, not maneuvers): lethal unarmed, block lethal bare-handed, -1 diff on general H2H.
  // Techniques: 1 per Do dot above 1 (max 4). Gate is Do 2+; technique count is a build constraint.
  const doGate = (snap) => (snap.system?.abilities?.do ?? 0) >= 2;

  registry.register("arrow-cutting", {
    label: "Arrow Cutting",
    description: "Deflect projectile (diff 7) or catch and throw back (diff 9). Do 2+.",
    group: "do",
    actionIds: ["attack-cqc"],
    gate: doGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.do ?? 0),
    difficulty: 7,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["deflect-projectile", "catch-and-return-on-diff-9"],
  });

  registry.register("hurricane-throw", {
    label: "Hurricane Throw",
    description: "Devastating throw. Str+3+successes/B at diff 8. Do 2+.",
    group: "do",
    actionIds: ["attack-cqc"],
    gate: doGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.do ?? 0),
    difficulty: 8,
    damagePool: (a) => (a.strength ?? 0) + 3,
    damageType: "B",
    specialEffects: ["knockdown", "throw", "damage-adds-successes"],
  });

  registry.register("iron-shirt", {
    label: "Iron Shirt",
    description: "Passive soak bonus: +1 soak die per Do dot (bashing). Always take at least 1 level if damage exceeds Stamina. Do 2+.",
    group: "do",
    actionIds: ["attack-cqc"],
    gate: doGate,
    pool: (a, ab) => (a.stamina ?? 0) + (ab.do ?? 0),
    difficulty: 6,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["iron-shirt-soak"],
  });

  registry.register("kiaijutsu", {
    label: "Kiaijutsu (Spirit Shout)",
    description: "Three modes: Stamina boost (Sta+Do diff 7), frighten (Manip+Do diff Wil+3), or hold shout (Cha+Do diff 8). Do 2+.",
    group: "do",
    actionIds: ["attack-cqc"],
    gate: doGate,
    pool: (a, ab) => (a.stamina ?? 0) + (ab.do ?? 0),
    difficulty: 7,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["kiaijutsu-multimode"],
  });

  registry.register("plum-blossom", {
    label: "Plum Blossom",
    description: "Double jump distance. If used as attack: +1 diff, +2 damage dice. Diff 6. Do 2+.",
    group: "do",
    actionIds: ["attack-cqc"],
    gate: doGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.do ?? 0),
    difficulty: 6,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["double-jump", "optional-attack-plus-2-damage"],
  });

  registry.register("soft-fist", {
    label: "Soft Fist",
    description: "Redirect enemy attack back at them. Damage = attacker's Str+weapon+bonus. Diff 7. Do 2+.",
    group: "do",
    actionIds: ["attack-cqc"],
    gate: doGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.do ?? 0),
    difficulty: 7,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["redirect-attack"],
  });

  registry.register("ten-thousand-weapons", {
    label: "Ten Thousand Weapons",
    description: "Any object becomes a weapon. 1 die per Do dot/B, or weapon damage/L+1. Do 2+.",
    group: "do",
    actionIds: ["attack-cqc", "attack-melee"],
    gate: doGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.do ?? 0),
    difficulty: 6,
    damagePool: (a, ab) => ab.do ?? 0,
    damageType: "B",
    specialEffects: ["improvised-weapon"],
  });

  registry.register("typhoon-kick", {
    label: "Typhoon Kick",
    description: "Devastating kick. Str+5+successes/B or L. Once per 5 turns. Self-damage if target soaks all. Do 2+.",
    group: "do",
    actionIds: ["attack-cqc"],
    gate: (snap) => (snap.system?.abilities?.do ?? 0) >= 3,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.do ?? 0),
    difficulty: 8,
    damagePool: (a) => (a.strength ?? 0) + 5,
    damageType: "B",
    specialEffects: ["damage-adds-successes", "cooldown-5-turns", "self-damage-if-all-soaked"],
  });

  registry.register("weapon-art", {
    label: "Weapon Art",
    description: "Familiar weapon mastery. -1 difficulty. Weapon deals L even if normally B. 1 weapon per Melee dot. Do 2+.",
    group: "do",
    actionIds: ["attack-melee"],
    gate: (snap) => (snap.system?.abilities?.do ?? 0) >= 2 && (snap.system?.abilities?.melee ?? 0) >= 1,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.melee ?? 0),
    difficulty: 5,
    damagePool: (a, ab, ctx) => ctx.weaponDamage ?? 0,
    damageType: "L",
    specialEffects: ["weapon-art-familiar"],
  });

  // --- Defensive Maneuvers (STORY-077) — available for "defense" action ---

  registry.register("dodge", {
    label: "Dodge",
    description: "Dex + Athletics, diff 6. Each success cancels one attacker success.",
    group: "defensive",
    actionIds: ["defense"],
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.athletics ?? 0),
    difficulty: 6,
    defenseType: "dodge",
  });

  registry.register("block", {
    label: "Block",
    description: "Dex + Brawl, diff 6. Bashing attacks only.",
    group: "defensive",
    actionIds: ["defense"],
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.brawl ?? 0),
    difficulty: 6,
    defenseType: "block",
  });

  registry.register("parry", {
    label: "Parry",
    description: "Dex + Melee, diff 6. Requires melee weapon. Excess successes may trigger rebound (R21).",
    group: "defensive",
    actionIds: ["defense"],
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.melee ?? 0),
    difficulty: 6,
    defenseType: "parry",
    gate: (snap) => {
      // Requires melee weapon — check items for equipped melee weapon
      const items = snap.items ?? [];
      return items.some(i => i.type === "weapon" && i.system?.weaponType === "melee" && i.system?.equipped);
    },
  });

  registry.register("desperate-defense", {
    label: "Desperate Defense",
    description: "Full dice pool on defense. No attack this turn. -1 die per additional attacker after first.",
    group: "defensive",
    actionIds: ["defense"],
    pool: (a, ab) => (a.dexterity ?? 0) + Math.max(ab.athletics ?? 0, ab.brawl ?? 0),
    difficulty: 6,
    defenseType: "desperate-defense",
    isDesperateDefense: true,
  });

  registry.register("countermagick", {
    label: "Countermagick",
    description: "Arete vs diff 7. Subtracts successes from incoming magical attack.",
    group: "defensive",
    actionIds: ["defense"],
    pool: (a, ab, snap) => snap?.capabilities?.aretePool ?? snap?.system?.arete ?? 0,
    difficulty: 7,
    defenseType: "countermagick",
    gate: (snap) => !!snap.capabilities?.canCountermagick,
  });

  registry.register("cover-lying-flat", {
    label: "Cover (Lying Flat)",
    description: "Go prone behind cover. Ranged attackers get +1 difficulty to hit.",
    group: "defensive",
    actionIds: ["defense"],
    defenseType: "cover",
    appliesEffect: "coverLyingFlat",
  });

  registry.register("cover-partial", {
    label: "Cover (Partial)",
    description: "Take cover behind wall/object. +1 difficulty to shoot from cover, +2 difficulty for ranged attackers.",
    group: "defensive",
    actionIds: ["defense"],
    defenseType: "cover",
    appliesEffect: "coverPartial",
  });

  registry.register("cover-head-only", {
    label: "Cover (Head Only)",
    description: "Expose only head. +2 difficulty to shoot from cover, +3 difficulty for ranged attackers.",
    group: "defensive",
    actionIds: ["defense"],
    defenseType: "cover",
    appliesEffect: "coverHeadOnly",
  });

  // --- Gate-Dependent Maneuvers (STORY-079) ---
  // These require specific Gate-role status effects to be active on the actor.

  registry.register("hold", {
    label: "Hold",
    description: "Maintain grapple hold. Target immobilized. No damage on contact. (R29)",
    group: "general-h2h",
    actionIds: ["attack-cqc"],
    pool: (a, ab) => (a.strength ?? 0) + (ab.brawl ?? 0),
    difficulty: 6,
    damagePool: () => 0,
    damageType: "B",
    appliesEffect: "held",
    appliesEffectToSelf: "grappling",
    gate: (snap) => ManeuverRegistry.hasGateEffect(snap, "hold"),
  });

  registry.register("clinch", {
    label: "Clinch",
    description: "Lock opponent in clinch. Auto Str/B damage each turn. Both immobilized. (R29)",
    group: "general-h2h",
    actionIds: ["attack-cqc"],
    pool: (a, ab) => (a.strength ?? 0) + (ab.brawl ?? 0),
    difficulty: 6,
    damagePool: (a) => a.strength ?? 0,
    damageType: "B",
    appliesEffect: "clinched",
    appliesEffectToSelf: "grappling",
    ongoingEffect: { damage: "strength", damageType: "B", perTurn: true, until: "escape" },
    gate: (snap) => ManeuverRegistry.hasGateEffect(snap, "clinch"),
  });

  registry.register("joint-lock", {
    label: "Joint Lock",
    description: "Lock a joint for lethal damage. Grapple + net successes / L. Requires Hold. (R32)",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.martialArts || ab.brawl || 0),
    difficulty: 5,
    damagePool: (a) => a.strength ?? 0,
    damageType: "L",
    gate: (snap) => ManeuverRegistry.hasGateEffect(snap, "joint-lock"),
  });

  registry.register("shiv", {
    label: "Shiv",
    description: "Stab with weapon while grappling. Bypasses armor. +1A/turn. Requires Hold + weapon. (R34)",
    group: "dirty-fighting",
    actionIds: ["attack-cqc"],
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.melee ?? 0),
    difficulty: 6,
    damagePool: (a, ab, ctx) => ctx.weaponDamage ?? 0,
    damageType: "L",
    armorInteraction: { bypasses: true },
    ongoingEffect: { damage: "fixed:1", damageType: "A", perTurn: true, until: "removed" },
    gate: (snap) => ManeuverRegistry.hasGateEffect(snap, "shiv") &&
      (snap.items?.some(i => i.type === "weapon" && i.system?.equipped) ?? false),
  });

  registry.register("curbstomp", {
    label: "Curbstomp",
    description: "Brutal attack on stunned/immobilized target. Str+2/L. Requires Brawl 3+. (R31)",
    group: "dirty-fighting",
    actionIds: ["attack-cqc"],
    pool: (a, ab) => (a.strength ?? 0) + (ab.brawl ?? 0),
    difficulty: 6,
    damagePool: (a) => (a.strength ?? 0) + 2,
    damageType: "L",
    gate: (snap, ctx) => {
      // R31: Dirty fighting requires Brawl 3+
      if ((snap.system?.abilities?.brawl ?? 0) < 3) return false;
      // Available if: self has Held effect gating curbstomp, OR target is stunned/immobilized
      if (ManeuverRegistry.hasGateEffect(snap, "curbstomp")) return true;
      if (ctx?.targetSnapshot) {
        return ManeuverRegistry.hasTargetCondition(ctx.targetSnapshot, "blocksActions") ||
               ManeuverRegistry.hasTargetCondition(ctx.targetSnapshot, "isImmobilized");
      }
      return false;
    },
  });

  registry.register("escape-grapple", {
    label: "Escape Grapple",
    description: "Attempt to break free. Resisted Str+Brawl. 2+ excess = reversal. (R29)",
    group: "general-h2h",
    actionIds: ["attack-cqc"],
    pool: (a, ab) => (a.strength ?? 0) + (ab.brawl ?? 0),
    difficulty: 6,
    damagePool: () => 0,
    damageType: "B",
    gate: (snap) => ManeuverRegistry.hasGateEffect(snap, "escape-grapple"),
  });

  registry.register("release-grapple", {
    label: "Release Grapple",
    description: "Voluntarily release your grapple hold.",
    group: "general-h2h",
    actionIds: ["attack-cqc"],
    pool: () => 0,
    difficulty: 0,
    damagePool: () => 0,
    damageType: "B",
    gate: (snap) => ManeuverRegistry.hasGateEffect(snap, "release-grapple"),
  });

  // --- Preparation Maneuvers (STORY-085) ---

  registry.register("aim", {
    label: "Aim",
    description: "Aim at target. +1 die per turn (max Perception). Bonus consumed on next ranged attack. (R16)",
    group: "general-h2h",
    actionIds: ["attack-ranged"],
    pool: () => 0,
    difficulty: 0,
    damagePool: () => 0,
    damageType: "B",
    appliesEffectToSelf: "aiming",
    isPreparation: true, // No roll — auto-succeeds, bypasses CombatResolver
  });

  registry.register("reading-opponent", {
    label: "Reading Opponent",
    description: "Study opponent. Resisted Per+Combat vs Wits+Combat. +1 die/success to next action vs target. (R30)",
    group: "general-h2h",
    actionIds: ["attack-cqc", "attack-melee"],
    pool: (a, ab) => (a.perception ?? a.wits ?? 0) + (ab.brawl ?? ab.melee ?? 0),
    difficulty: 6,
    damagePool: () => 0,
    damageType: "B",
    appliesEffectToSelf: "readingOpponent",
  });
}
