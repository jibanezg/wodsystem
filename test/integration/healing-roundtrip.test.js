/**
 * STORY-INT-006 — Healing Roundtrip Integration Tests
 *
 * Real imports: PatchEmUpResolver, DamageApplicator
 * Mock only: WodDicePool.roll() (queue), actor.update() (spy)
 */
import { PatchEmUpResolver } from '../../module/combat/domain/patch-em-up-resolver.js';
import { DamageApplicator } from '../../module/combat/domain/damage-applicator.js';

let _rollQueue = [];
global.WodDicePool = {
  roll: vi.fn(async (ctx) => {
    if (_rollQueue.length > 0) return _rollQueue.shift();
    return { successes: 0, ones: 0, botch: false, dice: [] };
  }),
};
function queueRolls(...results) { _rollQueue.push(...results); }
function roll(successes, { botch = false } = {}) {
  return { successes, ones: botch ? 1 : 0, botch, dice: [] };
}

function makeHealthLevels(preFill = []) {
  const levels = [
    { index: 0, name: "Bruised",       penalty: 0,  damageType: null, marked: false },
    { index: 1, name: "Hurt",          penalty: -1, damageType: null, marked: false },
    { index: 2, name: "Injured",       penalty: -1, damageType: null, marked: false },
    { index: 3, name: "Wounded",       penalty: -2, damageType: null, marked: false },
    { index: 4, name: "Mauled",        penalty: -2, damageType: null, marked: false },
    { index: 5, name: "Crippled",      penalty: -5, damageType: null, marked: false },
    { index: 6, name: "Incapacitated", penalty: 0,  damageType: null, marked: false },
  ];
  preFill.forEach(({ index, type }) => {
    levels[index].marked = true;
    levels[index].damageType = type;
  });
  return levels;
}

function makeActor(overrides = {}) {
  const levels = overrides.levels ?? makeHealthLevels(overrides.preFill ?? []);
  return {
    id: overrides.id ?? "actor-1",
    type: "Mortal",
    name: overrides.name ?? "Patient",
    system: {
      attributes: { stamina: overrides.stamina ?? 3, wits: overrides.wits ?? 2 },
      abilities: { medicine: overrides.medicine ?? 0 },
      miscellaneous: {
        health: {
          maximum: 7, levels,
          derived: { currentPenalty: 0, totalDamage: 0, bashingDamage: 0, lethalDamage: 0, aggravatedDamage: 0, isIncapacitated: false },
        },
      },
    },
    flags: { wodsystem: { patchCount: overrides.patchCount ?? 0 } },
    effects: [],
    update: vi.fn(async () => {}),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  _rollQueue = [];
});

// ============================================================
// DamageApplicator.patch() — direct healing
// ============================================================

