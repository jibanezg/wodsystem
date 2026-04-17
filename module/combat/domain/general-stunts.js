/**
 * General Stunts registration (R41).
 * Cinematic feats gated by WodSettings.stuntsEnabled.
 *
 * STORY-042: All for One, Alone in a Crowd, Hero Landing, Jackie Chan,
 * Parkour Master, Pulling the Wool, Surfing the Wave.
 */

/**
 * Register all general stunts.
 * @param {ManeuverRegistry} registry
 */
export function registerGeneralStunts(registry) {
  const stuntsGate = (snap, ctx) => ctx.stuntsEnabled === true;

  registry.register("all-for-one", {
    label: "All for One",
    group: "general-stunts",
    actionIds: ["attack-cqc", "attack-melee"],
    gate: (snap, ctx) => stuntsGate(snap, ctx)
      && (snap.system?.abilities?.awareness ?? 0) >= 1,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.awareness ?? 0),
    difficulty: 8,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["coordinated-group"],
  });

  registry.register("alone-in-a-crowd", {
    label: "Alone in a Crowd",
    group: "general-stunts",
    actionIds: ["attack-cqc", "attack-melee"],
    gate: stuntsGate,
    pool: (a, ab) => (a.manipulation ?? 0) + (ab.intimidation ?? 0),
    difficulty: 8,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["crowd-control"],
  });

  registry.register("hero-landing", {
    label: "Hero Landing",
    group: "general-stunts",
    actionIds: ["attack-cqc", "attack-melee"],
    gate: (snap, ctx) => stuntsGate(snap, ctx)
      && Math.max(snap.system?.abilities?.athletics ?? 0, snap.system?.abilities?.acrobatics ?? 0) >= 3,
    pool: (a, ab) => (a.charisma ?? 0) + Math.max(ab.athletics ?? 0, ab.acrobatics ?? 0),
    difficulty: 8,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["safe-landing", "auto-initiative-on-5"],
  });

  registry.register("jackie-chan", {
    label: "Jackie Chan",
    group: "general-stunts",
    actionIds: ["attack-cqc"],
    gate: (snap, ctx) => {
      if (!stuntsGate(snap, ctx)) return false;
      const ab = snap.system?.abilities ?? {};
      return Math.max(ab.acrobatics ?? 0, ab.athletics ?? 0, ab.brawl ?? 0, ab.do ?? 0, ab.martialArts ?? 0) >= 3;
    },
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.expression ?? 0),
    difficulty: 8,
    damagePool: () => 0, // 1B per success auto-applied to all in radius
    damageType: "B",
    specialEffects: ["aoe-stun", "auto-damage-per-success"],
  });

  registry.register("parkour-master", {
    label: "Parkour Master",
    group: "general-stunts",
    actionIds: ["attack-cqc", "attack-melee"],
    gate: (snap, ctx) => stuntsGate(snap, ctx)
      && Math.max(snap.system?.abilities?.athletics ?? 0, snap.system?.abilities?.acrobatics ?? 0) >= 3,
    pool: (a, ab) => (a.dexterity ?? 0) + Math.max(ab.athletics ?? 0, ab.acrobatics ?? 0),
    difficulty: 7,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["terrain-navigation"],
  });

  registry.register("pulling-the-wool", {
    label: "Pulling the Wool",
    group: "general-stunts",
    actionIds: ["attack-cqc"],
    gate: stuntsGate,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.subterfuge ?? 0),
    difficulty: 7,
    damagePool: () => 0,
    damageType: "B",
    twoAction: true,
    specialEffects: ["disrobe", "stun-on-hit"],
  });

  registry.register("surfing-the-wave", {
    label: "Surfing the Wave",
    group: "general-stunts",
    actionIds: ["attack-cqc", "attack-melee"],
    gate: stuntsGate,
    pool: (a, ab) => (a.stamina ?? 0) + (ab.athletics ?? 0),
    difficulty: 9,
    damagePool: () => 0, // 1B per success auto-applied, soakable
    damageType: "B",
    specialEffects: ["ride-explosion"],
  });

  // --- R41 Advanced Weapon/Combat Stunts ---
  registry.register("stillness-strike", {
    label: "Stillness Strike",
    description: "Zen trance (1 action). Auto-deflect first ranged attack. Melee attacker triggers counter-strike. MA/Do 3+ & Willpower 5+.",
    group: "general-stunts",
    actionIds: ["attack-cqc", "attack-melee"],
    gate: (snap, ctx) => ctx.stuntsEnabled === true
      && Math.max(snap.system?.abilities?.["martial arts"] ?? snap.system?.abilities?.martialarts ?? 0, snap.system?.abilities?.do ?? 0) >= 3
      && (snap.system?.attributes?.willpower?.permanent ?? snap.system?.attributes?.willpower ?? 0) >= 5,
    pool: (a, ab) => (a.wits ?? 0) + Math.max(ab["martial arts"] ?? ab.martialarts ?? 0, ab.do ?? 0),
    difficulty: 6,
    damagePool: (a) => (a.strength ?? 0) + 2,
    damageType: "L",
    twoAction: true,
    specialEffects: ["stillness-trance", "auto-deflect-ranged", "counter-on-melee"],
  });

  registry.register("lightning-parry", {
    label: "Lightning Parry",
    description: "Parry all incoming attacks this turn. 5+ successes breaks attackers' weapons. No other actions. Dex 3+ & weapon Ability 3+.",
    group: "general-stunts",
    actionIds: ["attack-melee"],
    gate: (snap, ctx) => ctx.stuntsEnabled === true
      && (snap.system?.attributes?.dexterity ?? 0) >= 3
      && (snap.system?.abilities?.melee ?? 0) >= 3,
    pool: (a, ab) => (a.dexterity ?? 0) + (ab.melee ?? 0),
    difficulty: 6,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["parry-all", "break-weapons-on-5-successes"],
  });
}
