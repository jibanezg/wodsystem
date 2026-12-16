/**
 * General Stunts registration (R41).
 * Cinematic feats gated by WodSettings.stuntsEnabled.
 *
 * STORY-042: All for One, Alone in a Crowd, Hero Landing, Jackie Chan,
 * Parkour Master, Pulling the Wool, Surfing the Wave.
 */
import { weaponAbility, weaponAbilityDots, anyOfGates, melee3Gate, maWeaponFormsGate, fencingOrKenjutsuGate } from "./maneuver-gates.js";

// BoS p.106: the weapon techniques need Melee 3+, Martial Arts with a weapon specialty, or Fencing/Kenjutsu —
// and a weapon in hand (ctx.weaponDifficulty is set when one is equipped)
const weaponPaths = anyOfGates(melee3Gate(), maWeaponFormsGate(), fencingOrKenjutsuGate());
const weaponTechniqueGate = (snap, ctx) => ctx?.weaponDifficulty != null && weaponPaths(snap, ctx);
// Willpower rating, wherever the template keeps it (Spirits: willpower { current, maximum })
const willpowerRating = (snap) => {
  const w = snap.system?.miscellaneous?.willpower ?? snap.system?.willpower ?? snap.system?.attributes?.willpower;
  return Number(typeof w === "object" && w ? (w.permanent ?? w.maximum ?? w.current) : w) || 0;
};
const sword = (snap, name) => Object.entries(snap.system?.abilities ?? {})
  .filter(([k]) => String(k).trim().toLowerCase().startsWith(name)).reduce((m, [, v]) => Math.max(m, Number(v) || 0), 0);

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
    description: "Zen trance, then a strike (BoS p.109–110). Needs 3+ in Martial Arts, Fencing/Kenjutsu or Do, and Willpower 5+. Entering the trance takes 1 action; she can stay still one hour per Willpower point and still answer any attack. Wits + Awareness (Meditation if higher), diff 6. A close attacker receives the strike; the first long-range attack is deflected automatically. Each success adds one automatic success to the weapon's damage, plus one per dot of the opponent's Willpower below 5 (no usual success bonus). Failure: misses. Botch: the bonus damage hits her instead. After a failure or botch the opponent gets -2 on his next attack against her.",
    group: "general-stunts",
    actionIds: ["attack-melee"], // BoS p.110: a hand-to-hand weapon technique
    gate: (snap, ctx) => ctx.stuntsEnabled === true
      && ctx?.weaponDifficulty != null
      && Math.max(Number(snap.system?.abilities?.["martial arts"] ?? snap.system?.abilities?.martialarts) || 0, sword(snap, "fencing"),
        sword(snap, "kenjutsu"), Number(snap.system?.abilities?.do) || 0) >= 3
      && willpowerRating(snap) >= 5,
    pool: (a, ab) => (a.wits ?? 0) + Math.max(ab.awareness ?? 0, ab.meditation ?? 0),
    // the one rolled (Meditation if higher), for its specialty
    poolAbilities: (snap) => ["wits", (Number(snap.system?.abilities?.meditation) || 0) > (Number(snap.system?.abilities?.awareness) || 0) ? "meditation" : "awareness"],
    difficulty: 6,
    damagePool: (a, ab, ctx) => ctx?.weaponDamage ?? 0,
    damageType: (ctx) => ctx?.weaponDamageType ?? "L",
    twoAction: true,
    specialEffects: ["stillness-trance", "auto-deflect-ranged", "counter-on-melee"],
  });

  registry.register("lightning-parry", {
    label: "Lightning Parry",
    description: "Parries a host of attackers at once (BoS p.108). Dexterity + Ability, diff 6 +1 for each attacker beyond the first. Deflects one incoming attack per success. 5+ successes also break the attackers' weapons; they must roll Willpower (diff 7) or back away in fear. Without extra actions she can do nothing else this turn. Should work only against mooks; realistically hand-to-hand only, though martial-arts movies use it against missiles all the time.",
    group: "general-stunts",
    actionIds: ["attack-melee"],
    gate: (snap, ctx) => ctx.stuntsEnabled === true && weaponTechniqueGate(snap, ctx),
    pool: (a, ab, snap, ctx) => (a.dexterity ?? 0) + weaponAbilityDots(snap, ctx),
    poolAbilities: (snap, ctx) => ["dexterity", weaponAbility(snap, ctx).key],
    // its own count of attackers ("+2 for three attackers, +3 for four … and so on") — the general
    // multiple-opponents penalty (R10) doesn't come on top (ownOpponentPenalty)
    difficulty: (ctx) => 6 + Math.max(0, (Number(ctx?.numOpponents) || 1) - 1),
    ownOpponentPenalty: true,
    damagePool: () => 0,
    damageType: "B",
    specialEffects: ["parry-one-per-success", "break-weapons-on-5-successes"],
  });
}