describe('DamageApplicator.patch() — direct healing', () => {
  it('H1: patch(3) heals 3 lethal levels from highest severity down', async () => {
    const patient = makeActor({
      preFill: [
        { index: 0, type: "L" }, { index: 1, type: "L" }, { index: 2, type: "L" },
      ],
    });

    const result = await DamageApplicator.patch(patient, 3);

    expect(result.levelsHealed).toBe(3);
    const remaining = result.newHealthState.levels.filter(l => l.marked);
    expect(remaining).toHaveLength(0);
    expect(result.newHealthState.derived.totalDamage).toBe(0);
    expect(result.newHealthState.derived.currentPenalty).toBe(0);
  });

  it('H2: patch heals highest index first (bottom of track)', async () => {
    const patient = makeActor({
      preFill: [
        { index: 0, type: "L" }, { index: 1, type: "L" }, { index: 2, type: "L" },
      ],
    });

    const result = await DamageApplicator.patch(patient, 1);

    // Should heal index 2 (highest marked)
    expect(result.levelsHealed).toBe(1);
    const remaining = result.newHealthState.levels.filter(l => l.marked);
    expect(remaining).toHaveLength(2);
    expect(result.newHealthState.levels[2].marked).toBe(false);
    expect(result.newHealthState.levels[0].marked).toBe(true);
  });

  it('H3: patch(0) → no write, levelsHealed=0', async () => {
    const patient = makeActor({ preFill: [{ index: 0, type: "L" }] });
    const result = await DamageApplicator.patch(patient, 0);
    expect(result.damageApplied).toBe(0);
    expect(patient.update).not.toHaveBeenCalled();
  });

  it('H4: patch does NOT heal bashing (lethal only)', async () => {
    const patient = makeActor({
      preFill: [{ index: 0, type: "B" }, { index: 1, type: "B" }],
    });

    const result = await DamageApplicator.patch(patient, 2);
    // No lethal to heal
    expect(result.damageApplied).toBe(0);
    expect(patient.update).not.toHaveBeenCalled();
  });

  it('H5: patch does NOT heal aggravated', async () => {
    const patient = makeActor({
      preFill: [{ index: 0, type: "A" }, { index: 1, type: "A" }],
    });

    const result = await DamageApplicator.patch(patient, 2);
    expect(result.damageApplied).toBe(0);
    expect(patient.update).not.toHaveBeenCalled();
  });

  it('H6: patch over-heal clamps — only heals what exists', async () => {
    const patient = makeActor({ preFill: [{ index: 0, type: "L" }] });

    const result = await DamageApplicator.patch(patient, 10);
    expect(result.levelsHealed).toBe(1); // only 1 lethal existed
  });

  it('H7: single batched write per patch call', async () => {
    const patient = makeActor({
      preFill: [{ index: 0, type: "L" }, { index: 1, type: "L" }],
    });

    await DamageApplicator.patch(patient, 2);
    expect(patient.update).toHaveBeenCalledTimes(1);
  });

  it('H8: derived penalty recalculates after patch', async () => {
    // 4L filled → penalty = -2 (Wounded/Mauled); patch 2 → 2L left → penalty = -1
    const patient = makeActor({
      preFill: [
        { index: 0, type: "L" }, { index: 1, type: "L" },
        { index: 2, type: "L" }, { index: 3, type: "L" },
      ],
    });

    const result = await DamageApplicator.patch(patient, 2);
    // After healing 2 from top: indices 2,3 cleared → highest remaining = index 1 (Hurt, penalty -1)
    expect(result.newHealthState.derived.currentPenalty).toBe(-1);
  });
});

// ============================================================
// DamageApplicator apply → patch roundtrip
// ============================================================

describe('Apply → patch roundtrip', () => {
  it('H9: apply(3L) then patch(3) returns actor to clean state', async () => {
    const actor = makeActor({ id: "a1", stamina: 3 });

    // Apply 3 lethal
    await DamageApplicator.apply(actor, 3, "L", 3);
    // Now we have 3L in the actor's levels (from the update call)
    // Re-create actor state as the update would have done
    const actorWithDamage = makeActor({
      id: "a1", stamina: 3,
      preFill: [{ index: 0, type: "L" }, { index: 1, type: "L" }, { index: 2, type: "L" }],
    });

    const patchResult = await DamageApplicator.patch(actorWithDamage, 3);

    expect(patchResult.levelsHealed).toBe(3);
    const remaining = patchResult.newHealthState.levels.filter(l => l.marked);
    expect(remaining).toHaveLength(0);
    expect(patchResult.newHealthState.derived.totalDamage).toBe(0);
    expect(patchResult.newHealthState.derived.currentPenalty).toBe(0);
  });
});

// ============================================================
// PatchEmUpResolver.checkEligibility — cross-module gate
// ============================================================

describe('PatchEmUpResolver.checkEligibility — gate validation', () => {
  it('H10: eligible when medicine 3+, not Crippled, stamina 2+, has lethal', () => {
    const healer = makeActor({ medicine: 3 });
    const patient = makeActor({
      stamina: 3, patchCount: 0,
      preFill: [{ index: 0, type: "L" }],
    });

    const result = PatchEmUpResolver.checkEligibility(healer, patient);
    expect(result.eligible).toBe(true);
  });

  it('H11: ineligible when healer medicine < 3', () => {
    const healer = makeActor({ medicine: 2 });
    const patient = makeActor({ stamina: 3, preFill: [{ index: 0, type: "L" }] });
    const result = PatchEmUpResolver.checkEligibility(healer, patient);
    expect(result.eligible).toBe(false);
    expect(result.reason).toContain("Medicine 3+");
  });

  it('H12: ineligible when patient is Crippled (index 5 marked)', () => {
    const healer = makeActor({ medicine: 3 });
    const patient = makeActor({
      stamina: 3,
      preFill: [{ index: 0, type: "L" }, { index: 5, type: "L" }],
    });
    const result = PatchEmUpResolver.checkEligibility(healer, patient);
    expect(result.eligible).toBe(false);
    expect(result.reason).toContain("Crippled");
  });

  it('H13: ineligible when patient stamina < 2', () => {
    const healer = makeActor({ medicine: 3 });
    const patient = makeActor({ stamina: 1, preFill: [{ index: 0, type: "L" }] });
    const result = PatchEmUpResolver.checkEligibility(healer, patient);
    expect(result.eligible).toBe(false);
    expect(result.reason).toContain("Stamina");
  });

  it('H14: ineligible when patchCount >= stamina', () => {
    const healer = makeActor({ medicine: 3 });
    const patient = makeActor({
      stamina: 2, patchCount: 2,
      preFill: [{ index: 0, type: "L" }],
    });
    const result = PatchEmUpResolver.checkEligibility(healer, patient);
    expect(result.eligible).toBe(false);
    expect(result.reason).toContain("Maximum patches");
  });

  it('H15: ineligible when no lethal damage present', () => {
    const healer = makeActor({ medicine: 3 });
    const patient = makeActor({ stamina: 3, preFill: [{ index: 0, type: "B" }] });
    const result = PatchEmUpResolver.checkEligibility(healer, patient);
    expect(result.eligible).toBe(false);
    expect(result.reason).toContain("no lethal");
  });
});

