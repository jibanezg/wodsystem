/**
 * STORY-INT-005 — Spell + Paradox Integration Tests
 *
 * Real imports: SpellResolver, ParadoxTracker
 * Mock only: WodDicePool.roll() (queue), actor.update() (spy)
 *
 * Rules (ADR / magic-rules.md):
 *   Coincidental success: no Paradox
 *   Vulgar success: +1 Paradox (always)
 *   Vulgar botch: 1 + highestSphere
 *   Vulgar-witnessed botch: 2 + 2×highestSphere
 *   Backlash: single event adds > 5 points
 */
import { SpellResolver } from '../../module/combat/domain/spell-resolver.js';
import { ParadoxTracker } from '../../module/combat/domain/paradox-tracker.js';

let _rollQueue = [];
global.WodDicePool = {
  roll: vi.fn(async (ctx) => {
    if (_rollQueue.length > 0) return _rollQueue.shift();
    return { successes: 2, ones: 0, botch: false, dice: [] };
  }),
};
function queueRolls(...results) { _rollQueue.push(...results); }
function roll(successes, { botch = false } = {}) {
  return { successes, ones: botch ? 1 : 0, botch, dice: [] };
}

function makeActor(overrides = {}) {
  return {
    id: overrides.id ?? "mage-1",
    name: overrides.name ?? "Test Mage",
    type: overrides.type ?? "Mage",
    system: {
      arete: overrides.arete ?? 3,
      primalUtility: overrides.primalUtility ?? 0,
      paradox: overrides.paradox ?? 0,
      attributes: { stamina: 3, willpower: 5 },
      spheres: overrides.spheres ?? { forces: 2 },
      miscellaneous: { health: { maximum: 7, levels: [], derived: {} } },
    },
    items: [],
    effects: [],
    update: vi.fn(async (data) => {
      // Simulate updating the actor's system data
      if (data["system.paradox"] !== undefined) {
        overrides._paradox = data["system.paradox"];
      }
    }),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  _rollQueue = [];
  game.wod = {
    effects: { getModifiers: vi.fn(() => []), getOpponentModifiers: vi.fn(() => []) },
    coreEffectsManager: null,
  };
});

// ============================================================
// SpellResolver → ParadoxTracker integration
// ============================================================

describe('SpellResolver — coincidental path', () => {
  it('SP1: coincidental success → no Paradox accumulated', async () => {
    const caster = makeActor({ arete: 3, spheres: { forces: 2 } });
    queueRolls(roll(3)); // arete success

    const result = await SpellResolver.resolveEffect(caster, {
      spheres: ["forces"],
      sphereLevels: { forces: 2 },
      vulgarity: "coincidental",
      difficulty: 6,
    });

    expect(result.areteRoll.successes).toBe(3);
    expect(result.paradoxAdded).toBe(0);
    expect(result.backlashTriggered).toBe(false);
    expect(caster.update).not.toHaveBeenCalled(); // paradox not updated
  });

  it('SP2: coincidental botch → Paradox = highest Sphere dots (R09, M20 p. 226–228)', async () => {
    const caster = makeActor({ arete: 3 });
    queueRolls(roll(0, { botch: true }));

    const result = await SpellResolver.resolveEffect(caster, {
      spheres: ["forces"],
      sphereLevels: { forces: 2 },
      vulgarity: "coincidental",
      difficulty: 6,
    });

    expect(result.paradoxAdded).toBe(2);
    expect(result.backlashTriggered).toBe(false);
  });});

describe('SpellResolver — vulgar path (success)', () => {
  it('SP3: vulgar success → accumulate +1 Paradox (always, regardless of witnesses)', async () => {
    const caster = makeActor({ arete: 3, paradox: 0, spheres: { forces: 3 } });
    queueRolls(roll(2)); // arete success

    const result = await SpellResolver.resolveEffect(caster, {
      spheres: ["forces"],
      sphereLevels: { forces: 3 },
      vulgarity: "vulgar",
      difficulty: 6,
    });

    expect(result.paradoxAdded).toBe(1);
    expect(caster.update).toHaveBeenCalledWith({ "system.paradox": 1 });
  });

  it('SP4: vulgar-witnessed success → STILL only +1 Paradox (witnesses affect botch, not success)', async () => {
    const caster = makeActor({ arete: 3, paradox: 0 });
    queueRolls(roll(1));

    const result = await SpellResolver.resolveEffect(caster, {
      spheres: ["forces"],
      sphereLevels: { forces: 2 },
      vulgarity: "vulgar-witnessed",
      difficulty: 6,
    });

    expect(result.paradoxAdded).toBe(1);
    expect(caster.update).toHaveBeenCalledWith({ "system.paradox": 1 });
  });
});

