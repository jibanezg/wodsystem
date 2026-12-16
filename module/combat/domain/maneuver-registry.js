/**
 * ManeuverRegistry — Data-driven registry of combat maneuvers (R30/R31/R34/R40/R41).
 * Each maneuver is registered with eligibility gates, pool formula, and special effects.
 * New maneuver = one register() call, no code changes.
 *
 * ADR-019: Eligibility uses snapshot capabilities, not actor.type.
 */
import { CombatMemory } from "./combat-memory.js";
import { AttackRangedAction } from "../actions/attack-ranged-action.js";
import { AttackMeleeAction } from "../actions/attack-melee-action.js";
import { weaponOptions } from "./weapon-profiles.js";
import {
  composeGates,
  anyOfGates,
  maStyleGate,
  maEitherStyleGate,
  maWeaponFormsGate,
  melee3Gate,
  fencingOrKenjutsuGate,
  weaponAbilityDots,
  weaponAbility,
} from "./maneuver-gates.js";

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

  // Aliases for renamed maneuvers — prevents breakage in saved declarations
  static #ALIASES = new Map([
    ["disarm", "disarm-melee"],
    ["kiaijutsu", "kiaijutsu-stamina"],
  ]);

  /** @returns {ManeuverDef|null} */
  get(id) {
    return this.#maneuvers.get(id) ?? this.#maneuvers.get(ManeuverRegistry.#ALIASES.get(id)) ?? null;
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

    const currentRound = context.currentRound ?? globalThis.game?.combat?.round ?? 0;
    const results = [];
    for (const [, def] of this.#maneuvers) {
      if (!def.actionIds.includes(actionId)) continue;
      if (def.gate && !def.gate(snapshot, context)) continue;
      // STORY-084: every maneuver with cooldownTurns is enforced here (shared key for
      // related modes, e.g. the three Kiaijutsu modes — once per combat).
      if (def.cooldownTurns && CombatMemory.isOnCooldown(snapshot, def.cooldownKey ?? def.id, def.cooldownTurns, currentRound)) continue;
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

    // STORY-10.1 safety: ensure all trait values are numbers, not {value, specialty} objects.
    // CombatSnapshot.#flatten() should handle this, but add a defensive layer.
    const attrs = ManeuverRegistry.#ensureNumeric(snapshot.system?.attributes ?? {});
    const abilities = ManeuverRegistry.#ensureNumeric(snapshot.system?.abilities ?? {});
    const penalty = snapshot.system?.health?.derived?.currentPenalty ?? 0;

    // Base pool only: the wound penalty is applied once, at roll time, by WoundPenaltyProvider
    // (EffectRegistry). Subtracting it here too made wounded characters lose it twice.
    // `woundPenalty` is returned so pickers can show the dice the player will actually roll.
    const pool = Math.max(0, def.pool?.(attrs, abilities, snapshot, context) ?? 0);
    const difficulty = typeof def.difficulty === "function"
      ? def.difficulty(context, snapshot)
      : (def.difficulty ?? 6);
    const damagePool = def.damagePool?.(attrs, abilities, context) ?? 0;
    const damageType = typeof def.damageType === "function"
      ? def.damageType(context, snapshot)
      : (def.damageType ?? "B");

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
      dodgeDoesNotReduceDamageBonus: def.dodgeDoesNotReduceDamageBonus ?? false,
      secondPhase: def.secondPhase ?? null,
      cooldownTurns: def.cooldownTurns ?? null,
      cooldownKey: def.cooldownKey ?? null,
      isPreparation: def.isPreparation ?? false,
      fullTurn: def.fullTurn ?? false,
      isStandardAttack: def.isStandardAttack ?? false,
      fireMode: def.fireMode ?? null,
      unavailable: def.unavailable?.(snapshot, context) ?? null,
      contestedAgainst: def.contestedAgainst ?? null,
      // its difficulty already counts the attackers (Lightning Parry) — no R10 on top
      ownOpponentPenalty: def.ownOpponentPenalty ?? false,
      poolAbilities: typeof def.poolAbilities === "function" ? def.poolAbilities(snapshot, context) : (def.poolAbilities ?? null),
      woundPenalty: penalty,
    };
  }

  /**
   * Ensure all values in a flattened trait map are numbers.
   * STORY-10.1 safety: handles {value, specialty} objects that survived flattening.
   * @param {Object} map — flattened {traitName: value} map from CombatSnapshot
   * @returns {Object} — same map with all values guaranteed to be numbers
   */
  static #ensureNumeric(map) {
    const result = {};
    for (const [key, val] of Object.entries(map)) {
      if (val == null) { result[key] = 0; continue; }
      if (typeof val === "number") { result[key] = val; continue; }
      if (typeof val === "object" && "value" in val) { result[key] = Number(val.value) || 0; continue; }
      const num = Number(val);
      result[key] = isNaN(num) ? 0 : num;
    }
    return result;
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
    description: "One fist, one face, one very basic attack (R30). Certain punches — like uppercuts or shots to the kidneys — may deal extra damage with a higher difficulty rating. Most punches inflict bashing damage, but punches by metal-handed cyborgs can do lethal harm instead.",
    group: "general-h2h",
    actionIds: ["attack-cqc"],
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.brawl ?? 0),
    poolAbilities: ["dexterity", "brawl"],
    difficulty: 6,
    damagePool: (a) => a.strength ?? 0,
    damageType: "B",
  });

  registry.register("kick", {
    label: "Kick",
    description: "Lashing out with a leg or two, the character hits an opponent where it hurts (R30). This reflects a pretty basic strike; for elaborate martial arts kicks, see MA maneuvers. Kicks normally inflict bashing damage. A cyborg or other massive attacker may deal lethal damage from sheer density.",
    group: "general-h2h",
    actionIds: ["attack-cqc"],
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.brawl ?? 0),
    poolAbilities: ["dexterity", "brawl"],
    difficulty: 7,
    damagePool: (a) => (a.strength ?? 0) + 1,
    damageType: "B",
  });

  registry.register("tackle", {
    label: "Tackle",
    description: "Employing a mix of weight and momentum, the attacker throws herself into her opponent (R30). Requires at least 2 yards of distance. Each combatant must make a Dex+Athletics roll (diff 6 attacker, diff 6+successes for target) or wind up sprawled on the ground. A would-be tackler who botches trips and falls, inflicting damage upon herself. Tackle damage is normally bashing; enhanced mass or momentum can make it lethal.",
    group: "general-h2h",
    actionIds: ["attack-cqc"],
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.brawl ?? 0),
    poolAbilities: ["dexterity", "brawl"],
    difficulty: 7,
    damagePool: (a) => a.strength ?? 0,
    damageType: "B",
    specialEffects: ["knockdown"],
  });

  registry.register("sweep", {
    label: "Sweep",
    description: "With a weapon or leg, the fighter knocks his enemy's legs out from under him (R30). If the blow succeeds, the antagonist winds up on the ground that turn. Although the fall won't hurt him, it places him at a disadvantage. Martial artists with a specialty in Weapon Forms can use MA or Do instead of Melee.",
    group: "general-h2h",
    actionIds: ["attack-cqc", "attack-melee"],
    pool: (a, ab) => (a.dexterity ?? 0) + Math.max(ab.brawl ?? 0, ab.melee ?? 0),
    poolAbilities: ["dexterity", "brawl", "melee"],
    difficulty: 8,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["knockdown"],
  });

  registry.register("disarm-melee", {
    label: "Disarm (Weapon)",
    description: "Force opponent to drop their weapon using your own weapon (R30). No damage. Must exceed target's Strength in successes to knock weapon free. Botch: lose your own weapon instead.",
    group: "general-h2h",
    actionIds: ["attack-melee"],
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.melee ?? 0),
    poolAbilities: ["dexterity", "melee"],
    difficulty: 7,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["disarm"],
  });

  registry.register("disarm-bare", {
    label: "Disarm (Bare-Handed)",
    description: "Force opponent to drop their weapon bare-handed (R30). No damage. Difficulty 8, −1 die. Must exceed target's Strength in successes to knock weapon free. Botch: lose your own weapon instead.",
    group: "general-h2h",
    actionIds: ["attack-cqc"],
    pool: (a, ab) => Math.max(0, (a.dexterity ?? 0) + (ab.brawl ?? 0) - 1),
    poolAbilities: ["dexterity", "brawl"],
    difficulty: 8,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["disarm"],
  });

  // --- Dirty Fighting (R31) — Brawl 3+ gate ---
  registry.register("haymaker", {
    label: "Haymaker",
    description: "Making like a real-life Popeye, the brawler winds up, spots an opening, and hurls everything she has into a jaw-cracking punch (R31). If successful, typically knocks the opponent back a yard or so unless he makes a Str roll (diff 8) to resist; botch that roll and he hits the ground. Brawl 3+.",
    group: "dirty-fighting",
    actionIds: ["attack-cqc"],
    gate: (snap) => (snap.system?.abilities?.brawl ?? 0) >= 3,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.brawl ?? 0),
    poolAbilities: ["dexterity", "brawl"],
    difficulty: 7,
    damagePool: (a) => (a.strength ?? 0) + 2,
    damageType: "B",
    specialEffects: ["knockdown"],
  });

  registry.register("low-blow", {
    label: "Low Blow",
    description: "Going for the takedown, a brawler aims at kidneys, septum, genitals, etc. (R31). Target is stunned for one turn per health level inflicted after soak. He can try to shrug it off with Stamina (diff 8). Normally bashing damage. Low blows struck with claws, teeth, or blades are lethal. Brawl 3+.",
    group: "dirty-fighting",
    actionIds: ["attack-cqc"],
    gate: (snap) => (snap.system?.abilities?.brawl ?? 0) >= 3,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.brawl ?? 0),
    poolAbilities: ["dexterity", "brawl"],
    difficulty: 7,
    damagePool: (a) => a.strength ?? 0,
    damageType: "B",
    damageTypeChoice: ["B", "L"],
    specialEffects: ["stun-per-health-level"],
  });

  registry.register("head-butt", {
    label: "Head Butt",
    description: "In a close-clinch situation, the attacker smashes her head into the face or stomach of an opponent (R31). Works only when both are within head's reach. Unless the attacker has a horned head or spiked helmet, inflicts bashing damage. If the target soaks ALL damage, the attacker is stunned for one turn. Anyone stupid enough to head butt a cyborg suffers the damage instead. Brawl 3+.",
    group: "dirty-fighting",
    actionIds: ["attack-cqc"],
    gate: (snap) => (snap.system?.abilities?.brawl ?? 0) >= 3,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.brawl ?? 0),
    poolAbilities: ["dexterity", "brawl"],
    difficulty: 6,
    damagePool: (a) => (a.strength ?? 0) + 1,
    damageType: "B",
    selfEffect: { condition: "stunned", when: "allDamageSoaked", duration: "1-turn" },
  });

  registry.register("body-slam", {
    label: "Body Slam",
    description: "Lifting his opponent up over his head, a strong fighter uses brute strength and momentum to burst various important innards (R31). Requires a successful grappling attack first. If the enemy can't break free, the brawler slams his foe into the nearest and most painful surface. Normally bashing; sharp or spiked surfaces make it lethal. Brawl 3+.",
    group: "dirty-fighting",
    actionIds: ["attack-cqc"],
    gate: (snap, ctx) => (snap.system?.abilities?.brawl ?? 0) >= 3 && ctx.targetGrappled,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.brawl ?? 0),
    poolAbilities: ["dexterity", "brawl"],
    difficulty: 6,
    damagePool: (a) => (a.strength ?? 0) + 2,
    damageType: "B",
    damageTypeChoice: ["B", "L"],
    specialEffects: ["knockdown"],
    twoAction: true,
  });

  // --- Advanced Weapon (R34) — Melee 3+ gate + weapon required ---
  // All R34 maneuvers require a weapon (ctx.weaponDifficulty != null).
  // Weapon-relative difficulties use ctx.weaponDifficulty as base.
  // STORY-11.7: R34 alternative-path gate (combat-rules.md R34 enriched table).
  // Three paths qualify: (1) Melee 3+, (2) MA 2+ with "Weapon" specialty, (3) Fencing/Kenjutsu 2+.
  // Weapon-equipped check (ctx.weaponDifficulty != null) is retained on top of the path disjunction.
  const r34PathsGate = anyOfGates(melee3Gate(), maWeaponFormsGate(), fencingOrKenjutsuGate());
  const advGate = (snap, ctx) => (ctx?.weaponDifficulty != null) && r34PathsGate(snap, ctx);
  const wDiff = (mod) => (ctx) => (ctx.weaponDifficulty ?? 6) + mod;
  // BoS p.106: "Weapon +N" is the weapon's own damage — a club's is bashing
  const weaponDamageType = (ctx) => ctx?.weaponDamageType ?? "L";
  // the Ability actually rolled (for its specialty), not every one that could have been
  const weaponPoolAbilities = (attr) => (snap, ctx) => [attr, weaponAbility(snap, ctx).key];

  registry.register("thrust", {
    label: "Thrust",
    description: "A lunge at a vital area (BoS p.110). Weapon +2 lethal at weapon difficulty +1. 3+ successes: the target keeps bleeding — one more level of lethal damage per turn until someone with medical expertise treats the wound; armor doesn't help soak it.",
    group: "advanced-weapon",
    actionIds: ["attack-melee"],
    gate: advGate,
    pool: (a, ab, snap, ctx) => (a.dexterity ?? 0) + weaponAbilityDots(snap, ctx), // (Ability): Melee, MA (weapon specialty), Fencing/Kenjutsu — BoS p.106
    poolAbilities: weaponPoolAbilities("dexterity"),
    difficulty: wDiff(1),
    damagePool: (a, ab, ctx) => (ctx.weaponDamage ?? 0) + 2,
    damageType: weaponDamageType,
    specialEffects: ["bleeding-on-3-successes"],
    ongoingEffect: { damage: "fixed:1", damageType: "L", perTurn: true, until: "treated", condition: "bleeding" }, // bleeding is lethal (BoS p.110)
  });

  registry.register("feint", {
    label: "Feint",
    description: "Faking a strike at a different location, the attacker sets her opponent up and delivers a nasty surprise (BoS p.107). Two actions (can share a turn as a multiple action): the fake-out (Manipulation + Ability, diff 6) and the strike (Dexterity + Ability, diff 6). The target notices it with Perception + the highest of his Melee, Martial Arts or Do (diff 8); if he doesn't, the strike lands with the next action. Weapon +2 damage. Hand-to-hand only.",
    group: "advanced-weapon",
    actionIds: ["attack-melee"],
    gate: (snap, ctx) => advGate(snap, ctx) && (ctx.declaredActions ?? 1) >= 2,
    pool: (a, ab, snap, ctx) => (a.manipulation ?? 0) + weaponAbilityDots(snap, ctx),
    poolAbilities: weaponPoolAbilities("manipulation"),
    difficulty: 6,
    damagePool: (a, ab, ctx) => (ctx.weaponDamage ?? 0) + 2,
    damageType: weaponDamageType,
    twoAction: true,
    secondPhase: { pool: "dexterity+weaponAbility", difficulty: 6, label: "Strike" }, // BoS p.107: "difficulty 6" — no reduction
  });

  registry.register("great-blow", {
    label: "Great Blow",
    description: "Exposing himself to attack, the assailant throws everything behind a massive blow (BoS p.107). Two actions — draw back, then strike — which can be a multiple action. Weapon +3 damage at weapon difficulty +2. Attacks against him that turn are at -1 difficulty (table note).",
    group: "advanced-weapon",
    actionIds: ["attack-melee"],
    gate: (snap, ctx) => advGate(snap, ctx) && (ctx.declaredActions ?? 1) >= 2,
    pool: (a, ab, snap, ctx) => (a.dexterity ?? 0) + weaponAbilityDots(snap, ctx), // (Ability): Melee, MA (weapon specialty), Fencing/Kenjutsu — BoS p.106
    poolAbilities: weaponPoolAbilities("dexterity"),
    difficulty: wDiff(2),
    damagePool: (a, ab, ctx) => (ctx.weaponDamage ?? 0) + 3,
    damageType: weaponDamageType,
    twoAction: true,
    selfEffect: { condition: "vulnerability", when: "always", duration: "until-end-of-turn", modifier: -1 },
    secondPhase: { pool: "dexterity+weaponAbility", difficulty: "weaponDifficulty+2", label: "Strike" },
  });

  registry.register("riposte", {
    label: "Riposte",
    description: "A rapid counterstrike after a successful block or parry (BoS p.108). Hand-to-hand weapons only. With multiple actions (Time 3, a split pool) it can come in the same turn as the parry. Dexterity + Ability, weapon difficulty -2, weapon damage.",
    group: "advanced-weapon",
    actionIds: ["attack-melee"],
    gate: (snap, ctx) => advGate(snap, ctx) && ctx.justParried && (ctx.declaredActions ?? 1) >= 2,
    pool: (a, ab, snap, ctx) => (a.dexterity ?? 0) + weaponAbilityDots(snap, ctx), // (Ability): Melee, MA (weapon specialty), Fencing/Kenjutsu — BoS p.106
    poolAbilities: weaponPoolAbilities("dexterity"),
    difficulty: wDiff(-2),
    damagePool: (a, ab, ctx) => ctx.weaponDamage ?? 0,
    damageType: weaponDamageType,
    twoAction: true,
  });

  registry.register("bash", {
    label: "Bash (Blunt)",
    description: "Striking with a non-edged part of the weapon to injure, not kill (BoS p.106). Dexterity + Brawl, weapon difficulty +1, weapon damage -1 die, bashing. Only with hand-to-hand weapons that normally do lethal or aggravated damage (may be impossible with some, like chainsaws). A botch might snap a thin weapon such as a blade.",
    group: "advanced-weapon",
    actionIds: ["attack-melee"],
    gate: advGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.brawl ?? 0),
    poolAbilities: ["dexterity", "brawl"],
    difficulty: wDiff(1),
    damagePool: (a, ab, ctx) => Math.max(0, (ctx.weaponDamage ?? 0) - 1),
    damageType: "B",
  });

  registry.register("bind", {
    label: "Bind",
    description: "A defensive capture of the attacker's weapon as he attacks (BoS p.106). Diff 8, or 6 after any successful enticement (a held action, a Feint, a taunt — the enticement costs an extra action). Unlike a block or parry it succeeds automatically if the defender makes her roll: the attack is deflected and both weapons are immobilized until she ends the bind or he breaks free as from a Grapple. Meanwhile attacks other than head-butts are at +2 difficulty, and other opponents get -2 to hit either fighter. Rigid weapons; flexible ones (chain, whip, rope) also capture.",
    group: "advanced-weapon",
    actionIds: ["attack-melee"],
    gate: advGate,
    pool: (a, ab, snap, ctx) => (a.dexterity ?? 0) + weaponAbilityDots(snap, ctx), // (Ability): Melee, MA (weapon specialty), Fencing/Kenjutsu — BoS p.106
    poolAbilities: weaponPoolAbilities("dexterity"),
    difficulty: (ctx) => (ctx.enticed || ctx.justFeinted) ? 6 : 8, // any successful enticement (held action, Feint, taunt…) — BoS p.106
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["bind-weapons"],
  });

  registry.register("curtain-of-blood", {
    label: "Curtain of Blood",
    description: "A shallow slash above the eyes spills blood into the target's vision (BoS p.106–107). Dexterity + Ability, diff 8, needs at least 2 successes; no damage. One turn after the slice, the target uses half her usual dice pools until she spends one full action clearing her eyes (unless she can close wounds by will or innate healing). No effect on foes who don't bleed or whose faces are protected.",
    group: "advanced-weapon",
    actionIds: ["attack-melee"],
    gate: advGate,
    pool: (a, ab, snap, ctx) => (a.dexterity ?? 0) + weaponAbilityDots(snap, ctx), // (Ability): Melee, MA (weapon specialty), Fencing/Kenjutsu — BoS p.106
    poolAbilities: weaponPoolAbilities("dexterity"),
    difficulty: 8,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["curtain-of-blood"],
  });

  registry.register("fleche", {
    label: "Fleche / Charge",
    description: "Darting in to close the distance, the attacker throws speed and momentum behind her assault (R34). Weapon+1 damage. Melee 3+.",
    group: "advanced-weapon",
    actionIds: ["attack-melee"],
    gate: advGate,
    pool: (a, ab, snap, ctx) => (a.dexterity ?? 0) + weaponAbilityDots(snap, ctx), // (Ability): Melee, MA (weapon specialty), Fencing/Kenjutsu — BoS p.106
    poolAbilities: weaponPoolAbilities("dexterity"),
    difficulty: 7,
    damagePool: (a, ab, ctx) => (ctx.weaponDamage ?? 0) + 1,
    damageType: weaponDamageType,
  });

  registry.register("jab-weapon", {
    label: "Jab (Weapon)",
    description: "A short, quick stab that tests the opponent's defenses (BoS p.107). Weapon -2 damage at weapon difficulty +1. Adds +1 to the difficulty of the opponent's next attack against the jabber (the summary table says: his attacks against her this turn).",
    group: "advanced-weapon",
    actionIds: ["attack-melee"],
    gate: advGate,
    pool: (a, ab, snap, ctx) => (a.dexterity ?? 0) + weaponAbilityDots(snap, ctx), // (Ability): Melee, MA (weapon specialty), Fencing/Kenjutsu — BoS p.106
    poolAbilities: weaponPoolAbilities("dexterity"),
    difficulty: wDiff(1),
    damagePool: (a, ab, ctx) => Math.max(0, (ctx.weaponDamage ?? 0) - 2),
    damageType: weaponDamageType,
    specialEffects: ["target-next-attack-plus-1-diff"],
  });

  registry.register("lash", {
    label: "Lash",
    description: "A fast flick at a small object (BoS p.107–108). Dexterity + Ability, diff 8, weapon damage. Knocks it out of someone's hands only with more successes than the holder's Strength; shatters it only if the weapon could normally break it. Can flip levers, click buttons, put out a candle. A skilled marksman can do the same at range, with the usual distance and cover modifiers.",
    group: "advanced-weapon",
    actionIds: ["attack-melee"],
    gate: advGate,
    pool: (a, ab, snap, ctx) => (a.dexterity ?? 0) + weaponAbilityDots(snap, ctx), // (Ability): Melee, MA (weapon specialty), Fencing/Kenjutsu — BoS p.106
    poolAbilities: weaponPoolAbilities("dexterity"),
    difficulty: 8,
    damagePool: (a, ab, ctx) => ctx.weaponDamage ?? 0,
    damageType: weaponDamageType,
    specialEffects: ["lash"],
  });

  // shiv: STORY-080/082 — registered as gate-dependent maneuver below

  registry.register("slash", {
    label: "Slash",
    description: "Going for the kill, the attacker brings his weapon around for a slicing blow (R34). Weapon+2 damage at weapon diff +1. Hand-to-hand combatants only. Melee 3+.",
    group: "advanced-weapon",
    actionIds: ["attack-melee"],
    gate: advGate,
    pool: (a, ab, snap, ctx) => (a.dexterity ?? 0) + weaponAbilityDots(snap, ctx), // (Ability): Melee, MA (weapon specialty), Fencing/Kenjutsu — BoS p.106
    poolAbilities: weaponPoolAbilities("dexterity"),
    difficulty: wDiff(1),
    damagePool: (a, ab, ctx) => (ctx.weaponDamage ?? 0) + 2,
    damageType: weaponDamageType,
  });

  registry.register("stabbing-frenzy", {
    label: "Stabbing Frenzy",
    description: "Inside the opponent's reach, a storm of rapid stabs (BoS p.109). Dexterity + Brawl or Melee (not a refined martial art), diff 4, weapon +3 lethal. Short knives, razors, needles, broken bottles, small hand axes, spiked fist-loads. The attacker can't dodge or counter anything at that range, and OTHER opponents get -2 difficulty to hit him. Useless against armor 3+.",
    group: "advanced-weapon",
    actionIds: ["attack-melee"],
    gate: advGate,
    pool: (a, ab) => (a.dexterity ?? 0) + Math.max(ab.brawl ?? 0, ab.melee ?? 0),
    poolAbilities: ["dexterity", "brawl", "melee"],
    difficulty: 4,
    damagePool: (a, ab, ctx) => (ctx.weaponDamage ?? 0) + 3,
    damageType: weaponDamageType,
    specialEffects: ["short-blade-only"],
    armorInteraction: { bypasses: false, uselessAbove: 3 },
    selfEffect: { condition: "vulnerability", when: "always", duration: "until-end-of-turn", modifier: -2 },
  });

  // BoS p.108: the ranged techniques need a bow or firearm, rolled with its own skill
  const RANGED_TECHNIQUE = new Set(["ranged-bow", "ranged-gun", "ranged-military"]);
  const rangedSkillDots = (snap, ctx) => Number(snap?.system?.abilities?.[ctx?.weaponCategory === "ranged-bow" ? "archery" : "firearms"]) || 0;

  // --- Stunts (R41) — gated by stuntsEnabled ---
  registry.register("knockout-blow", {
    label: "Knockout Blow",
    description: "Aimed blow to knock unconscious. Normal bashing damage. 5+ successes = KO. Stunts enabled.",
    group: "stunts",
    actionIds: ["attack-cqc"],
    gate: (snap, ctx) => ctx.stuntsEnabled === true,
    pool: (a, ab) => (a.dexterity ?? 0) + Math.max(ab.brawl ?? 0, ab["martial arts"] ?? ab.martialarts ?? 0, ab.do ?? 0),
    poolAbilities: ["dexterity", "brawl", "martial arts", "do"],
    difficulty: 8,
    damagePool: (a) => a.strength ?? 0,
    damageType: "B",
    specialEffects: ["knockout-on-5-successes"],
  });

  registry.register("spinning-bloodbath", {
    label: "Spinning Bloodbath",
    description: "A whirling strike through a crowd of mooks (BoS p.108). Dexterity 3+ and the weapon Ability 3+. Dexterity + Ability, diff 6; each success leaves one mook-level assailant dead or dying. Mooks only — serious foes use normal combat. Stunts enabled.",
    group: "stunts",
    actionIds: ["attack-melee"],
    gate: (snap, ctx) => ctx.stuntsEnabled === true
      && ctx?.weaponDifficulty != null // a weapon technique: a weapon in hand
      && (snap.system?.attributes?.dexterity ?? 0) >= 3
      && weaponAbilityDots(snap, ctx) >= 3,
    pool: (a, ab, snap, ctx) => (a.dexterity ?? 0) + weaponAbilityDots(snap, ctx),
    poolAbilities: weaponPoolAbilities("dexterity"),
    difficulty: 6,
    damagePool: () => 0,
    damageType: "L",
    specialEffects: ["mook-kill-per-success"],
  });

  // BoS p.108: "this maneuver can be used with bows and firearms as well."
  registry.register("spinning-bloodbath-ranged", {
    label: "Spinning Bloodbath (Ranged)",
    description: "The Spinning Bloodbath with a bow or firearm (BoS p.108). Dexterity 3+ and 3+ in the weapon's skill (Archery for a bow, Firearms for a gun). Dexterity + that skill, diff 6; each success leaves one mook-level assailant dead or dying. Mooks only. Stunts enabled.",
    group: "stunts",
    actionIds: ["attack-ranged"],
    gate: (snap, ctx) => ctx.stuntsEnabled === true
      && (snap.system?.attributes?.dexterity ?? 0) >= 3
      && RANGED_TECHNIQUE.has(ctx?.weaponCategory)
      && rangedSkillDots(snap, ctx) >= 3,
    unavailable: (snap, ctx) => (ctx?.isGun && Number(ctx?.rangedLoaded) === 0 ? "Out of ammunition: reload first" : null),
    pool: (a, ab, snap, ctx) => (a.dexterity ?? 0) + rangedSkillDots(snap, ctx),
    poolAbilities: (snap, ctx) => ["dexterity", ctx?.weaponCategory === "ranged-bow" ? "archery" : "firearms"],
    difficulty: 6,
    damagePool: () => 0,
    damageType: "L",
    specialEffects: ["mook-kill-per-success"],
  });

  // BoS p.108: "a skilled marksman could use the same technique to hit objects at a distance – blasting
  // out lights, knocking over lanterns, shooting objects out of people's hands … the usual modifiers for
  // distance and cover apply"
  registry.register("lash-ranged", {
    label: "Lash (Ranged)",
    description: "The Lash at a distance (BoS p.108): a marksman shoots out a light, knocks over a lantern, shoots something out of someone's hands. Dexterity + the weapon's skill, diff 8, weapon damage; the usual distance and cover modifiers apply. Knocks it out of someone's hands only with more successes than the holder's Strength; shatters it only if the weapon could normally break it.",
    group: "advanced-weapon",
    actionIds: ["attack-ranged"],
    gate: (snap, ctx) => RANGED_TECHNIQUE.has(ctx?.weaponCategory),
    unavailable: (snap, ctx) => (ctx?.isGun && Number(ctx?.rangedLoaded) === 0 ? "Out of ammunition: reload first" : null),
    pool: (a, ab, snap, ctx) => (a.dexterity ?? 0) + rangedSkillDots(snap, ctx),
    poolAbilities: (snap, ctx) => ["dexterity", ctx?.weaponCategory === "ranged-bow" ? "archery" : "firearms"],
    difficulty: 8,
    damagePool: (a, ab, ctx) => ctx?.weaponDamage ?? 0,
    damageType: weaponDamageType,
    specialEffects: ["lash"],
  });

  // --- R29 — Grapple + follow-up options (Hold, Clinch) ---
  registry.register("grapple", {
    label: "Grapple",
    description: "Grabbing hold of her antagonist, the attacker tries to either immobilize him (a hold) or crush him (a clinch) (R29). On success, attacker chooses Hold (target immobilized) or Clinch (auto Str/B damage each subsequent turn). To escape, opponent must beat attacker in resisted Str+Brawl. Reversal requires 2+ excess successes. Both grapplers are vulnerable — attackers targeting either subtract -2 difficulty; misses hit the other grappler.",
    group: "general-h2h",
    actionIds: ["attack-cqc"],
    gate: (snap) => !snap.effects?.some(e => !e.disabled && e.flags?.wodsystem?.coreEffectId === "grappling"),
    pool: (a, ab) => (a.strength ?? 0) + (ab.brawl ?? 0),
    poolAbilities: ["strength", "brawl"],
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
  // Natural weapons — Special Advantage "Claws, Fangs, or Horns" (M20 maneuver table).
  // Gated per form; lethal by default, aggravated when bought at double cost
  // (snapshot.capabilities.naturalWeaponDamageType — ADR-019).
  const hasNaturalForm = (form) => (snap) =>
    (snap.capabilities?.hasNaturalWeapons ?? false)
    && (snap.capabilities?.naturalWeaponForms ?? ["bite", "claw", "gore"]).includes(form);
  const naturalDamageType = (ctx, snap) => snap?.capabilities?.naturalWeaponDamageType ?? "L";

  registry.register("bite", {
    label: "Bite",
    description: "Natural bite attack (Claws, Fangs, or Horns). Difficulty 5, Strength +1 damage; lethal, or aggravated if bought at double cost.",
    group: "general-h2h",
    actionIds: ["attack-cqc"],
    gate: hasNaturalForm("bite"),
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.brawl ?? 0),
    poolAbilities: ["dexterity", "brawl"],
    difficulty: 5,
    damagePool: (a) => (a.strength ?? 0) + 1,
    damageType: naturalDamageType,
  });

  registry.register("claw", {
    label: "Claw",
    description: "Natural claw attack (Claws, Fangs, or Horns). Difficulty 6, Strength +2 damage; lethal, or aggravated if bought at double cost.",
    group: "general-h2h",
    actionIds: ["attack-cqc"],
    gate: hasNaturalForm("claw"),
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.brawl ?? 0),
    poolAbilities: ["dexterity", "brawl"],
    difficulty: 6,
    damagePool: (a) => (a.strength ?? 0) + 2,
    damageType: naturalDamageType,
  });

  registry.register("gore", {
    label: "Gore",
    description: "Natural horn attack (Claws, Fangs, or Horns). Difficulty 7, Strength +2 damage; lethal, or aggravated if bought at double cost.",
    group: "general-h2h",
    actionIds: ["attack-cqc"],
    gate: hasNaturalForm("gore"),
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.brawl ?? 0),
    poolAbilities: ["dexterity", "brawl"],
    difficulty: 7,
    damagePool: (a) => (a.strength ?? 0) + 2,
    damageType: naturalDamageType,
  });

  registry.register("gore-charge", {
    label: "Gore (Charge)",
    description: "Gore after a charge of 10 yards or more (Claws, Fangs, or Horns). Difficulty 7, Strength +4 damage. The Storyteller confirms the charge distance.",
    group: "general-h2h",
    actionIds: ["attack-cqc"],
    gate: hasNaturalForm("gore"),
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.brawl ?? 0),
    poolAbilities: ["dexterity", "brawl"],
    difficulty: 7,
    damagePool: (a) => (a.strength ?? 0) + 4,
    damageType: naturalDamageType,
  });

  // --- R31 — Missing Dirty Fighting ---
  registry.register("blinding", {
    label: "Blinding",
    description: "Scratching an enemy's eyes, throwing dirt in his face, or spraying him with chemicals (R31). If successful, the enemy gets blinded for one turn per success and loses two dice from his pools until recovered. Doesn't normally inflict lasting damage, but a truly vicious strike might inflict a health level or two of lethal. Brawl 3+.",
    group: "dirty-fighting",
    actionIds: ["attack-cqc"],
    gate: (snap) => (snap.system?.abilities?.brawl ?? 0) >= 3,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.subterfuge ?? 0),
    poolAbilities: ["dexterity", "subterfuge"],
    difficulty: 9,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["blind"],
  });

  // curbstomp: STORY-079/080 — registered as gate-dependent maneuver below

  registry.register("jab-pistol", {
    label: "Jab Pistol",
    description: "Jamming a firearm directly into his opponent's body, the attacker blasts a rather large hole in her (R31). Risky and messy — forces the attacker to get as close as possible. Because the gun's being used hand-to-hand, the maneuver employs Brawl instead of Firearms. Only pistols can be used this way. Brawl 3+.",
    group: "dirty-fighting",
    actionIds: ["attack-cqc"],
    gate: (snap) => (snap.system?.abilities?.brawl ?? 0) >= 3,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.brawl ?? 0),
    poolAbilities: ["dexterity", "brawl"],
    difficulty: 6,
    damagePool: (a, ab, ctx) => (ctx.weaponDamage ?? 0) + 2,
    damageType: "L",
  });

  registry.register("pistol-whip", {
    label: "Pistol Whip",
    description: "Adding emphasis to injury, the brawler cracks his opponent across the head with a gun or other small heavy object — crowbar, mug, laptop, etc. (R31). Inflicts lethal damage and may stun the opponent for one turn if she fails Stamina (diff 8), two turns on a botch. Brawl 3+.",
    group: "dirty-fighting",
    actionIds: ["attack-melee"],
    gate: (snap) => (snap.system?.abilities?.brawl ?? 0) >= 3,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.melee ?? 0),
    poolAbilities: ["dexterity", "melee"],
    difficulty: 7,
    damagePool: (a) => (a.strength ?? 0) + 2,
    damageType: "L",
    secondaryRoll: { roller: "defender", pool: "stamina", difficulty: 8, onFail: "stunned" },
  });

  // --- R32 — Martial Arts ---
  const maGate = (snap) => (snap.system?.abilities?.["martial arts"] ?? snap.system?.abilities?.martialarts ?? 0) >= 1;
  const ma2Gate = (snap) => (snap.system?.abilities?.["martial arts"] ?? snap.system?.abilities?.martialarts ?? 0) >= 2;
  const ma3Gate = (snap) => (snap.system?.abilities?.["martial arts"] ?? snap.system?.abilities?.martialarts ?? 0) >= 3;
  const athAcro2Gate = (snap) => (snap.system?.abilities?.athletics ?? 0) >= 2 || (snap.system?.abilities?.acrobatics ?? 0) >= 2;

  registry.register("snap-kick", {
    label: "Snap Kick",
    description: "Quick martial arts striking kick. Low diff (5), Str+1/B. Hard Style specialty required.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    // STORY-11.7: R32 Hard Style gate (combat-rules.md R32 row — PO ruling 2026-04-24)
    gate: composeGates(maGate, maStyleGate("Hard Style")),
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    poolAbilities: ["dexterity", "martial arts"],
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
    poolAbilities: ["dexterity", "martial arts"],
    difficulty: 5,
    damagePool: (a) => (a.strength ?? 0) + 1,
    damageType: "B",
  });

  registry.register("spinning-kick", {
    label: "Spinning Kick",
    description: "Powerful spinning kick (R32). Str+3/B. Hard Style specialty required.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    // STORY-11.7: R32 Hard Style gate (combat-rules.md R32 row)
    gate: (snap) => ma2Gate(snap) && athAcro2Gate(snap) && maStyleGate("Hard Style")(snap),
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    poolAbilities: ["dexterity", "martial arts"],
    difficulty: 6,
    damagePool: (a) => (a.strength ?? 0) + 3,
    damageType: "B",
  });

  registry.register("flying-kick", {
    label: "Flying Kick",
    description: "Leaping kick (R32). Str+2/B. Hard Style specialty required.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    // STORY-11.7: R32 Hard Style gate (combat-rules.md R32 row)
    gate: composeGates(maGate, maStyleGate("Hard Style")),
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    poolAbilities: ["dexterity", "martial arts"],
    difficulty: 7,
    damagePool: (a) => (a.strength ?? 0) + 2,
    damageType: "B",
  });

  registry.register("death-strike", {
    label: "Death Strike",
    description: "Lethal precision strike (R32). Str+2/L. MA 3+ (Hard Style specialty required).",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    // STORY-11.7: R32 Hard Style gate (combat-rules.md R32 row)
    gate: composeGates(ma3Gate, maStyleGate("Hard Style")),
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    poolAbilities: ["dexterity", "martial arts"],
    difficulty: 5,
    damagePool: (a) => (a.strength ?? 0) + 2,
    damageType: "L",
  });

  registry.register("vital-strike", {
    label: "Vital Strike",
    description: "Strike a vital point (R32). Str/L. Hard Style specialty required.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    // STORY-11.7: R32 Hard Style gate (combat-rules.md R32 row — PO ruling 2026-04-24)
    gate: composeGates(ma2Gate, maStyleGate("Hard Style")),
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    poolAbilities: ["dexterity", "martial arts"],
    difficulty: 7,
    damagePool: (a) => a.strength ?? 0,
    damageType: "L",
  });

  registry.register("hard-strike", {
    label: "Hard Strike",
    description: "Direct powerful blow (R32). Str+1/B. Any MA style.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    // STORY-11.7 (PO ruling 2026-04-24): no specialty gate — "hard" refers to the blow's nature, not the school.
    gate: maGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    poolAbilities: ["dexterity", "martial arts"],
    difficulty: 5,
    damagePool: (a) => (a.strength ?? 0) + 1,
    damageType: "B",
  });

  registry.register("soft-strike", {
    label: "Soft Strike",
    description: "Flowing redirection blow (R32). Str+1/B. Any MA style.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    // STORY-11.7 (PO ruling 2026-04-24): no specialty gate — "soft" refers to the blow's nature, not the school.
    gate: maGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    poolAbilities: ["dexterity", "martial arts"],
    difficulty: 6,
    damagePool: (a) => (a.strength ?? 0) + 1,
    damageType: "B",
  });

  registry.register("nerve-strike", {
    label: "Nerve / Pressure Point",
    description: "Target a nerve cluster (R32). Str+3/B. On 3+ successes: target must roll Stamina (secondary, diff 8) or be stunned next turn. MA 3+.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    gate: ma3Gate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    poolAbilities: ["dexterity", "martial arts"],
    difficulty: 7,
    damagePool: (a) => (a.strength ?? 0) + 3,
    damageType: "B",
    secondaryRoll: { roller: "defender", pool: "stamina", difficulty: 8, onFail: "stunned", threshold: 3 },
  });

  // joint-lock: STORY-080 — registered as gate-dependent maneuver below (line ~1020)

  registry.register("ma-throw", {
    label: "Throw",
    description: "Throw opponent (R32). Str+movement/B. 1 yard per success. Pool must be ≥ target's pool. Any MA style.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    // STORY-11.7 (PO ruling 2026-04-24): throws are taught in both schools — no specialty gate.
    gate: maGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    poolAbilities: ["dexterity", "martial arts"],
    difficulty: 7,
    damagePool: (a) => a.strength ?? 0,
    damageType: "B",
    specialEffects: ["knockdown", "throw"],
    addsSuccessesToDamage: true,
  });

  registry.register("counter-throw", {
    label: "Counter Throw",
    description: "Deflect and throw attacker (R32). Resisted vs attacker's pool; if successful, may throw attacker. Diff 6. Soft Style specialty required.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    // STORY-11.7: R32 Soft Style gate (combat-rules.md R32 row — counter-throw extends the throw vocabulary)
    gate: composeGates(maGate, maStyleGate("Soft Style")),
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    poolAbilities: ["dexterity", "martial arts"],
    difficulty: 6,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["counter", "throw"],
  });

  registry.register("deflecting-block", {
    label: "Deflecting Block",
    description: "Block that can redirect force back (R32). Each success negates 1 attacker success. Excess successes: attacker must roll Dex (secondary, diff 8) or take own Str/B damage. Soft Style specialty required.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    // STORY-11.7: R32 Soft Style gate (combat-rules.md R32 row — redirection is soft-style; PO ruling 2026-04-24)
    gate: (snap) => ma2Gate(snap) && athAcro2Gate(snap) && maStyleGate("Soft Style")(snap),
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    poolAbilities: ["dexterity", "martial arts"],
    difficulty: 6,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["deflect"],
  });

  registry.register("dragon-tail-sweep", {
    label: "Dragon Tail Sweep",
    description: "Low spinning sweep. Opponent's Str/B damage + knockdown. Diff 8. Hard Style specialty required.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    // STORY-11.7: R32 Hard Style gate (combat-rules.md R32 row — PO ruling 2026-04-24)
    gate: composeGates(maGate, maStyleGate("Hard Style")),
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    poolAbilities: ["dexterity", "martial arts"],
    difficulty: 8,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["knockdown"],
    damageUsesTargetStat: "strength",
  });

  registry.register("ma-disarm", {
    label: "Disarm (MA)",
    description: "Bare-handed weapon removal (R32). No damage. MA 3+.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    gate: ma3Gate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    poolAbilities: ["dexterity", "martial arts"],
    difficulty: 7,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["disarm"],
  });

  registry.register("withering-grasp", {
    label: "Withering Grasp",
    description: "Grip that weakens and disarms (R32). Str/B. 3 successes: disarm; 5 successes: take weapon. Soft Style specialty required.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    // STORY-11.7: R32 Soft Style gate (combat-rules.md R32 row — grip manipulation is soft-style)
    gate: composeGates(ma3Gate, maStyleGate("Soft Style")),
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    poolAbilities: ["dexterity", "martial arts"],
    difficulty: 7,
    damagePool: (a) => a.strength ?? 0,
    damageType: "B",
    specialEffects: ["disarm", "grapple"],
  });

  registry.register("thunder-kick", {
    label: "Thunder Kick",
    description: "Devastating kick (R32). Str+3+successes/B. Once per 5 turns. Requires MA 3+ and Athletics or Acrobatics 2+.",
    group: "martial-arts",
    actionIds: ["attack-cqc"],
    // STORY-11.7: R32 Hard Style gate (combat-rules.md R32 row) composed with existing MA3+ / Ath-Acro2+ / cooldown checks.
    gate: (snap, ctx) => {
      const ma = snap.system?.abilities?.["martial arts"] ?? snap.system?.abilities?.martialarts ?? 0;
      const ath = Math.max(snap.system?.abilities?.athletics ?? 0, snap.system?.abilities?.acrobatics ?? 0);
      if (ma < 3 || ath < 2) return false;
      return maStyleGate("Hard Style")(snap); // cooldown enforced generically in getAvailable
    },
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    poolAbilities: ["dexterity", "martial arts"],
    difficulty: 7,
    damagePool: (a) => (a.strength ?? 0) + 3,
    damageType: "B",
    addsSuccessesToDamage: true,
    dodgeDoesNotReduceDamageBonus: true,
    cooldownTurns: 5,
  });

  registry.register("snake-step", {
    label: "Snake Step",
    description: "Defensive evasive movement (R32). Dex + Athletics + 3 dice. Diff 6. Any MA style.",
    // STORY-11.7 (PO ruling 2026-04-24): reclassified as a defensive maneuver — appears in the
    // defense picker, not the attack picker. The M20 "+3 dice to dodge" bonus is applied by
    // adding 3 to the Dex+Athletics pool. Any MA style qualifies.
    group: "defensive",
    actionIds: ["defense"],
    gate: maGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.athletics ?? 0) + 3,
    poolAbilities: ["dexterity", "athletics"],
    difficulty: 6,
    defenseType: "dodge",
    specialEffects: ["dodge-bonus"],
  });

  // --- Do / Akashic Art (R33) — Do 2+ gate ---
  // Core Do advantages (passive, not maneuvers): lethal unarmed, block lethal bare-handed, -1 diff on general H2H.
  // Techniques: 1 per Do dot above 1 (max 4). Gate is Do 2+; technique count is a build constraint.
  const doGate = (snap) => (snap.system?.abilities?.do ?? 0) >= 2;

  registry.register("arrow-cutting", {
    label: "Arrow Cutting",
    description: "Deflect projectile or catch and throw back (R33). Deflect at base difficulty; catch and return raises to diff 9. Do 2+.",
    group: "do",
    actionIds: ["attack-cqc"],
    gate: doGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.do ?? 0),
    poolAbilities: ["dexterity", "do"],
    difficulty: 7,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["deflect-projectile", "catch-and-return-on-diff-9"],
  });

  registry.register("hurricane-throw", {
    label: "Hurricane Throw",
    description: "Devastating throw (R33). Str+3+successes/B. Do 2+.",
    group: "do",
    actionIds: ["attack-cqc"],
    gate: doGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.do ?? 0),
    poolAbilities: ["dexterity", "do"],
    difficulty: 8,
    damagePool: (a) => (a.strength ?? 0) + 3,
    damageType: "B",
    specialEffects: ["knockdown", "throw", "damage-adds-successes"],
  });

  // Iron Shirt: PASSIVE ability (not a selectable maneuver). Applied automatically in SoakCalculator.
  // +1 soak die per Do dot (bashing only). Gate: Do 2+. Minimum damage: 1 if raw > Stamina.
  // Registered for documentation/reference only — empty actionIds means it never appears in picker.
  registry.register("iron-shirt", {
    label: "Iron Shirt",
    description: "Passive soak bonus (R33): +1 soak die per Do dot (bashing only). Always take at least 1 health level if damage exceeds Stamina. Do 2+. Applied automatically — not a selectable maneuver.",
    group: "do",
    actionIds: [],
    gate: doGate,
    pool: () => 0,
    poolAbilities: [],
    difficulty: 0,
    damagePool: () => 0,
    damageType: "B",
  });

  // STORY 11-5: Kiaijutsu split into 3 modes. Shared "once per combat" cooldown via cooldownKey.
  const kiaijutsuGate = (snap) => (snap.system?.abilities?.do ?? 0) >= 2; // once-per-combat via cooldownKey

  registry.register("kiaijutsu-stamina", {
    label: "Kiaijutsu: Stamina",
    description: "Iron Shout — toughen against blows (R33). +1 Stamina per success for 3 turns. Do 2+. Once per combat.",
    group: "do",
    actionIds: ["attack-cqc"],
    gate: kiaijutsuGate,
    pool: (a, ab) => (a.stamina ?? 0) + (ab.do ?? 0),
    poolAbilities: ["stamina", "do"],
    difficulty: 7,
    damagePool: () => 0,
    damageType: "B",
    cooldownKey: "kiaijutsu",
    cooldownTurns: 999,
  });

  registry.register("kiaijutsu-terror", {
    label: "Kiaijutsu: Terror",
    description: "Iron Shout — frighten enemies (R33). Each success adds +1 difficulty to target's next action (max +3). Exceeding target's Willpower = stunned or flee. Do 2+. Once per combat.",
    group: "do",
    actionIds: ["attack-cqc"],
    gate: kiaijutsuGate,
    pool: (a, ab) => (a.manipulation ?? 0) + (ab.do ?? 0),
    poolAbilities: ["manipulation", "do"],
    difficulty: 8,
    damagePool: () => 0,
    damageType: "B",
    cooldownKey: "kiaijutsu",
    cooldownTurns: 999,
  });

  registry.register("kiaijutsu-eloquence", {
    label: "Kiaijutsu: Eloquence",
    description: "Iron Shout — empower next social roll (R33). Each success adds +1 to next Expression, Leadership, Intimidation, or performance Art roll. Do 2+. Once per combat.",
    group: "do",
    actionIds: ["attack-cqc"],
    gate: kiaijutsuGate,
    pool: (a, ab) => (a.charisma ?? 0) + (ab.do ?? 0),
    poolAbilities: ["charisma", "do"],
    difficulty: 8,
    damagePool: () => 0,
    damageType: "B",
    cooldownKey: "kiaijutsu",
    cooldownTurns: 999,
  });

  registry.register("plum-blossom", {
    label: "Plum Blossom",
    description: "Double jump distance. If used as attack: +1 diff, +2 damage dice. Diff 6. Do 2+.",
    group: "do",
    actionIds: ["attack-cqc"],
    gate: doGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.do ?? 0),
    poolAbilities: ["dexterity", "do"],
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
    poolAbilities: ["dexterity", "do"],
    difficulty: 7,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["redirect-attack"],
  });

  registry.register("ten-thousand-weapons", {
    label: "Ten Thousand Weapons",
    description: "Any object becomes a weapon (R33). Improvised: 1 die per Do dot/B. B-weapon: becomes L. L-weapon: weapon+1/L. Do 2+.",
    group: "do",
    actionIds: ["attack-cqc", "attack-melee"],
    gate: doGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.do ?? 0),
    poolAbilities: ["dexterity", "do"],
    difficulty: 6,
    // STORY 11-3: Context-aware damage — reads weapon context to determine damage/type
    damagePool: (a, ab, ctx) => {
      const doDots = ab.do ?? 0;
      const weaponDmg = ctx?.weaponDamage ?? 0;
      const weaponType = ctx?.weaponDamageType ?? null;
      if (weaponDmg === 0 && !weaponType) return doDots; // Improvised: Do dots
      if (weaponType === "L") return weaponDmg + 1; // L weapon: weapon+1
      return weaponDmg; // B weapon: weapon damage
    },
    // STORY 11-3 review fix: context-aware damage type
    damageType: (ctx) => {
      const weaponDmg = ctx?.weaponDamage ?? 0;
      const weaponType = ctx?.weaponDamageType ?? null;
      if (weaponDmg > 0 || weaponType) return "L"; // Any weapon → lethal
      return "B"; // Improvised → bashing
    },
  });

  registry.register("typhoon-kick", {
    label: "Typhoon Kick",
    description: "Devastating kick (R33). Str+5+successes/B or L. Once per 5 turns. If target soaks all damage, attacker takes self-damage. Do 2+.",
    group: "do",
    actionIds: ["attack-cqc"],
    gate: (snap) => (snap.system?.abilities?.do ?? 0) >= 3,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.do ?? 0),
    poolAbilities: ["dexterity", "do"],
    difficulty: 8,
    damagePool: (a) => (a.strength ?? 0) + 5,
    damageType: "B",
    damageTypeChoice: ["B", "L"],
    addsSuccessesToDamage: true,
    dodgeDoesNotReduceDamageBonus: true,
    cooldownTurns: 5,
    specialEffects: ["cooldown-5-turns", "self-damage-if-all-soaked"],
  });

  registry.register("weapon-art", {
    label: "Weapon Art",
    description: "Familiar weapon mastery (R33). -1 difficulty with familiar weapons. Bashing weapons deal lethal instead. 1 familiar weapon per Melee dot. Requires Dex+Do >= Dex+Melee. GM validates familiarity. Do 2+, Melee 1+.",
    group: "do",
    actionIds: ["attack-melee"],
    // STORY 11-4: M20 gate — Do 2+, Melee 1+, AND Do >= Melee, AND weapon equipped
    gate: (snap, ctx) => {
      const doDots = snap.system?.abilities?.do ?? 0;
      const melee = snap.system?.abilities?.melee ?? 0;
      if (doDots < 2 || melee < 1) return false;
      if (doDots < melee) return false; // M20: Dex+Do >= Dex+Melee (Dex cancels)
      if (ctx?.weaponDifficulty == null) return false; // Requires equipped weapon
      return true;
    },
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.melee ?? 0),
    poolAbilities: ["dexterity", "melee"],
    // STORY 11-4: weapon difficulty -1 (not flat 5)
    difficulty: (ctx) => (ctx.weaponDifficulty ?? 6) - 1,
    damagePool: (a, ab, ctx) => ctx.weaponDamage ?? 0,
    damageType: "L", // B weapons become L per M20
  });

  // --- Defensive Maneuvers (STORY-077) — available for "defense" action ---

  registry.register("dodge", {
    label: "Dodge",
    description: "Dex + Athletics. Each success cancels one attacker success.",
    group: "defensive",
    actionIds: ["defense"],
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.athletics ?? 0),
    poolAbilities: ["dexterity", "athletics"],
    difficulty: 6,
    defenseType: "dodge",
  });

  registry.register("block", {
    label: "Block",
    description: "Dex + Brawl. Bashing attacks only.",
    group: "defensive",
    actionIds: ["defense"],
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.brawl ?? 0),
    poolAbilities: ["dexterity", "brawl"],
    difficulty: 6,
    defenseType: "block",
  });

  // M20 "Armor and Shields": blocking a specific attack (a volley of bullets, a swung fire axe)
  // with a shield is Dexterity + Melee and a dedicated shield-blocking action. Works against
  // hand-to-hand AND projectiles; against projectiles the shield also acts as armor (its
  // Rating comes off the damage — CombatResolver).
  registry.register("shield-block", {
    label: "Shield Block",
    description: "Dex + Melee with your shield. Works against hand-to-hand attacks and projectiles (bottles, arrows, bullets); against projectiles the shield also counts as armor: its Rating comes off the damage.",
    group: "defensive",
    actionIds: ["defense"],
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.melee ?? 0),
    poolAbilities: ["dexterity", "melee"],
    difficulty: 6,
    defenseType: "shield-block",
    gate: (snap) => !!snap.capabilities?.shield,
  });

  registry.register("parry", {
    label: "Parry",
    description: "Dex + Melee. Requires melee weapon. Excess successes may trigger rebound (R21).",
    group: "defensive",
    actionIds: ["defense"],
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.melee ?? 0),
    poolAbilities: ["dexterity", "melee"],
    difficulty: 6,
    defenseType: "parry",
    gate: (snap) => {
      // Requires melee weapon — check items for equipped melee weapon
      const items = snap.items ?? [];
      return weaponOptions(items, "melee").length > 0; // a melee weapon, profile or mode (STORY-13.6)
    },
  });

  registry.register("desperate-defense", {
    label: "Desperate Defense",
    description: "Full dice pool on defense. No attack this turn. -1 die per additional attacker after first.",
    group: "defensive",
    actionIds: ["defense"],
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.athletics ?? 0),
    poolAbilities: ["dexterity", "athletics"],
    difficulty: 6,
    defenseType: "desperate-defense",
    isDesperateDefense: true,
  });

  registry.register("countermagick", {
    label: "Countermagick",
    description: "Arete roll. Subtracts successes from incoming magical attack.",
    group: "defensive",
    actionIds: ["defense"],
    pool: (a, ab, snap) => snap?.capabilities?.aretePool ?? snap?.system?.arete ?? 0,
    poolAbilities: ["arete"],
    difficulty: 7,
    defenseType: "countermagick",
    gate: (snap) => !!snap.capabilities?.canCountermagick,
  });

  registry.register("cover-lying-flat", {
    label: "Cover (Lying Flat)",
    description: "Go prone behind cover. Ranged attackers get +1 difficulty to hit.",
    group: "defensive",
    actionIds: ["defense"],
    poolAbilities: [],
    defenseType: "cover",
    appliesEffect: "coverLyingFlat",
  });

  registry.register("cover-partial", {
    label: "Cover (Partial)",
    description: "Take cover behind wall/object. +1 difficulty to shoot from cover, +2 difficulty for ranged attackers.",
    group: "defensive",
    actionIds: ["defense"],
    poolAbilities: [],
    defenseType: "cover",
    appliesEffect: "coverPartial",
  });

  registry.register("cover-head-only", {
    label: "Cover (Head Only)",
    description: "Expose only head. +2 difficulty to shoot from cover, +3 difficulty for ranged attackers.",
    group: "defensive",
    actionIds: ["defense"],
    poolAbilities: [],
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
    poolAbilities: ["strength", "brawl"],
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
    poolAbilities: ["strength", "brawl"],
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
    description: "Lock a joint for lethal damage (R32). Each success = 1 level lethal injury. Requires active Hold. MA 2+ (any style) and Athletics or Acrobatics 2+.",
    group: "grapple",
    actionIds: ["attack-cqc"],
    pool: (a, ab) => (a.dexterity ?? 0) + (ab["martial arts"] ?? ab.martialarts ?? 0),
    poolAbilities: ["dexterity", "martial arts"],
    difficulty: 5,
    damagePool: () => 0,
    damageType: "L",
    addsSuccessesToDamage: true,
    gate: (snap) => ManeuverRegistry.hasGateEffect(snap, "joint-lock")
      && ma2Gate(snap) && athAcro2Gate(snap),
  });

  registry.register("shiv", {
    label: "Shiv",
    description: "Wrapping herself around her opponent, the attacker shoves a short stabbing weapon into a sensitive location — armpit, belly, eye-slit (R34). Two-action: requires successful Grapple first. Bypasses all armor. Weapon+1 damage. Difficulty 7, or 9 against a target with few vulnerable spots (covered except the eyes, small chinks) — the GM raises it in the Round Review. So long as the weapon stays in the target, +1A per turn (cannot be soaked). The attacker stays vulnerable: others get -2 difficulty to hit her, and a miss hits her target instead (BoS p.108).",
    group: "dirty-fighting",
    actionIds: ["attack-cqc"],
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.melee ?? 0),
    poolAbilities: ["dexterity", "melee"],
    difficulty: 7,
    damagePool: (a, ab, ctx) => (ctx.meleeWeaponDamage ?? ctx.weaponDamage ?? 0) + 1,
    damageType: (ctx) => ctx?.meleeWeaponDamageType ?? "L",
    armorInteraction: { bypasses: true },
    // BoS p.108: "Characters who take shots at her subtract -2 from their usual difficulties; if they miss, however, they hit her target instead."
    selfEffect: { condition: "vulnerability", when: "always", duration: "until-end-of-turn", modifier: -2 },
    ongoingEffect: { damage: "fixed:1", damageType: "A", perTurn: true, until: "removed" },
    gate: (snap) => ManeuverRegistry.hasGateEffect(snap, "shiv") &&
      (snap.items?.some(i => i.type === "weapon" && i.system?.equipped) ?? false),
  });

  registry.register("curbstomp", {
    label: "Curbstomp",
    description: "An ugly way of rearranging someone's face — propping said face against a curb or hard surface and stomping down (R31). Requires a stunned or immobilized target, plus one turn to position. Inflicts lethal damage and may inflict lasting injuries (broken teeth, shattered jaw) at ST discretion. Brawl 3+.",
    group: "dirty-fighting",
    actionIds: ["attack-cqc"],
    pool: (a, ab) => (a.strength ?? 0) + (ab.brawl ?? 0),
    poolAbilities: ["strength", "brawl"],
    difficulty: 6,
    damagePool: (a) => (a.strength ?? 0) + 2,
    damageType: "L",
    twoAction: true,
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
    poolAbilities: ["strength", "brawl"],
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
    poolAbilities: [],
    difficulty: 0,
    damagePool: () => 0,
    damageType: "B",
    gate: (snap) => ManeuverRegistry.hasGateEffect(snap, "release-grapple"),
  });

  // --- Preparation Maneuvers (STORY-085) ---

  // Plain weapon swing — always available with a melee weapon, whatever the Melee rating
  // (the other weapon maneuvers need Melee 3+). isStandardAttack: declared with no overrides,
  // so AttackMeleeAction computes it: Dex + Melee vs the weapon's difficulty (+1 untrained),
  // damage Strength + weapon.
  registry.register("melee-strike", {
    label: "Strike",
    description: "A plain attack with your equipped melee weapon: Dexterity + Melee against the weapon's difficulty (+1 if you have no Melee dots). Damage: Strength + the weapon's bonus.",
    group: "general-h2h",
    actionIds: ["attack-melee"],
    isStandardAttack: true,
    pool: (a, ab, snap) => AttackMeleeAction.buildAttackContext(snap ?? {}, {}).pool,
    poolAbilities: ["dexterity", "melee"],
    difficulty: (ctx, snap) => AttackMeleeAction.buildAttackContext(snap ?? {}, {}).difficulty,
    damagePool: (a, ab, ctx) => ctx.weaponDamage ?? 0,
    damageType: (ctx) => ctx.weaponDamageType ?? "L",
  });

  // Plain shot — the picker's default for ranged attacks (so Aim can be offered beside it).
  // isStandardAttack: the palette declares it with NO overrides; AttackRangedAction computes
  // pool, range, fire mode and damage exactly as a ranged attack without a maneuver.
  registry.register("ranged-fire", {
    label: "Fire",
    description: "A normal ranged attack with your equipped weapon. Fire mode and range apply as usual; an Aim bonus is spent on this shot.",
    group: "general-h2h",
    actionIds: ["attack-ranged"],
    isStandardAttack: true,
    pool: (a, ab, snap, ctx) => AttackRangedAction.buildAttackContext(snap ?? {}, { weaponKey: ctx?.weaponKey ?? null }).pool,
    poolAbilities: ["dexterity", "firearms", "athletics"],
    difficulty: (ctx, snap) => AttackRangedAction.buildAttackContext(snap ?? {}, { weaponKey: ctx?.weaponKey ?? null }).difficulty,
    damagePool: () => 0,
    damageType: "L",
  });

  // M20 firing maneuvers (R13, A12): a plain shot fired as a burst, full auto or strafe. They
  // declare like "Fire" (no overrides) plus their fire mode; AttackRangedAction adds the dice and
  // difficulty. Shown whenever the chosen ranged weapon is a gun; greyed out with the reason
  // when the gun can't do it right now (context.fireModeReasons, from the palette).
  const firing = (id, label, fireMode, bonusDice, plusDiff, description) => registry.register(id, {
    label, description, fireMode,
    group: "general-h2h",
    actionIds: ["attack-ranged"],
    isStandardAttack: true,
    gate: (snap, ctx) => ctx.isGun === true,
    unavailable: (snap, ctx) => ctx.fireModeReasons?.[fireMode] ?? null,
    pool: (a, ab, snap, ctx) => AttackRangedAction.buildAttackContext(snap ?? {}, { weaponKey: ctx?.weaponKey ?? null }).pool + bonusDice,
    poolAbilities: ["dexterity", "firearms"],
    difficulty: (ctx, snap) => AttackRangedAction.buildAttackContext(snap ?? {}, { weaponKey: ctx?.weaponKey ?? null }).difficulty + plusDiff,
    damagePool: () => 0,
    damageType: "L",
  });
  firing("ranged-burst", "3-Round Burst", "burst", 3, 1,
    "Three rounds at one target: +3 dice, +1 difficulty. Needs RAT 3+ and 3 rounds loaded. (R13)");
  firing("ranged-autofire", "Full Auto", "autofire", 10, 2,
    "Empty the clip at one target: +10 dice, +2 difficulty. Needs AUTO and at least half a clip. (R13)");
  firing("ranged-strafe", "Strafing", "strafe", 10, 2,
    "Full auto sprayed across several targets (hold Shift to target two or more tokens): +10 dice, +2 difficulty, one roll, the successes are split between the targets. Empties the clip.");

  registry.register("aim", {
    label: "Aim",
    description: "Aim at target: the whole turn — no other action or defense. +1 die per turn (max Perception). Bonus consumed on next ranged attack. (R16)",
    group: "general-h2h",
    actionIds: ["attack-ranged"],
    pool: () => 0,
    poolAbilities: [],
    difficulty: 0,
    damagePool: () => 0,
    damageType: "B",
    appliesEffectToSelf: "aiming",
    isPreparation: true, // No roll — auto-succeeds, bypasses CombatResolver
    fullTurn: true,      // M20: the aiming character stays still — the whole turn, nothing else
  });

  registry.register("reading-opponent", {
    label: "Reading Opponent",
    description: "Study opponent. Resisted Per+Combat vs Wits+Combat. +1 die/success to next action vs target. (R30)",
    group: "general-h2h",
    actionIds: ["attack-cqc", "attack-melee"],
    pool: (a, ab) => (a.perception ?? 0) + Math.max(ab.brawl ?? 0, ab.melee ?? 0, ab["martial arts"] ?? ab.martialarts ?? 0, ab.do ?? 0),
    poolAbilities: ["perception", "brawl", "melee", "martial arts", "do"],
    difficulty: 6,
    damagePool: () => 0,
    damageType: "B",
    appliesEffectToSelf: "readingOpponent",
  });
}