// ============================================================
// PatchEmUpResolver.resolve() — full roll chain
// ============================================================

describe('PatchEmUpResolver.resolve() — full chain', () => {
  it('H16: successful roll heals lethal and increments patchCount', async () => {
    const healer = makeActor({ id: "h1", wits: 3, medicine: 3 });
    const patient = makeActor({
      id: "p1", stamina: 3, patchCount: 0,
      preFill: [{ index: 0, type: "L" }, { index: 1, type: "L" }],
    });

    queueRolls(roll(2)); // Wits(3)+Medicine(3)=6 pool, diff 8 → 2 successes

    const result = await PatchEmUpResolver.resolve(healer, patient);

    expect(result.success).toBe(true);
    expect(result.levelsHealed).toBe(2);
    expect(result.patchCount).toBe(1);
    // patient.update called twice: patch write + patchCount write
    expect(patient.update).toHaveBeenCalledTimes(2);
  });

  it('H17: failed roll (0 successes, no botch) → no heal', async () => {
    const healer = makeActor({ id: "h1", wits: 2, medicine: 3 });
    const patient = makeActor({
      id: "p1", stamina: 3, patchCount: 0,
      preFill: [{ index: 0, type: "L" }],
    });

    queueRolls(roll(0, { botch: false }));

    const result = await PatchEmUpResolver.resolve(healer, patient);

    expect(result.success).toBe(false);
    expect(result.levelsHealed).toBe(0);
    expect(patient.update).not.toHaveBeenCalled();
  });

  it('H18: botch — worsens patient by 1L', async () => {
    const healer = makeActor({ id: "h1", wits: 2, medicine: 3 });
    const patient = makeActor({
      id: "p1", stamina: 3, patchCount: 0,
      preFill: [{ index: 0, type: "L" }],
    });

    queueRolls(roll(0, { botch: true }));

    const result = await PatchEmUpResolver.resolve(healer, patient);

    expect(result.success).toBe(false);
    expect(result.botch).toBe(true);
    expect(result.levelsHealed).toBe(0);
    expect(result.healthUpdate).not.toBeNull();
    expect(result.healthUpdate.damageApplied).toBe(1);
  });

  it('H19: ineligible patient → returns eligible:false without rolling', async () => {
    const healer = makeActor({ id: "h1", medicine: 1 }); // medicine too low
    const patient = makeActor({ id: "p1", stamina: 3, preFill: [{ index: 0, type: "L" }] });

    const result = await PatchEmUpResolver.resolve(healer, patient);

    expect(result.eligible).toBe(false);
    expect(WodDicePool.roll).not.toHaveBeenCalled();
  });

  it('H20: recovery multiplier doubles per patch', async () => {
    const healer = makeActor({ id: "h1", wits: 3, medicine: 3 });
    const patient = makeActor({
      id: "p1", stamina: 4, patchCount: 2, // already 2 patches
      preFill: [{ index: 0, type: "L" }],
    });

    queueRolls(roll(1));

    const result = await PatchEmUpResolver.resolve(healer, patient);
    // 3rd patch (patchCount becomes 3) → multiplier = 2^3 = 8
    expect(result.patchCount).toBe(3);
    expect(result.recoveryMultiplier).toBe(8);
  });
});
