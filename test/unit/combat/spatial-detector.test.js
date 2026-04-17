import { SpatialDetector, registerSpatialEvaluators } from '../../../module/combat/domain/spatial-detector.js';

beforeEach(() => {
  SpatialDetector.clear();
  registerSpatialEvaluators();
});

describe('SpatialDetector', () => {

  describe('registerSpatialEvaluators()', () => {
    it('registers 4 standard evaluators', () => {
      expect(SpatialDetector.getRegisteredConditions()).toHaveLength(4);
      expect(SpatialDetector.getRegisteredConditions()).toContain("flanked");
      expect(SpatialDetector.getRegisteredConditions()).toContain("rearExposed");
      expect(SpatialDetector.getRegisteredConditions()).toContain("highGround");
      expect(SpatialDetector.getRegisteredConditions()).toContain("multipleOpponents");
    });
  });

  describe('High Ground', () => {
    it('detected when attacker has 10+ feet elevation advantage', () => {
      const suggestions = SpatialDetector.evaluate(
        { x: 0, y: 0, elevation: 20 },
        { x: 10, y: 0, elevation: 5, rotation: 0 }
      );
      expect(suggestions.some(s => s.conditionId === "highGround")).toBe(true);
    });

    it('not detected when elevation difference < 10', () => {
      const suggestions = SpatialDetector.evaluate(
        { x: 0, y: 0, elevation: 8 },
        { x: 10, y: 0, elevation: 5, rotation: 0 }
      );
      expect(suggestions.some(s => s.conditionId === "highGround")).toBe(false);
    });
  });

  describe('Multiple Opponents', () => {
    it('detected when 2+ hostiles within melee range', () => {
      const suggestions = SpatialDetector.evaluate(
        { id: "a1", x: 0, y: 0 },
        { id: "t1", x: 3, y: 0, rotation: 0 },
        { hostileTokens: [
          { id: "a1", x: 0, y: 0 },
          { id: "a2", x: 2, y: 0 }, // within 5 feet
        ]}
      );
      expect(suggestions.some(s => s.conditionId === "multipleOpponents")).toBe(true);
    });

    it('not detected when only the attacker is nearby', () => {
      const suggestions = SpatialDetector.evaluate(
        { id: "a1", x: 0, y: 0 },
        { id: "t1", x: 3, y: 0, rotation: 0 },
        { hostileTokens: [{ id: "a1", x: 0, y: 0 }] }
      );
      expect(suggestions.some(s => s.conditionId === "multipleOpponents")).toBe(false);
    });
  });

  describe('computeAngle()', () => {
    it('directly in front = 0°', () => {
      // Target faces right (rotation 0), attacker is to the right
      const angle = SpatialDetector.computeAngle({ x: 10, y: 0 }, { x: 0, y: 0, rotation: 0 });
      expect(angle).toBe(0);
    });

    it('directly behind = 180°', () => {
      const angle = SpatialDetector.computeAngle({ x: -10, y: 0 }, { x: 0, y: 0, rotation: 0 });
      expect(angle).toBe(180);
    });
  });

  describe('computeDistance()', () => {
    it('calculates Euclidean distance', () => {
      expect(SpatialDetector.computeDistance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
    });

    it('same position = 0', () => {
      expect(SpatialDetector.computeDistance({ x: 5, y: 5 }, { x: 5, y: 5 })).toBe(0);
    });
  });

  describe('custom evaluator', () => {
    it('can register and evaluate custom conditions', () => {
      SpatialDetector.register("customTest", {
        label: "Custom",
        evaluator: () => true,
      });
      const suggestions = SpatialDetector.evaluate({}, {});
      expect(suggestions.some(s => s.conditionId === "customTest")).toBe(true);
    });
  });

  describe('evaluate() error handling', () => {
    it('skips evaluators that throw', () => {
      SpatialDetector.register("broken", {
        label: "Broken",
        evaluator: () => { throw new Error("kaboom"); },
      });
      // Should not throw, just skip the broken evaluator
      const suggestions = SpatialDetector.evaluate(
        { x: 0, y: 0, elevation: 20 },
        { x: 0, y: 0, elevation: 0, rotation: 0 }
      );
      expect(suggestions.some(s => s.conditionId === "broken")).toBe(false);
      expect(suggestions.some(s => s.conditionId === "highGround")).toBe(true);
    });
  });
});
