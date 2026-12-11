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
    // Foundry: rotation 0 = facing south (down the screen, +y)
    it('directly in front = 0° (unrotated token faces down)', () => {
      expect(SpatialDetector.computeAngle({ x: 0, y: 10 }, { x: 0, y: 0, rotation: 0 })).toBe(0);
    });

    it('directly behind = 180°', () => {
      expect(SpatialDetector.computeAngle({ x: 0, y: -10 }, { x: 0, y: 0, rotation: 0 })).toBe(180);
    });

    it('beside = 90° (flank)', () => {
      expect(SpatialDetector.computeAngle({ x: 10, y: 0 }, { x: 0, y: 0, rotation: 0 })).toBe(90);
      expect(SpatialDetector.computeAngle({ x: -10, y: 0 }, { x: 0, y: 0, rotation: 0 })).toBe(90);
    });

    it('rotation turns the facing clockwise: rotation 90 faces west', () => {
      expect(SpatialDetector.computeAngle({ x: -10, y: 0 }, { x: 0, y: 0, rotation: 90 })).toBe(0);
      expect(SpatialDetector.computeAngle({ x: 10, y: 0 }, { x: 0, y: 0, rotation: 90 })).toBe(180);
    });

    it('rotation 180 faces north', () => {
      expect(SpatialDetector.computeAngle({ x: 0, y: -10 }, { x: 0, y: 0, rotation: 180 })).toBe(0);
    });
  });

  describe('flank / rear with real token positions', () => {
    const grid = 100;
    const tok = (gx, gy, rotation = 0) => ({ x: gx * grid, y: gy * grid, width: 1, height: 1, rotation });
    const ids = (a, t) => SpatialDetector.evaluate(SpatialDetector.tokenPoint(a, grid), SpatialDetector.tokenPoint(t, grid))
      .map(s => s.conditionId);

    it('in front: neither', () => {
      expect(ids(tok(5, 6), tok(5, 5))).not.toEqual(expect.arrayContaining(["flanked"]));
      expect(ids(tok(5, 6), tok(5, 5))).not.toContain("rearExposed");
    });
    it('beside: flanked', () => expect(ids(tok(6, 5), tok(5, 5))).toContain("flanked"));
    it('behind: rear', () => expect(ids(tok(5, 4), tok(5, 5))).toContain("rearExposed"));
    it('diagonal behind: rear', () => expect(ids(tok(6, 4), tok(5, 5))).toContain("rearExposed"));
    it('a large target is measured from its center', () => {
      const big = { x: 500, y: 500, width: 2, height: 2, rotation: 0 }; // center (600, 600)
      expect(ids(tok(5.5, 7), big)).not.toContain("flanked"); // straight below the center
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
