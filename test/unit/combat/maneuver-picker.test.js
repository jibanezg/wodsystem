import { ManeuverRegistry, registerManeuvers } from '../../../module/combat/domain/maneuver-registry.js';
import { WodManeuverPickerDialog } from '../../../module/combat/ui/wod-maneuver-picker-dialog.js';

function makeRegistry() {
  const r = new ManeuverRegistry();
  registerManeuvers(r);
  return r;
}

function makeSnapshot(overrides = {}) {
  return {
    system: {
      attributes: { dexterity: 3, strength: 3, wits: 3, stamina: 2, manipulation: 2, willpower: overrides.willpower ?? 3 },
      abilities: { brawl: overrides.brawl ?? 2, melee: overrides.melee ?? 3, athletics: 2, do: overrides.do ?? 0, "martial arts": overrides.ma ?? 0 },
      health: { derived: { currentPenalty: overrides.penalty ?? 0 } },
    },
    capabilities: {},
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ManeuverRegistry', () => {

  describe('registerManeuvers()', () => {
    it('registers all standard maneuvers', () => {
      const reg = makeRegistry();
      expect(reg.size).toBeGreaterThanOrEqual(14); // punch, kick, clinch, tackle, sweep, disarm, haymaker, low-blow, head-butt, body-slam, thrust, feint, great-blow, riposte, knockout-blow, spinning-bloodbath
    });
  });

  describe('getAvailable() — attack-cqc', () => {
    it('always includes general H2H (punch, kick, grapple, tackle, sweep, disarm-bare)', () => {
      const reg = makeRegistry();
      const available = reg.getAvailable("attack-cqc", makeSnapshot());
      const ids = available.map(m => m.id);
      expect(ids).toContain("punch");
      expect(ids).toContain("kick");
      expect(ids).toContain("grapple");
      expect(ids).toContain("tackle");
      expect(ids).toContain("sweep");
      expect(ids).toContain("disarm-bare");
    });

    it('excludes hold and clinch when not grappling', () => {
      const reg = makeRegistry();
      const available = reg.getAvailable("attack-cqc", makeSnapshot());
      const ids = available.map(m => m.id);
      expect(ids).not.toContain("hold");
      expect(ids).not.toContain("clinch");
    });

    it('includes hold and clinch when Grappled gate effect active (STORY-079)', () => {
      const reg = makeRegistry();
      const snap = makeSnapshot();
      snap.effects = [{ flags: { wodsystem: { role: "gate", gatesManeuvers: ["hold", "clinch"] } } }];
      const available = reg.getAvailable("attack-cqc", snap);
      const ids = available.map(m => m.id);
      expect(ids).toContain("hold");
      expect(ids).toContain("clinch");
    });

    it('includes dirty fighting when Brawl 3+', () => {
      const reg = makeRegistry();
      const available = reg.getAvailable("attack-cqc", makeSnapshot({ brawl: 3 }));
      const ids = available.map(m => m.id);
      expect(ids).toContain("haymaker");
      expect(ids).toContain("low-blow");
      expect(ids).toContain("head-butt");
    });

    it('excludes dirty fighting when Brawl < 3', () => {
      const reg = makeRegistry();
      const available = reg.getAvailable("attack-cqc", makeSnapshot({ brawl: 2 }));
      const ids = available.map(m => m.id);
      expect(ids).not.toContain("haymaker");
      expect(ids).not.toContain("low-blow");
    });

    it('excludes body-slam when target not grappled', () => {
      const reg = makeRegistry();
      const available = reg.getAvailable("attack-cqc", makeSnapshot({ brawl: 3 }), { targetGrappled: false });
      expect(available.map(m => m.id)).not.toContain("body-slam");
    });

    it('includes body-slam when target grappled + Brawl 3+', () => {
      const reg = makeRegistry();
      const available = reg.getAvailable("attack-cqc", makeSnapshot({ brawl: 3 }), { targetGrappled: true });
      expect(available.map(m => m.id)).toContain("body-slam");
    });
  });

  describe('getAvailable() — attack-melee', () => {
    const weaponCtx = { weaponDifficulty: 6, weaponDamage: 4 };

    it('includes sweep and disarm-melee (cross-reference R40)', () => {
      const reg = makeRegistry();
      const available = reg.getAvailable("attack-melee", makeSnapshot());
      const ids = available.map(m => m.id);
      expect(ids).toContain("sweep");
      expect(ids).toContain("disarm-melee");
    });

    it('includes advanced weapon when Melee 3+ and weapon equipped', () => {
      const reg = makeRegistry();
      const available = reg.getAvailable("attack-melee", makeSnapshot({ melee: 3 }), weaponCtx);
      const ids = available.map(m => m.id);
      expect(ids).toContain("thrust");
      expect(ids).toContain("slash");
      expect(ids).toContain("bash");
      expect(ids).toContain("fleche");
    });

    it('excludes advanced weapon when no weapon equipped', () => {
      const reg = makeRegistry();
      const available = reg.getAvailable("attack-melee", makeSnapshot({ melee: 3 }));
      const ids = available.map(m => m.id);
      expect(ids).not.toContain("thrust");
      expect(ids).not.toContain("slash");
    });

    it('excludes advanced weapon when Melee < 3', () => {
      const reg = makeRegistry();
      const available = reg.getAvailable("attack-melee", makeSnapshot({ melee: 2 }), weaponCtx);
      const ids = available.map(m => m.id);
      expect(ids).not.toContain("thrust");
    });

    it('excludes feint when < 2 declared actions', () => {
      const reg = makeRegistry();
      const available = reg.getAvailable("attack-melee", makeSnapshot({ melee: 3 }), { ...weaponCtx, declaredActions: 1 });
      expect(available.map(m => m.id)).not.toContain("feint");
    });

    it('includes feint when 2+ declared actions + weapon', () => {
      const reg = makeRegistry();
      const available = reg.getAvailable("attack-melee", makeSnapshot({ melee: 3 }), { ...weaponCtx, declaredActions: 2 });
      expect(available.map(m => m.id)).toContain("feint");
    });

    it('includes riposte only when justParried + 2 actions + weapon', () => {
      const reg = makeRegistry();
      const noParry = reg.getAvailable("attack-melee", makeSnapshot({ melee: 3 }), { ...weaponCtx, declaredActions: 2, justParried: false });
      expect(noParry.map(m => m.id)).not.toContain("riposte");

      const withParry = reg.getAvailable("attack-melee", makeSnapshot({ melee: 3 }), { ...weaponCtx, declaredActions: 2, justParried: true });
      expect(withParry.map(m => m.id)).toContain("riposte");
    });

    it('excludes shiv when target not grappled', () => {
      const reg = makeRegistry();
      const available = reg.getAvailable("attack-melee", makeSnapshot({ melee: 3 }), weaponCtx);
      expect(available.map(m => m.id)).not.toContain("shiv");
    });

    it('includes shiv when Held gate effect + weapon (STORY-079)', () => {
      const reg = makeRegistry();
      const snap = makeSnapshot({ melee: 3 });
      snap.effects = [{ flags: { wodsystem: { role: "gate", gatesManeuvers: ["joint-lock", "shiv", "curbstomp", "escape-grapple", "release-grapple"] } } }];
      snap.items = [{ type: "weapon", system: { equipped: true } }];
      const available = reg.getAvailable("attack-cqc", snap);
      expect(available.map(m => m.id)).toContain("shiv");
    });
  });

  describe('getAvailable() — Do (R33)', () => {
    it('includes Do maneuvers when Do 2+', () => {
      const reg = makeRegistry();
      const available = reg.getAvailable("attack-cqc", makeSnapshot({ do: 2 }));
      const ids = available.map(m => m.id);
      expect(ids).toContain("arrow-cutting");
      expect(ids).toContain("hurricane-throw");
      // iron-shirt is passive (STORY 11-3) — not in picker
      expect(ids).not.toContain("iron-shirt");
      expect(ids).toContain("soft-fist");
      expect(ids).toContain("plum-blossom");
    });

    it('excludes Do maneuvers when Do < 2', () => {
      const reg = makeRegistry();
      const available = reg.getAvailable("attack-cqc", makeSnapshot({ do: 1 }));
      const ids = available.map(m => m.id);
      expect(ids).not.toContain("arrow-cutting");
      expect(ids).not.toContain("hurricane-throw");
    });

    it('excludes typhoon-kick when Do < 3', () => {
      const reg = makeRegistry();
      const available = reg.getAvailable("attack-cqc", makeSnapshot({ do: 2 }));
      expect(available.map(m => m.id)).not.toContain("typhoon-kick");
    });

    it('includes typhoon-kick when Do 3+', () => {
      const reg = makeRegistry();
      const available = reg.getAvailable("attack-cqc", makeSnapshot({ do: 3 }));
      expect(available.map(m => m.id)).toContain("typhoon-kick");
    });

    it('includes weapon-art for attack-melee when Do 2+, Melee 1+, and weapon equipped', () => {
      const reg = makeRegistry();
      const available = reg.getAvailable("attack-melee", makeSnapshot({ do: 2, melee: 1 }), { weaponDifficulty: 6 });
      expect(available.map(m => m.id)).toContain("weapon-art");
    });
  });

  describe('getAvailable() — stunts', () => {
    it('includes knockout-blow when stuntsEnabled', () => {
      const reg = makeRegistry();
      const available = reg.getAvailable("attack-cqc", makeSnapshot(), { stuntsEnabled: true });
      expect(available.map(m => m.id)).toContain("knockout-blow");
    });

    it('excludes knockout-blow when stunts disabled', () => {
      const reg = makeRegistry();
      const available = reg.getAvailable("attack-cqc", makeSnapshot(), { stuntsEnabled: false });
      expect(available.map(m => m.id)).not.toContain("knockout-blow");
    });
  });

  describe('compute()', () => {
    it('computes punch pool and damage', () => {
      const reg = makeRegistry();
      const config = reg.compute("punch", makeSnapshot());
      expect(config.maneuverId).toBe("punch");
      expect(config.pool).toBe(5); // Dex 3 + Brawl 2
      expect(config.difficulty).toBe(6);
      expect(config.damagePool).toBe(3); // Strength
      expect(config.damageType).toBe("B");
    });

    it('computes kick with +1 damage and diff 7', () => {
      const reg = makeRegistry();
      const config = reg.compute("kick", makeSnapshot());
      expect(config.pool).toBe(5);
      expect(config.difficulty).toBe(7);
      expect(config.damagePool).toBe(4); // Strength + 1
    });

    it('returns the base pool and reports the wound penalty separately (applied once, at roll time)', () => {
      const reg = makeRegistry();
      const config = reg.compute("punch", makeSnapshot({ penalty: -2 }));
      expect(config.pool).toBe(5);
      expect(config.woundPenalty).toBe(-2);
    });

    it('the picker shows the dice actually rolled, clamped at 0', () => {
      const reg = makeRegistry();
      const snap = makeSnapshot({ penalty: -10 });
      const data = WodManeuverPickerDialog.buildDialogData({ name: "A", getFlag: () => null }, "attack-cqc", reg, snap, {});
      const punch = data.rows.find(r => r.id === "punch");
      expect(punch.pool).toBe(0);
      const hurt = WodManeuverPickerDialog.buildDialogData({ name: "A", getFlag: () => null }, "attack-cqc", reg, makeSnapshot({ penalty: -2 }), {});
      expect(hurt.rows.find(r => r.id === "punch").pool).toBe(3);
    });

    it('returns null for unknown maneuver', () => {
      const reg = makeRegistry();
      expect(reg.compute("nonexistent", makeSnapshot())).toBeNull();
    });

    it('includes special effects', () => {
      const reg = makeRegistry();
      const config = reg.compute("tackle", makeSnapshot());
      expect(config.specialEffects).toContain("knockdown");
    });

    it('marks two-action maneuvers', () => {
      const reg = makeRegistry();
      const config = reg.compute("feint", makeSnapshot());
      expect(config.twoAction).toBe(true);
    });

    it('computes weapon-relative difficulty for thrust (weaponDiff + 1)', () => {
      const reg = makeRegistry();
      const config = reg.compute("thrust", makeSnapshot(), { weaponDifficulty: 6, weaponDamage: 4 });
      expect(config.difficulty).toBe(7); // 6 + 1
    });

    it('computes weapon-relative difficulty for riposte (weaponDiff - 2)', () => {
      const reg = makeRegistry();
      const config = reg.compute("riposte", makeSnapshot(), { weaponDifficulty: 6, weaponDamage: 4 });
      expect(config.difficulty).toBe(4); // 6 - 2
    });

    it('computes weapon-relative difficulty for great-blow (weaponDiff + 2)', () => {
      const reg = makeRegistry();
      const config = reg.compute("great-blow", makeSnapshot(), { weaponDifficulty: 7, weaponDamage: 5 });
      expect(config.difficulty).toBe(9); // 7 + 2
    });

    it('uses weapon damage for slash (weapon + 2)', () => {
      const reg = makeRegistry();
      const config = reg.compute("slash", makeSnapshot(), { weaponDifficulty: 6, weaponDamage: 5 });
      expect(config.damagePool).toBe(7); // 5 + 2
    });
  });
});