describe('SpellResolver — vulgar botch Paradox amounts', () => {
  it('SP5: vulgar botch → 1 + highestSphere dots', async () => {
    const caster = makeActor({ arete: 3, paradox: 0, spheres: { forces: 3 } });
    queueRolls(roll(0, { botch: true }));

    const result = await SpellResolver.resolveEffect(caster, {
      spheres: ["forces"],
      sphereLevels: { forces: 3 },
      vulgarity: "vulgar",
      difficulty: 6,
    });

    // 1 + 3 = 4
    expect(result.paradoxAdded).toBe(4);
    expect(caster.update).toHaveBeenCalledWith({ "system.paradox": 4 });
  });

  it('SP6: vulgar-witnessed botch → 2 + 2×highestSphere dots', async () => {
    const caster = makeActor({ arete: 3, paradox: 0, spheres: { life: 2 } });
    queueRolls(roll(0, { botch: true }));

    const result = await SpellResolver.resolveEffect(caster, {
      spheres: ["life"],
      sphereLevels: { life: 2 },
      vulgarity: "vulgar-witnessed",
      difficulty: 6,
    });

    // 2 + 2×2 = 6
    expect(result.paradoxAdded).toBe(6);
    expect(caster.update).toHaveBeenCalledWith({ "system.paradox": 6 });
  });
});

describe('SpellResolver — failure (not botch)', () => {
  it('SP7: failed vulgar roll (0 successes, no botch) → 1 Paradox (M 224 "Did you fail? … (Take Paradox.)", Project Lead 2026-12-16)', async () => {
    const caster = makeActor({ arete: 3, paradox: 0 });
    queueRolls(roll(0, { botch: false })); // failure, not botch

    const result = await SpellResolver.resolveEffect(caster, {
      spheres: ["forces"],
      sphereLevels: { forces: 2 },
      vulgarity: "vulgar",
      difficulty: 6,
    });

    expect(result.paradoxAdded).toBe(1);
  });

  it('SP7b: failed coincidental roll → no Paradox', async () => {
    const caster = makeActor({ arete: 3, paradox: 0 });
    queueRolls(roll(0, { botch: false }));
    const result = await SpellResolver.resolveEffect(caster, {
      spheres: ["forces"], sphereLevels: { forces: 2 }, vulgarity: "coincidental", difficulty: 6,
    });
    expect(result.paradoxAdded).toBe(0);
    expect(caster.update).not.toHaveBeenCalled();
  });
});

describe('SpellResolver — multiple casts accumulate Paradox', () => {
  it('SP8: two vulgar successes stack Paradox on same actor', async () => {
    const caster = makeActor({ arete: 3, paradox: 0, spheres: { forces: 2 } });
    const config = {
      spheres: ["forces"], sphereLevels: { forces: 2 }, vulgarity: "vulgar", difficulty: 6,
    };

    // Track how update was called across two casts
    let currentParadox = 0;
    caster.update = vi.fn(async (data) => {
      if (data["system.paradox"] !== undefined) currentParadox = data["system.paradox"];
      caster.system.paradox = currentParadox;
    });

    queueRolls(roll(2)); // cast 1 success
    await SpellResolver.resolveEffect(caster, config);

    queueRolls(roll(2)); // cast 2 success
    await SpellResolver.resolveEffect(caster, config);

    expect(caster.update).toHaveBeenCalledTimes(2);
    expect(currentParadox).toBe(2); // 1 + 1 from two vulgar successes
  });
});

