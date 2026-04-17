import { WodPreRollDialog } from '../../../module/combat/ui/wod-pre-roll-dialog.js';

function makeActor(name = "Mage") {
  return { id: "actor-1", name };
}

function makeContext(overrides = {}) {
  return {
    actionId: overrides.actionId ?? "attack-melee",
    pool: overrides.pool ?? 6,
    difficulty: overrides.difficulty ?? 6,
    damageType: overrides.damageType ?? "L",
    modifiers: overrides.modifiers ?? [],
    requiresGmInput: overrides.requiresGmInput ?? false,
    requiresClassification: overrides.requiresClassification ?? false,
    classification: overrides.classification ?? null,
    interceptReason: overrides.interceptReason ?? null,
  };
}

describe('WodPreRollDialog', () => {

  describe('shouldIntercept()', () => {
    it('true when requiresGmInput is true', () => {
      expect(WodPreRollDialog.shouldIntercept({ requiresGmInput: true }, false)).toBe(true);
    });

    it('true when gmIntercept toggle is on', () => {
      expect(WodPreRollDialog.shouldIntercept({ requiresGmInput: false }, true)).toBe(true);
    });

    it('false when both off', () => {
      expect(WodPreRollDialog.shouldIntercept({ requiresGmInput: false }, false)).toBe(false);
    });

    it('true when both on (spell + toggle)', () => {
      expect(WodPreRollDialog.shouldIntercept({ requiresGmInput: true }, true)).toBe(true);
    });
  });

  describe('buildReviewData()', () => {
    it('includes actor name and computed values', () => {
      const data = WodPreRollDialog.buildReviewData(makeActor(), makeContext({ pool: 7, difficulty: 5 }));
      expect(data.actorName).toBe("Mage");
      expect(data.computedPool).toBe(7);
      expect(data.computedDifficulty).toBe(5);
    });

    it('flags spell casts for classification', () => {
      const data = WodPreRollDialog.buildReviewData(
        makeActor(),
        makeContext({ requiresClassification: true, classification: "vulgar" }),
        { isSpellCast: true }
      );
      expect(data.isSpellCast).toBe(true);
      expect(data.classification).toBe("vulgar");
    });

    it('includes intercept reason', () => {
      const data = WodPreRollDialog.buildReviewData(
        makeActor(),
        makeContext({ interceptReason: "Spell cast requires GM review" })
      );
      expect(data.interceptReason).toBe("Spell cast requires GM review");
    });

    it('includes modifiers list', () => {
      const mods = [{ source: "Wound", value: -2, type: "dice" }];
      const data = WodPreRollDialog.buildReviewData(makeActor(), makeContext({ modifiers: mods }));
      expect(data.modifiers).toHaveLength(1);
    });
  });

  describe('applyAdjustments()', () => {
    it('adjusts pool', () => {
      const result = WodPreRollDialog.applyAdjustments(
        makeContext({ pool: 6 }),
        { poolAdjustment: 2 }
      );
      expect(result.pool).toBe(8);
    });

    it('adjusts difficulty', () => {
      const result = WodPreRollDialog.applyAdjustments(
        makeContext({ difficulty: 6 }),
        { difficultyAdjustment: -1 }
      );
      expect(result.difficulty).toBe(5);
    });

    it('clamps pool at 0', () => {
      const result = WodPreRollDialog.applyAdjustments(
        makeContext({ pool: 2 }),
        { poolAdjustment: -5 }
      );
      expect(result.pool).toBe(0);
    });

    it('clamps difficulty between 2 and 10', () => {
      const high = WodPreRollDialog.applyAdjustments(
        makeContext({ difficulty: 9 }),
        { difficultyAdjustment: 5 }
      );
      expect(high.difficulty).toBe(10);

      const low = WodPreRollDialog.applyAdjustments(
        makeContext({ difficulty: 3 }),
        { difficultyAdjustment: -5 }
      );
      expect(low.difficulty).toBe(2);
    });

    it('Quintessence spend reduces difficulty (max -3)', () => {
      const result = WodPreRollDialog.applyAdjustments(
        makeContext({ difficulty: 7 }),
        { quintessenceSpend: 5 }
      );
      expect(result.difficulty).toBe(4); // 7 - 3 (capped)
      expect(result.quintessenceSpent).toBe(3);
    });

    it('overrides classification for spell casts', () => {
      const result = WodPreRollDialog.applyAdjustments(
        makeContext({ requiresClassification: true, classification: "vulgar" }),
        { classification: "coincidental" }
      );
      expect(result.classification).toBe("coincidental");
    });

    it('does not override classification for non-spells', () => {
      const result = WodPreRollDialog.applyAdjustments(
        makeContext({ requiresClassification: false }),
        { classification: "coincidental" }
      );
      expect(result.classification).toBeNull(); // unchanged
    });

    it('sets intercepted flag', () => {
      const result = WodPreRollDialog.applyAdjustments(makeContext(), {});
      expect(result.intercepted).toBe(true);
    });

    it('passes through GM note', () => {
      const result = WodPreRollDialog.applyAdjustments(makeContext(), { gmNote: "Allow it" });
      expect(result.gmNote).toBe("Allow it");
    });
  });

  describe('prompt()', () => {
    it('returns reviewData and pass-through context', async () => {
      const result = await WodPreRollDialog.prompt(makeActor(), makeContext({ pool: 5 }));
      expect(result.reviewData.computedPool).toBe(5);
      expect(result.adjustedContext.pool).toBe(5);
    });
  });
});
