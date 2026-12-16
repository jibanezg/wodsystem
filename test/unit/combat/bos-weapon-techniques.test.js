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
    const avail = main().getAvailable("attack-ranged", s, { stuntsEnabled: true }).map((d) => d.id);
    expect(avail).toContain("spinning-bloodbath-ranged");
    expect(main().compute("spinning-bloodbath-ranged", s, {}).pool).toBe(6);
  });

  it("Lightning Parry: difficulty 6 +1 per attacker past the first; needs a weapon technique prerequisite", () => {
    const s = snap({ abilities: { melee: 3 } });
    expect(stunts().compute("lightning-parry", s, { numOpponents: 3 }).difficulty).toBe(8);
    expect(stunts().getAvailable("attack-melee", snap({ abilities: { melee: 2 } }), { stuntsEnabled: true }).map((d) => d.id)).not.toContain("lightning-parry");
  });

  it("Stillness Strike: Wits + Awareness (Meditation if higher); needs 3+ in MA/Fencing/Kenjutsu/Do and Willpower 5+", () => {
    const ok = snap({ abilities: { do: 3, awareness: 1, meditation: 3 }, willpower: 5 });
    expect(stunts().compute("stillness-strike", ok, {}).pool).toBe(6);
    const ids = (s) => stunts().getAvailable("attack-melee", s, { stuntsEnabled: true }).map((d) => d.id);
    expect(ids(ok)).toContain("stillness-strike");
    expect(ids(snap({ abilities: { do: 3 }, willpower: 4 }))).not.toContain("stillness-strike");
  });
});
