import { WheelHandler } from '../../../module/actor/sheet-services/wheel-handler.js';

describe('WheelHandler', () => {

  describe('getTypeFromIndex()', () => {
    it('0-9 = quintessence', () => {
      for (let i = 0; i < 10; i++) {
        expect(WheelHandler.getTypeFromIndex(i)).toBe("quintessence");
      }
    });

    it('10-19 = paradox', () => {
      for (let i = 10; i < 20; i++) {
        expect(WheelHandler.getTypeFromIndex(i)).toBe("paradox");
      }
    });
  });

  describe('computeNewValues() — quintessence', () => {
    it('clicking empty segment fills up to it', () => {
      const result = WheelHandler.computeNewValues(2, 0, 0);
      expect(result.quintessence).toBe(3); // fill segments 0, 1, 2
      expect(result.paradox).toBe(0);
    });

    it('clicking filled segment removes from it', () => {
      const result = WheelHandler.computeNewValues(2, 5, 0);
      expect(result.quintessence).toBe(2); // reduce to index 2 (segments 0, 1 remain)
    });

    it('clicking last filled segment removes it', () => {
      const result = WheelHandler.computeNewValues(4, 5, 0);
      expect(result.quintessence).toBe(4);
    });

    it('does not affect paradox', () => {
      const result = WheelHandler.computeNewValues(3, 2, 5);
      expect(result.paradox).toBe(5);
    });

    it('clamps at 0-10', () => {
      const result = WheelHandler.computeNewValues(9, 0, 0);
      expect(result.quintessence).toBe(10);
    });
  });

  describe('computeNewValues() — paradox', () => {
    it('clicking empty paradox segment fills up to it', () => {
      const result = WheelHandler.computeNewValues(12, 0, 0);
      expect(result.paradox).toBe(3); // paradox index 0, 1, 2
      expect(result.quintessence).toBe(0);
    });

    it('clicking filled paradox segment removes from it', () => {
      const result = WheelHandler.computeNewValues(11, 0, 5);
      expect(result.paradox).toBe(1);
    });

    it('does not affect quintessence', () => {
      const result = WheelHandler.computeNewValues(14, 7, 2);
      expect(result.quintessence).toBe(7);
    });
  });

  describe('buildRenderData()', () => {
    it('returns 20 segments', () => {
      const data = WheelHandler.buildRenderData(3, 2);
      expect(data.segments).toHaveLength(20);
    });

    it('first 10 are quintessence, last 10 are paradox', () => {
      const data = WheelHandler.buildRenderData(0, 0);
      expect(data.segments.slice(0, 10).every(s => s.type === "quintessence")).toBe(true);
      expect(data.segments.slice(10).every(s => s.type === "paradox")).toBe(true);
    });

    it('fills quintessence segments correctly', () => {
      const data = WheelHandler.buildRenderData(3, 0);
      expect(data.segments[0].filled).toBe(true);
      expect(data.segments[2].filled).toBe(true);
      expect(data.segments[3].filled).toBe(false);
    });

    it('fills paradox segments correctly', () => {
      const data = WheelHandler.buildRenderData(0, 2);
      expect(data.segments[10].filled).toBe(true);
      expect(data.segments[11].filled).toBe(true);
      expect(data.segments[12].filled).toBe(false);
    });

    it('both resources active simultaneously', () => {
      const data = WheelHandler.buildRenderData(5, 3);
      const filledQ = data.segments.filter(s => s.type === "quintessence" && s.filled).length;
      const filledP = data.segments.filter(s => s.type === "paradox" && s.filled).length;
      expect(filledQ).toBe(5);
      expect(filledP).toBe(3);
    });
  });
});
