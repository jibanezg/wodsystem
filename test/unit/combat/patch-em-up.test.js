import { PatchEmUpResolver } from '../../../module/combat/domain/patch-em-up-resolver.js';
import { DamageApplicator } from '../../../module/combat/domain/damage-applicator.js';

let _rollQueue = [];
global.WodDicePool = {
  roll: vi.fn(async (ctx) => {
    if (_rollQueue.length > 0) return _rollQueue.shift();
    return { successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: ctx.pool, finalDifficulty: ctx.difficulty };
  }),
};

function makeLevels(damage = []) {
  const levels = Array.from({ length: 7 }, (_, i) => ({
    index: i,
    name: ["Bruised", "Hurt", "Injured", "Wounded", "Mauled", "Crippled", "Incapacitated"][i],
    penalty: [0, -1, -1, -2, -2, -5, 0][i],
    damageType: null,
    marked: false,
  }));
  // Apply damage entries: [{index, type}]
  for (const d of damage) {
    levels[d.index].marked = true;
    levels[d.index].damageType = d.type;
  }
  return levels;
}

function makeHealer(overrides = {}) {
  return {
    id: "healer-1",
    name: "Healer",
    system: {
      attributes: { wits: overrides.wits ?? 3, stamina: 3 },
      abilities: { medicine: overrides.medicine ?? 3 },
    },
  };
}

function makePatient(overrides = {}) {
  const damage = overrides.damage ?? [
    { index: 0, type: "L" },
    { index: 1, type: "L" },
    { index: 2, type: "L" },
  ];
  return {
    id: overrides.id ?? "patient-1",
    name: "Patient",
    system: {
      attributes: { stamina: overrides.stamina ?? 3 },
      miscellaneous: {
        health: {
          maximum: 7,
          levels: makeLevels(damage),
          derived: { currentPenalty: -1, totalDamage: damage.length, bashingDamage: 0, lethalDamage: damage.length, aggravatedDamage: 0, isIncapacitated: false },
        },
      },
    },
    flags: { wodsystem: { patchCount: overrides.patchCount ?? 0 } },
    update: vi.fn(async () => {}),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  _rollQueue = [];
});

