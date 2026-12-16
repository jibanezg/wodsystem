/**
 * Book of Secrets corrections to the advanced weapon techniques (BoS pp.106–110).
 */
import { describe, it, expect } from 'vitest';
import { ManeuverRegistry, registerManeuvers } from '../../../module/combat/domain/maneuver-registry.js';
import { registerGeneralStunts } from '../../../module/combat/domain/general-stunts.js';
import { weaponAbilityDots } from '../../../module/combat/domain/maneuver-gates.js';

const snap = ({ abilities = {}, specialties = {}, attributes = {}, willpower } = {}) => ({
  system: {
    attributes: { dexterity: 3, manipulation: 2, wits: 3, strength: 2, ...attributes },
    abilities, specialties,
    ...(willpower != null ? { miscellaneous: { willpower: { permanent: willpower } } } : {}),
    health: { derived: { currentPenalty: 0 } },
  },
  capabilities: {}, effects: [], items: [],
});
const main = () => { const r = new ManeuverRegistry(); registerManeuvers(r); return r; };
const stunts = () => { const r = new ManeuverRegistry(); registerGeneralStunts(r); return r; };
const WEAPON = { weaponDifficulty: 6, weaponDamage: 2 };

describe("(Ability) = Melee, Martial Arts with a weapon specialty, or Fencing/Kenjutsu (BoS p.106)", () => {
  it("uses the best qualifying Ability; Martial Arts only counts with a weapon specialty", () => {
    expect(weaponAbilityDots(snap({ abilities: { melee: 1, "martial arts": 4 } }))).toBe(1);
    expect(weaponAbilityDots(snap({ abilities: { melee: 1, "martial arts": 4 }, specialties: { "martial arts": ["Weapon Forms"] } }))).toBe(4);
    expect(weaponAbilityDots(snap({ abilities: { melee: 2, fencing: 3 } }))).toBe(3);
  });

  it("a fencer rolls Dexterity + Fencing for a Thrust, and Manipulation + Fencing for the Feint's fake-out", () => {
    const s = snap({ abilities: { fencing: 3 } });
    expect(main().compute("thrust", s, WEAPON).pool).toBe(6);
    expect(main().compute("feint", s, { ...WEAPON, declaredActions: 2 }).pool).toBe(5);
  });
});

describe("individual techniques", () => {
  it("Bind: difficulty 6 after any successful enticement, 8 otherwise", () => {
    const s = snap({ abilities: { melee: 3 } });
    expect(main().compute("bind", s, WEAPON).difficulty).toBe(8);
    expect(main().compute("bind", s, { ...WEAPON, enticed: true }).difficulty).toBe(6);
  });

  it("Shiv: others get −2 to hit the shiv-wielder", () => {
    expect(main().compute("shiv", snap({ abilities: { melee: 3 } }), WEAPON).selfEffect).toMatchObject({ condition: "vulnerability", modifier: -2 });
  });

  it("Spinning Bloodbath works with bows and firearms (its own ranged maneuver)", () => {
    const s = snap({ abilities: { firearms: 3 } });
    const gun = { stuntsEnabled: true, weaponCategory: "ranged-gun", isGun: true, rangedLoaded: 6 };
    const avail = main().getAvailable("attack-ranged", s, gun).map((d) => d.id);
    expect(avail).toContain("spinning-bloodbath-ranged");
    expect(main().compute("spinning-bloodbath-ranged", s, gun).pool).toBe(6);
    // a bow rolls Archery; no ranged weapon, no technique; an empty gun can't
    expect(main().compute("spinning-bloodbath-ranged", snap({ abilities: { firearms: 3, archery: 1 } }), { ...gun, weaponCategory: "ranged-bow", isGun: false }).pool).toBe(4);
    expect(main().getAvailable("attack-ranged", s, { stuntsEnabled: true }).map((d) => d.id)).not.toContain("spinning-bloodbath-ranged");
    expect(main().compute("spinning-bloodbath-ranged", s, { ...gun, rangedLoaded: 0 }).unavailable).toMatch(/ammunition/);
  });

  it("Lightning Parry: difficulty 6 +1 per attacker past the first; needs a weapon technique prerequisite", () => {
    const s = snap({ abilities: { melee: 3 } });
    expect(stunts().compute("lightning-parry", s, { numOpponents: 3 }).difficulty).toBe(8);
    expect(stunts().getAvailable("attack-melee", snap({ abilities: { melee: 2 } }), { stuntsEnabled: true }).map((d) => d.id)).not.toContain("lightning-parry");
  });

  it("Stillness Strike: Wits + Awareness (Meditation if higher); needs 3+ in MA/Fencing/Kenjutsu/Do and Willpower 5+", () => {
    const ok = snap({ abilities: { do: 3, awareness: 1, meditation: 3 }, willpower: 5 });
    expect(stunts().compute("stillness-strike", ok, {}).pool).toBe(6);
    expect(stunts().compute("stillness-strike", ok, {}).poolAbilities).toEqual(["wits", "meditation"]); // the one rolled
    const ids = (s) => stunts().getAvailable("attack-melee", s, { stuntsEnabled: true, weaponDifficulty: 6 }).map((d) => d.id);
    expect(ids(ok)).toContain("stillness-strike");
    expect(ids(snap({ abilities: { do: 3 }, willpower: 4 }))).not.toContain("stillness-strike");
  });
});

