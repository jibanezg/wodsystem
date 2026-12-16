import { ManeuverRegistry } from '../../../module/combat/domain/maneuver-registry.js';
import { registerGeneralStunts } from '../../../module/combat/domain/general-stunts.js';

function makeRegistry() {
  const r = new ManeuverRegistry();
  registerGeneralStunts(r);
  return r;
}

function makeSnapshot(overrides = {}) {
  return {
    system: {
      attributes: {
        dexterity: 3, strength: 2, stamina: 3, manipulation: 2, charisma: 3, wits: 3,
      },
      abilities: {
        awareness: overrides.awareness ?? 1,
        athletics: overrides.athletics ?? 2,
        acrobatics: overrides.acrobatics ?? 0,
        brawl: overrides.brawl ?? 2,
        expression: overrides.expression ?? 1,
        intimidation: overrides.intimidation ?? 1,
        subterfuge: overrides.subterfuge ?? 1,
        melee: overrides.melee ?? 3,
        do: overrides.do ?? 0,
        "martial arts": overrides.martialArts ?? 0,
      },
      health: { derived: { currentPenalty: 0 } },
    },
    capabilities: {},
  };
}

describe('General Stunts', () => {
  let reg;
  beforeEach(() => { reg = makeRegistry(); });

  it('registers 9 general stunts (7 base + stillness-strike + lightning-parry)', () => {
    expect(reg.size).toBe(9);
  });

  describe('stuntsEnabled gate', () => {
    it('no stunts when stuntsEnabled = false', () => {
      const available = reg.getAvailable("attack-cqc", makeSnapshot(), { stuntsEnabled: false });
      expect(available).toHaveLength(0);
    });

    it('stunts appear when stuntsEnabled = true', () => {
      const available = reg.getAvailable("attack-cqc", makeSnapshot(), { stuntsEnabled: true });
      expect(available.length).toBeGreaterThan(0);
    });
  });

  describe('All for One', () => {
    it('requires Awareness 1+', () => {
      const noAware = reg.getAvailable("attack-cqc", makeSnapshot({ awareness: 0 }), { stuntsEnabled: true });
      expect(noAware.map(m => m.id)).not.toContain("all-for-one");

      const withAware = reg.getAvailable("attack-cqc", makeSnapshot({ awareness: 1 }), { stuntsEnabled: true });
      expect(withAware.map(m => m.id)).toContain("all-for-one");
    });

    it('pool = Dex + Awareness, diff 8', () => {
      const config = reg.compute("all-for-one", makeSnapshot({ awareness: 2 }));
      expect(config.pool).toBe(5); // Dex 3 + Awareness 2
      expect(config.difficulty).toBe(8);
    });
  });

  describe('Hero Landing', () => {
    it('requires Athletics or Acrobatics 3+', () => {
      const low = reg.getAvailable("attack-cqc", makeSnapshot({ athletics: 2 }), { stuntsEnabled: true });
      expect(low.map(m => m.id)).not.toContain("hero-landing");

      const high = reg.getAvailable("attack-cqc", makeSnapshot({ athletics: 3 }), { stuntsEnabled: true });
      expect(high.map(m => m.id)).toContain("hero-landing");

      const acro = reg.getAvailable("attack-cqc", makeSnapshot({ acrobatics: 3 }), { stuntsEnabled: true });
      expect(acro.map(m => m.id)).toContain("hero-landing");
    });
  });

  describe('Jackie Chan', () => {
    it('requires any combat skill 3+ (Brawl, Athletics, Acrobatics, Do, MA)', () => {
      const low = reg.getAvailable("attack-cqc", makeSnapshot({ brawl: 2 }), { stuntsEnabled: true });
      expect(low.map(m => m.id)).not.toContain("jackie-chan");

      const brawl3 = reg.getAvailable("attack-cqc", makeSnapshot({ brawl: 3 }), { stuntsEnabled: true });
      expect(brawl3.map(m => m.id)).toContain("jackie-chan");
    });

    it('pool = Dex + Expression', () => {
      const config = reg.compute("jackie-chan", makeSnapshot({ expression: 2 }));
      expect(config.pool).toBe(5); // Dex 3 + Expression 2
    });
  });

  describe('Pulling the Wool', () => {
    it('is a two-action stunt', () => {
      const config = reg.compute("pulling-the-wool", makeSnapshot());
      expect(config.twoAction).toBe(true);
    });
  });

  describe('Surfing the Wave', () => {
    it('pool = Stamina + Athletics, diff 9', () => {
      const config = reg.compute("surfing-the-wave", makeSnapshot({ athletics: 3 }));
      expect(config.pool).toBe(6); // Stamina 3 + Athletics 3
      expect(config.difficulty).toBe(9);
    });
  });

  describe('Stillness Strike (R41)', () => {
    it('requires MA/Do 3+ AND Willpower 5+ AND stuntsEnabled', () => {
      const noSkill = reg.getAvailable("attack-cqc", makeSnapshot({ do: 2 }), { stuntsEnabled: true });
      expect(noSkill.map(m => m.id)).not.toContain("stillness-strike");

      const noStunts = reg.getAvailable("attack-cqc", makeSnapshot({ do: 3 }), { stuntsEnabled: false });
      expect(noStunts.map(m => m.id)).not.toContain("stillness-strike");
    });

    it('appears when all gates met (Do 3+ & Willpower 5+), with a weapon in hand — a hand-to-hand weapon technique (BoS p.110)', () => {
      const snap = makeSnapshot({ do: 3 });
      snap.system.attributes.willpower = 5;
      const available = reg.getAvailable("attack-melee", snap, { stuntsEnabled: true, weaponDifficulty: 6 });
      expect(available.map(m => m.id)).toContain("stillness-strike");
      expect(reg.getAvailable("attack-melee", snap, { stuntsEnabled: true }).map(m => m.id)).not.toContain("stillness-strike");
      expect(reg.getAvailable("attack-cqc", snap, { stuntsEnabled: true, weaponDifficulty: 6 }).map(m => m.id)).not.toContain("stillness-strike");
    });
  });

  describe('Lightning Parry (R41)', () => {
    it('requires the weapon-technique prerequisite (Melee 3+ here), a weapon in hand, and stuntsEnabled', () => {
      const available = reg.getAvailable("attack-melee", makeSnapshot(), { stuntsEnabled: true, weaponDifficulty: 6 });
      expect(available.map(m => m.id)).toContain("lightning-parry");
      expect(reg.getAvailable("attack-melee", makeSnapshot(), { stuntsEnabled: true }).map(m => m.id)).not.toContain("lightning-parry");
    });

    it('excluded when stunts disabled', () => {
      const available = reg.getAvailable("attack-melee", makeSnapshot(), { stuntsEnabled: false });
      expect(available.map(m => m.id)).not.toContain("lightning-parry");
    });

    it('pool = Dex + Melee, diff 6', () => {
      const config = reg.compute("lightning-parry", makeSnapshot());
      expect(config.pool).toBe(6); // Dex 3 + Melee 3 (default in snapshot)
      expect(config.difficulty).toBe(6);
    });
  });
});
