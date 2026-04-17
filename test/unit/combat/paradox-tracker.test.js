import { ParadoxTracker } from '../../../module/combat/domain/paradox-tracker.js';

function makeMage(paradox = 0) {
  return {
    id: "mage-1",
    name: "Test Mage",
    type: "Mage",
    system: {
      paradox,
      arete: 3,
      attributes: {},
      abilities: {},
      spheres: { forces: 2 },
      miscellaneous: { health: { derived: {} } },
    },
    items: [],
    effects: [],
    update: vi.fn(async (data) => {
      // Simulate the update writing to system
      if (data["system.paradox"] !== undefined) {
        makeMage._lastParadox = data["system.paradox"];
      }
    }),
  };
}

function makeMortal() {
  return {
    id: "mortal-1",
    name: "Test Mortal",
    type: "Mortal",
    system: {
      paradox: 0,
      arete: 0,
      attributes: {},
      abilities: {},
      spheres: {},
      miscellaneous: { health: { derived: {} } },
    },
    items: [],
    effects: [],
    update: vi.fn(async () => {}),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ParadoxTracker', () => {
  describe('accumulate()', () => {
    it('adds Paradox to the pool', async () => {
      const mage = makeMage(3);
      const result = await ParadoxTracker.accumulate(mage, 1, "vulgar-cast");
      expect(result.previousParadox).toBe(3);
      expect(result.addedAmount).toBe(1);
      expect(result.newParadox).toBe(4);
      expect(mage.update).toHaveBeenCalledWith({ "system.paradox": 4 });
    });

    it('does not trigger backlash for amount <= 5', async () => {
      const result = await ParadoxTracker.accumulate(makeMage(0), 5, "botch");
      expect(result.backlashTriggered).toBe(false);
    });

    it('does not trigger backlash for exactly 5 (threshold is >5)', async () => {
      const result = await ParadoxTracker.accumulate(makeMage(0), 5, "botch");
      expect(result.backlashTriggered).toBe(false);
    });

    it('triggers backlash for amount > 5', async () => {
      const result = await ParadoxTracker.accumulate(makeMage(0), 6, "botch-vulgar-witnessed");
      expect(result.backlashTriggered).toBe(true);
    });

    it('emits PARADOX_ACCUMULATED hook', async () => {
      await ParadoxTracker.accumulate(makeMage(0), 1, "vulgar-cast");
      expect(Hooks.callAll).toHaveBeenCalledWith(
        "wod.combat.paradoxAccumulated",
        expect.objectContaining({ amount: 1 })
      );
    });

    it('emits BACKLASH_TRIGGERED hook with currentPool when backlash fires', async () => {
      await ParadoxTracker.accumulate(makeMage(2), 6, "botch");
      // currentPool should be 2 + 6 = 8
      expect(Hooks.callAll).toHaveBeenCalledWith(
        "wod.combat.backlashTriggered",
        expect.objectContaining({ currentPool: 8 })
      );
    });

    it('no-op for Mortal (canAccumulateParadox: false)', async () => {
      const mortal = makeMortal();
      const result = await ParadoxTracker.accumulate(mortal, 3, "vulgar-cast");
      expect(result.previousParadox).toBe(0);
      expect(result.addedAmount).toBe(0);
      expect(result.newParadox).toBe(0);
      expect(mortal.update).not.toHaveBeenCalled();
    });

    it('accumulates correctly starting from existing pool', async () => {
      const mage = makeMage(7);
      const result = await ParadoxTracker.accumulate(mage, 3, "vulgar-cast");
      expect(result.newParadox).toBe(10);
    });
  });

  describe('discharge()', () => {
    it('reduces pool by amount', async () => {
      const mage = makeMage(8);
      const result = await ParadoxTracker.discharge(mage, 3);
      expect(result.previousParadox).toBe(8);
      expect(result.dischargedAmount).toBe(3);
      expect(result.newParadox).toBe(5);
      expect(mage.update).toHaveBeenCalledWith({ "system.paradox": 5 });
    });

    it('clamps at 0 (never negative)', async () => {
      const mage = makeMage(2);
      const result = await ParadoxTracker.discharge(mage, 5);
      expect(result.newParadox).toBe(0);
    });

    it('emits PARADOX_DISCHARGED hook', async () => {
      await ParadoxTracker.discharge(makeMage(5), 3);
      expect(Hooks.callAll).toHaveBeenCalledWith(
        "wod.combat.paradoxDischarged",
        expect.objectContaining({ amount: 3, newParadox: 2 })
      );
    });

    it('no-op for Mortal', async () => {
      const mortal = makeMortal();
      const result = await ParadoxTracker.discharge(mortal, 3);
      expect(result.previousParadox).toBe(0);
      expect(mortal.update).not.toHaveBeenCalled();
    });
  });

  describe('SINGLE_EVENT_BACKLASH_THRESHOLD', () => {
    it('is 5 (backlash at >5)', () => {
      expect(ParadoxTracker.SINGLE_EVENT_BACKLASH_THRESHOLD).toBe(5);
    });
  });
});