describe('SpellResolver — backlash threshold', () => {
  it('SP9: backlashTriggered = true when single event adds > 5 Paradox', async () => {
    // vulgar-witnessed botch, highestSphere=3 → 2 + 6 = 8 Paradox → backlash
    const caster = makeActor({ arete: 3, paradox: 0, spheres: { forces: 3 } });
    queueRolls(roll(0, { botch: true }));

    const result = await SpellResolver.resolveEffect(caster, {
      spheres: ["forces"],
      sphereLevels: { forces: 3 },
      vulgarity: "vulgar-witnessed",
      difficulty: 6,
    });

    // 2 + 2×3 = 8 > 5 → backlash
    expect(result.paradoxAdded).toBe(8);
    expect(result.backlashTriggered).toBe(true);
  });

  it('SP10: backlashTriggered = false when event adds ≤ 5 Paradox', async () => {
    const caster = makeActor({ arete: 3, paradox: 0 });
    queueRolls(roll(2));

    const result = await SpellResolver.resolveEffect(caster, {
      spheres: ["forces"],
      sphereLevels: { forces: 2 },
      vulgarity: "vulgar",
      difficulty: 6,
    });

    expect(result.paradoxAdded).toBe(1);
    expect(result.backlashTriggered).toBe(false);
  });
});

describe('ParadoxTracker — direct integration', () => {
  it('SP11: accumulate() skips non-Mage actors (canAccumulateParadox=false)', async () => {
    const mortal = {
      id: "m1",
      type: "Mortal",
      system: { arete: 0, primalUtility: 0, paradox: 0 },
      items: [], effects: [],
      update: vi.fn(async () => {}),
    };

    const result = await ParadoxTracker.accumulate(mortal, 3, "vulgar");
    expect(result.addedAmount).toBe(0);
    expect(mortal.update).not.toHaveBeenCalled();
  });

  it('SP12: accumulate() uses existing actor paradox as base', async () => {
    const caster = makeActor({ arete: 2, paradox: 3, spheres: { forces: 1 } });
    // Override update to track
    let written = null;
    caster.update = vi.fn(async (data) => { written = data; });

    await ParadoxTracker.accumulate(caster, 2, "vulgar");
    expect(written["system.paradox"]).toBe(5); // 3 + 2
  });

  it('SP13: discharge() reduces paradox correctly', async () => {
    const caster = makeActor({ arete: 2, paradox: 5 });
    let written = null;
    caster.update = vi.fn(async (data) => { written = data; });

    await ParadoxTracker.discharge(caster, 3);
    expect(written["system.paradox"]).toBe(2); // 5 - 3
  });

  it('SP14: discharge() clamps to 0', async () => {
    const caster = makeActor({ arete: 2, paradox: 2 });
    let written = null;
    caster.update = vi.fn(async (data) => { written = data; });

    await ParadoxTracker.discharge(caster, 10);
    expect(written["system.paradox"]).toBe(0);
  });
});

describe('SpellResolver — Violence as Focus integration', () => {
  it('SP15: both rolls succeed → bothSucceed = true, Paradox accumulated for vulgar', async () => {
    const caster = makeActor({ arete: 3, spheres: { forces: 2 } });
    queueRolls(roll(2), roll(2)); // attack, then arete

    const result = await SpellResolver.resolveViolenceAsFocus(caster, {}, {
      attackPool: 5, attackDifficulty: 6,
      spheres: ["forces"], sphereLevels: { forces: 2 },
      vulgarity: "vulgar", difficulty: 6,
    });

    expect(result.bothSucceed).toBe(true);
    expect(result.paradoxAdded).toBe(1);
  });

  it('SP16: one roll fails → bothSucceed = false', async () => {
    const caster = makeActor({ arete: 3, spheres: { forces: 2 } });
    queueRolls(roll(0), roll(2)); // attack fails, arete succeeds

    const result = await SpellResolver.resolveViolenceAsFocus(caster, {}, {
      attackPool: 5, attackDifficulty: 6,
      spheres: ["forces"], sphereLevels: { forces: 2 },
      vulgarity: "vulgar", difficulty: 6,
    });

    expect(result.bothSucceed).toBe(false);
  });
});
