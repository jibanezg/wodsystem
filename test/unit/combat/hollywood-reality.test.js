import { HollywoodRealityHandler } from '../../../module/combat/domain/hollywood-reality-handler.js';

beforeEach(() => {
  vi.clearAllMocks();
});

function makeSpellContext(overrides = {}) {
  return {
    classification: overrides.classification ?? "vulgar",
    difficulty: overrides.difficulty ?? 6,
    effectName: overrides.effectName ?? "Fireball",
    spheres: overrides.spheres ?? { forces: 3 },
  };
}

describe('HollywoodRealityHandler', () => {

  describe('checkEligibility()', () => {
    it('eligible when setting enabled and spell is vulgar', () => {
      const result = HollywoodRealityHandler.checkEligibility(
        makeSpellContext(),
        { hollywoodRealityEnabled: true }
      );
      expect(result.eligible).toBe(true);
    });

    it('eligible for vulgar-witnessed', () => {
      const result = HollywoodRealityHandler.checkEligibility(
        makeSpellContext({ classification: "vulgar-witnessed" }),
        { hollywoodRealityEnabled: true }
      );
      expect(result.eligible).toBe(true);
    });

    it('not eligible when setting disabled', () => {
      const result = HollywoodRealityHandler.checkEligibility(
        makeSpellContext(),
        { hollywoodRealityEnabled: false }
      );
      expect(result.eligible).toBe(false);
    });

    it('not eligible for coincidental spells', () => {
      const result = HollywoodRealityHandler.checkEligibility(
        makeSpellContext({ classification: "coincidental" }),
        { hollywoodRealityEnabled: true }
      );
      expect(result.eligible).toBe(false);
    });
  });

  describe('applyOverride()', () => {
    it('changes classification to coincidental', () => {
      const ctx = makeSpellContext({ classification: "vulgar", difficulty: 7 });
      const result = HollywoodRealityHandler.applyOverride(ctx);

      expect(result.overridden).toBe(true);
      expect(result.oldClassification).toBe("vulgar");
      expect(result.newClassification).toBe("coincidental");
      expect(ctx.classification).toBe("coincidental");
    });

    it('reduces difficulty by 1', () => {
      const ctx = makeSpellContext({ difficulty: 7 });
      const result = HollywoodRealityHandler.applyOverride(ctx);

      expect(result.oldDifficulty).toBe(7);
      expect(result.newDifficulty).toBe(6);
      expect(ctx.difficulty).toBe(6);
    });

    it('clamps difficulty at minimum 3', () => {
      const ctx = makeSpellContext({ difficulty: 3 });
      const result = HollywoodRealityHandler.applyOverride(ctx);

      expect(result.newDifficulty).toBe(3);
    });

    it('includes effect name', () => {
      const ctx = makeSpellContext({ effectName: "Lightning Bolt" });
      const result = HollywoodRealityHandler.applyOverride(ctx);

      expect(result.effectName).toBe("Lightning Bolt");
    });
  });

  describe('keepVulgar()', () => {
    it('does not change classification', () => {
      const ctx = makeSpellContext({ classification: "vulgar", difficulty: 7 });
      const result = HollywoodRealityHandler.keepVulgar(ctx);

      expect(result.overridden).toBe(false);
      expect(result.oldClassification).toBe("vulgar");
      expect(result.newClassification).toBe("vulgar");
      expect(ctx.classification).toBe("vulgar");
    });

    it('does not change difficulty', () => {
      const ctx = makeSpellContext({ difficulty: 7 });
      const result = HollywoodRealityHandler.keepVulgar(ctx);

      expect(result.oldDifficulty).toBe(7);
      expect(result.newDifficulty).toBe(7);
    });
  });
});
