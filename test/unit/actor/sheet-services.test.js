import { HealthTrackRenderer } from '../../../module/actor/sheet-services/health-track-renderer.js';
import { PoolDisplayRenderer } from '../../../module/actor/sheet-services/pool-display-renderer.js';
import { BackgroundsRenderer } from '../../../module/actor/sheet-services/backgrounds-renderer.js';

function makeLevels(markedUpTo = -1, damageType = "L") {
  return Array.from({ length: 7 }, (_, i) => ({
    index: i,
    name: ["Bruised", "Hurt", "Injured", "Wounded", "Mauled", "Crippled", "Incapacitated"][i],
    penalty: [0, -1, -1, -2, -2, -5, 0][i],
    damageType: i <= markedUpTo ? damageType : null,
    marked: i <= markedUpTo,
  }));
}

describe('HealthTrackRenderer', () => {
  describe('buildRenderData()', () => {
    it('returns 7 levels with correct CSS classes', () => {
      const actor = { system: { miscellaneous: { health: { levels: makeLevels(2, "L"), derived: { currentPenalty: -1, totalDamage: 3 } } } } };
      const data = HealthTrackRenderer.buildRenderData(actor);

      expect(data.hasHealth).toBe(true);
      expect(data.levels).toHaveLength(7);
      expect(data.levels[0].cssClass).toBe("health-lethal");
      expect(data.levels[1].cssClass).toBe("health-lethal");
      expect(data.levels[2].cssClass).toBe("health-lethal");
      expect(data.levels[3].cssClass).toBe("health-empty");
    });

    it('handles bashing damage class', () => {
      const actor = { system: { miscellaneous: { health: { levels: makeLevels(0, "B"), derived: {} } } } };
      const data = HealthTrackRenderer.buildRenderData(actor);
      expect(data.levels[0].cssClass).toBe("health-bashing");
    });

    it('handles aggravated damage class', () => {
      const actor = { system: { miscellaneous: { health: { levels: makeLevels(0, "A"), derived: {} } } } };
      const data = HealthTrackRenderer.buildRenderData(actor);
      expect(data.levels[0].cssClass).toBe("health-aggravated");
    });

    it('returns empty for actor without health', () => {
      const data = HealthTrackRenderer.buildRenderData({ system: {} });
      expect(data.hasHealth).toBe(false);
      expect(data.levels).toHaveLength(0);
    });
  });
});

describe('PoolDisplayRenderer', () => {
  describe('compute()', () => {
    it('computes melee-attack pool', () => {
      const result = PoolDisplayRenderer.compute(
        "melee-attack",
        { dexterity: 3 },
        { melee: 3 }
      );
      expect(result.pool).toBe(6);
      expect(result.components).toHaveLength(2);
      expect(result.label).toBe("Dex + Melee");
    });

    it('applies wound penalty', () => {
      const result = PoolDisplayRenderer.compute(
        "dodge",
        { dexterity: 3 },
        { athletics: 2 },
        -2
      );
      expect(result.basePool).toBe(5);
      expect(result.pool).toBe(3);
      expect(result.penalty).toBe(-2);
    });

    it('clamps pool at 0', () => {
      const result = PoolDisplayRenderer.compute("dodge", { dexterity: 1 }, { athletics: 1 }, -5);
      expect(result.pool).toBe(0);
    });

    it('returns 0 for unknown pool name', () => {
      const result = PoolDisplayRenderer.compute("unknown", {}, {});
      expect(result.pool).toBe(0);
    });

    it('computes initiative pool', () => {
      const result = PoolDisplayRenderer.compute("initiative", { dexterity: 3, wits: 4 }, {});
      expect(result.pool).toBe(7);
    });
  });

  describe('POOL_FORMULAS', () => {
    it('has 6 standard formulas', () => {
      expect(Object.keys(PoolDisplayRenderer.POOL_FORMULAS)).toHaveLength(6);
    });
  });
});

describe('BackgroundsRenderer', () => {
  describe('buildRenderData()', () => {
    it('returns background entries with render info', () => {
      const actor = {
        system: {
          backgrounds: [
            { name: "Resources", rating: 3, notes: "Inheritance" },
            { name: "Device", rating: 2, linked_item_id: "item-123" },
          ],
        },
      };
      const data = BackgroundsRenderer.buildRenderData(actor);
      expect(data).toHaveLength(2);
      expect(data[0].name).toBe("Resources");
      expect(data[0].hasLinkedItem).toBe(false);
      expect(data[1].name).toBe("Device");
      expect(data[1].hasLinkedItem).toBe(true);
      expect(data[1].linkedItemId).toBe("item-123");
    });

    it('returns empty for actor without backgrounds', () => {
      expect(BackgroundsRenderer.buildRenderData({ system: {} })).toHaveLength(0);
    });
  });

  describe('hasLinkedItem()', () => {
    it('true when linked_item_id present', () => {
      expect(BackgroundsRenderer.hasLinkedItem({ linked_item_id: "abc" })).toBe(true);
    });

    it('false when no linked_item_id', () => {
      expect(BackgroundsRenderer.hasLinkedItem({ name: "Test" })).toBe(false);
    });
  });
});