describe('PatchEmUpResolver', () => {

  // --- Eligibility ---

  describe('checkEligibility()', () => {
    it('eligible when all constraints met', () => {
      const result = PatchEmUpResolver.checkEligibility(makeHealer(), makePatient());
      expect(result.eligible).toBe(true);
    });

    it('rejects healer with Medicine < 3', () => {
      const result = PatchEmUpResolver.checkEligibility(makeHealer({ medicine: 2 }), makePatient());
      expect(result.eligible).toBe(false);
      expect(result.reason).toContain("Medicine 3+");
    });

    it('rejects patient at Crippled', () => {
      const patient = makePatient({
        damage: [
          { index: 0, type: "L" }, { index: 1, type: "L" }, { index: 2, type: "L" },
          { index: 3, type: "L" }, { index: 4, type: "L" }, { index: 5, type: "L" },
        ],
      });
      const result = PatchEmUpResolver.checkEligibility(makeHealer(), patient);
      expect(result.eligible).toBe(false);
      expect(result.reason).toContain("Crippled");
    });

    it('rejects patient at Incapacitated', () => {
      const patient = makePatient({
        damage: Array.from({ length: 7 }, (_, i) => ({ index: i, type: "L" })),
      });
      const result = PatchEmUpResolver.checkEligibility(makeHealer(), patient);
      expect(result.eligible).toBe(false);
    });

    it('rejects patient with Stamina < 2', () => {
      const result = PatchEmUpResolver.checkEligibility(makeHealer(), makePatient({ stamina: 1 }));
      expect(result.eligible).toBe(false);
      expect(result.reason).toContain("Stamina");
    });

    it('rejects when patch count >= Stamina', () => {
      const patient = makePatient({ stamina: 3, patchCount: 3 });
      const result = PatchEmUpResolver.checkEligibility(makeHealer(), patient);
      expect(result.eligible).toBe(false);
      expect(result.reason).toContain("Maximum patches");
    });

    it('rejects patient with no lethal damage', () => {
      const patient = makePatient({ damage: [{ index: 0, type: "B" }] });
      const result = PatchEmUpResolver.checkEligibility(makeHealer(), patient);
      expect(result.eligible).toBe(false);
      expect(result.reason).toContain("no lethal");
    });
  });

  // --- Successful patch ---

  describe('Successful patch', () => {
    it('heals lethal levels equal to successes', async () => {
      _rollQueue = [{ successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 8 }];
      const patient = makePatient();
      const result = await PatchEmUpResolver.resolve(makeHealer(), patient);

      expect(result.success).toBe(true);
      expect(result.eligible).toBe(true);
      expect(result.levelsHealed).toBe(2);
      expect(result.healthUpdate).not.toBeNull();
      expect(patient.update).toHaveBeenCalled();
    });

    it('rolls Wits + Medicine at difficulty 8', async () => {
      _rollQueue = [{ successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 8 }];
      await PatchEmUpResolver.resolve(makeHealer({ wits: 3, medicine: 3 }), makePatient());

      expect(WodDicePool.roll).toHaveBeenCalledWith(expect.objectContaining({ pool: 6, difficulty: 8 }));
    });

    it('increments patch count', async () => {
      _rollQueue = [{ successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 8 }];
      const patient = makePatient({ patchCount: 1 });
      const result = await PatchEmUpResolver.resolve(makeHealer(), patient);

      expect(result.patchCount).toBe(2);
      expect(patient.update).toHaveBeenCalledWith(expect.objectContaining({ "flags.wodsystem.patchCount": 2 }));
    });

    it('computes recovery multiplier (doubles per patch)', async () => {
      _rollQueue = [{ successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 8 }];
      const patient = makePatient({ patchCount: 1 }); // This will be 2nd patch
      const result = await PatchEmUpResolver.resolve(makeHealer(), patient);

      expect(result.recoveryMultiplier).toBe(4); // 2^2 = 4
    });

    it('first patch: multiplier = 2', async () => {
      _rollQueue = [{ successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 8 }];
      const result = await PatchEmUpResolver.resolve(makeHealer(), makePatient({ patchCount: 0 }));
      expect(result.recoveryMultiplier).toBe(2); // 2^1
    });
  });

  // --- Botch ---

  describe('Botch', () => {
    it('worsens patient by 1 lethal level', async () => {
      _rollQueue = [{ successes: 0, ones: 2, botch: true, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 8 }];
      const patient = makePatient();
      const result = await PatchEmUpResolver.resolve(makeHealer(), patient);

      expect(result.success).toBe(false);
      expect(result.botch).toBe(true);
      expect(result.levelsHealed).toBe(0);
      expect(result.healthUpdate).not.toBeNull();
      // DamageApplicator.apply called with 1 lethal
      expect(patient.update).toHaveBeenCalled();
    });
  });

  // --- No successes ---

  describe('No successes (not botch)', () => {
    it('returns failure with no damage', async () => {
      _rollQueue = [{ successes: 0, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 8 }];
      const result = await PatchEmUpResolver.resolve(makeHealer(), makePatient());

      expect(result.success).toBe(false);
      expect(result.botch).toBe(false);
      expect(result.levelsHealed).toBe(0);
      expect(result.healthUpdate).toBeNull();
    });
  });

  // --- Ineligible resolution ---

  describe('Ineligible', () => {
    it('returns early when healer lacks Medicine', async () => {
      const result = await PatchEmUpResolver.resolve(makeHealer({ medicine: 1 }), makePatient());

      expect(result.eligible).toBe(false);
      expect(result.reason).toContain("Medicine");
      expect(WodDicePool.roll).not.toHaveBeenCalled();
    });
  });

  // --- Hook emission ---

  describe('Hooks', () => {
    it('emits PATCH_APPLIED hook on success', async () => {
      _rollQueue = [{ successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 8 }];
      await PatchEmUpResolver.resolve(makeHealer(), makePatient());

      expect(Hooks.callAll).toHaveBeenCalledWith(
        "wod.combat.patchApplied",
        expect.objectContaining({ success: true })
      );
    });

    it('emits PATCH_APPLIED hook on botch', async () => {
      _rollQueue = [{ successes: 0, ones: 1, botch: true, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 8 }];
      await PatchEmUpResolver.resolve(makeHealer(), makePatient());

      expect(Hooks.callAll).toHaveBeenCalledWith(
        "wod.combat.patchApplied",
        expect.objectContaining({ botch: true })
      );
    });
  });
});

// --- DamageApplicator.patch() ---

describe('DamageApplicator.patch()', () => {
  it('heals lethal from highest severity first', async () => {
    const patient = makePatient({
      damage: [
        { index: 0, type: "L" },
        { index: 1, type: "L" },
        { index: 2, type: "L" },
      ],
    });
    const result = await DamageApplicator.patch(patient, 2);

    expect(result.levelsHealed).toBe(2);
    expect(result.damageApplied).toBe(-2);
    // Index 2 and 1 should be cleared (highest first)
    const levels = result.newHealthState.levels;
    expect(levels[2].marked).toBe(false);
    expect(levels[1].marked).toBe(false);
    expect(levels[0].marked).toBe(true); // still has lethal
  });

  it('only heals lethal, not bashing or aggravated', async () => {
    const patient = makePatient({
      damage: [
        { index: 0, type: "B" },
        { index: 1, type: "L" },
        { index: 2, type: "A" },
      ],
    });
    const result = await DamageApplicator.patch(patient, 3);

    expect(result.levelsHealed).toBe(1); // Only 1 lethal level
    const levels = result.newHealthState.levels;
    expect(levels[0].marked).toBe(true);  // B stays
    expect(levels[1].marked).toBe(false); // L healed
    expect(levels[2].marked).toBe(true);  // A stays
  });

  it('returns no-damage result when 0 successes', async () => {
    const patient = makePatient();
    const result = await DamageApplicator.patch(patient, 0);
    expect(result.damageApplied).toBe(0);
  });

  it('updates derived values correctly', async () => {
    const patient = makePatient({
      damage: [
        { index: 0, type: "L" },
        { index: 1, type: "L" },
      ],
    });
    const result = await DamageApplicator.patch(patient, 1);

    expect(result.newHealthState.derived.lethalDamage).toBe(1);
    expect(result.newHealthState.derived.totalDamage).toBe(1);
  });
});