describe("Code review Group 3 (2026-12-16)", () => {
  it("(Ability) fits the weapon: Fencing / Kenjutsu only with a blade; Martial Arts needs a specialty for this weapon", () => {
    const fencer = snap({ abilities: { melee: 1, fencing: 4 } });
    expect(weaponAbilityDots(fencer, { weaponCategory: "melee-blade" })).toBe(4);
    expect(weaponAbilityDots(fencer, { weaponCategory: "melee-club" })).toBe(1);
    const staff = snap({ abilities: { "martial arts": 4 }, specialties: { "martial arts": ["Staves"] } });
    expect(weaponAbilityDots(staff, { weaponCategory: "melee-club" })).toBe(4);
    expect(weaponAbilityDots(staff, { weaponCategory: "melee-blade" })).toBe(0);
    expect(weaponAbilityDots(snap({ abilities: { "martial arts": 4 }, specialties: { "martial arts": ["Weaponless Defense"] } }))).toBe(0);
    expect(weaponAbilityDots(snap({ abilities: { "martial arts": 4 }, specialties: { "martial arts": ["Weapon Forms"] } }), { weaponCategory: "melee-whip" })).toBe(4);
  });

  it("a sword art written with a style or stray spaces still counts", () => {
    expect(weaponAbilityDots(snap({ abilities: { "fencing (rapier)": 3 } }))).toBe(3);
    expect(main().getAvailable("attack-melee", snap({ abilities: { "kenjutsu ": 2 } }), WEAPON).map((d) => d.id)).toContain("thrust");
  });

  it("the specialty looked up is the Ability rolled", () => {
    const s = snap({ abilities: { melee: 2, fencing: 4 } });
    expect(main().compute("thrust", s, WEAPON).poolAbilities).toEqual(["dexterity", "fencing"]);
  });

  it("damage type is the weapon's (a club's Slash is bashing); bleeding stays lethal", () => {
    const c = main().compute("slash", snap({ abilities: { melee: 3 } }), { ...WEAPON, weaponDamageType: "B" });
    expect(c.damageType).toBe("B");
    expect(main().compute("thrust", snap({ abilities: { melee: 3 } }), WEAPON).ongoingEffect.damageType).toBe("L");
  });

  it("Feint's strike is difficulty 6 — no reduction for the fake-out", () => {
    expect(main().compute("feint", snap({ abilities: { melee: 3 } }), { ...WEAPON, declaredActions: 2 }).secondPhase).not.toHaveProperty("diffReduction");
  });

  it("Lash at range: a loaded bow or gun, Dexterity + its skill, difficulty 8, the weapon's damage", () => {
    const s = snap({ abilities: { firearms: 2 } });
    const gun = { weaponCategory: "ranged-gun", isGun: true, rangedLoaded: 3, weaponDamage: 4, weaponDamageType: "L" };
    expect(main().getAvailable("attack-ranged", s, gun).map((d) => d.id)).toContain("lash-ranged");
    expect(main().compute("lash-ranged", s, gun)).toMatchObject({ pool: 5, difficulty: 8, damagePool: 4 });
    expect(main().getAvailable("attack-ranged", s, { weaponCategory: "ranged-thrown" }).map((d) => d.id)).not.toContain("lash-ranged");
  });

  it("Shiv in close combat uses the blade's damage, not a gun's", () => {
    const c = main().compute("shiv", snap({ abilities: { melee: 3 } }), { meleeWeaponDamage: 3, weaponDamage: 9 });
    expect(c.damagePool).toBe(4);
  });

  it("Lightning Parry counts its own attackers — flagged so the general multiple-opponents penalty doesn't add again", () => {
    const c = stunts().compute("lightning-parry", snap({ abilities: { melee: 3 } }), { ...WEAPON, numOpponents: 3 });
    expect(c).toMatchObject({ difficulty: 8, ownOpponentPenalty: true });
  });

  it("Spinning Bloodbath (melee) needs a weapon in hand", () => {
    const s = snap({ abilities: { melee: 3 } });
    expect(main().getAvailable("attack-melee", s, { stuntsEnabled: true }).map((d) => d.id)).not.toContain("spinning-bloodbath");
    expect(main().getAvailable("attack-melee", s, { stuntsEnabled: true, ...WEAPON }).map((d) => d.id)).toContain("spinning-bloodbath");
  });

  it("Stillness Strike reads a Spirit's Willpower { current, maximum }", () => {
    const s = snap({ abilities: { do: 3 } });
    s.system.willpower = { current: 6, maximum: 6 };
    expect(stunts().getAvailable("attack-melee", s, { stuntsEnabled: true, ...WEAPON }).map((d) => d.id)).toContain("stillness-strike");
  });
});
