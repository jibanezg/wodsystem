import { ResourceGate } from '../../../module/items/resource-gate.js';

describe('ResourceGate', () => {

  describe('check()', () => {
    it('tier 0 = always available', () => {
      expect(ResourceGate.check(0, 0)).toBe("available");
      expect(ResourceGate.check(5, 0)).toBe("available");
    });

    it('resources >= tier + 1 = available (unlimited)', () => {
      expect(ResourceGate.check(4, 3)).toBe("available");
      expect(ResourceGate.check(10, 5)).toBe("available");
    });

    it('resources == tier = limited', () => {
      expect(ResourceGate.check(3, 3)).toBe("limited");
      expect(ResourceGate.check(5, 5)).toBe("limited");
    });

    it('resources < tier = unavailable', () => {
      expect(ResourceGate.check(2, 3)).toBe("unavailable");
      expect(ResourceGate.check(0, 1)).toBe("unavailable");
    });
  });

  describe('isMonthlyLimitReached()', () => {
    it('unlimited: never reached', () => {
      expect(ResourceGate.isMonthlyLimitReached(5, 3, 10)).toBe(false);
    });

    it('limited: reached after 1 acquisition', () => {
      expect(ResourceGate.isMonthlyLimitReached(3, 3, 0)).toBe(false);
      expect(ResourceGate.isMonthlyLimitReached(3, 3, 1)).toBe(true);
    });

    it('unavailable: always reached', () => {
      expect(ResourceGate.isMonthlyLimitReached(2, 5, 0)).toBe(true);
    });
  });

  describe('filterCatalog()', () => {
    const items = [
      { name: "Sword", system: { resource_tier: 2, hidden: false } },
      { name: "Nuke", system: { resource_tier: 10, hidden: true } },
      { name: "Knife", system: { resource_tier: 0 } },
    ];

    it('filters hidden items by default', () => {
      const result = ResourceGate.filterCatalog(items, 5);
      expect(result).toHaveLength(2);
      expect(result.map(r => r.item.name)).not.toContain("Nuke");
    });

    it('shows hidden items when showHidden=true', () => {
      const result = ResourceGate.filterCatalog(items, 5, { showHidden: true });
      expect(result).toHaveLength(3);
    });

    it('includes availability per item', () => {
      const result = ResourceGate.filterCatalog(items, 3);
      const sword = result.find(r => r.item.name === "Sword");
      const knife = result.find(r => r.item.name === "Knife");
      expect(sword.availability).toBe("available"); // resources 3 >= tier 2+1
      expect(knife.availability).toBe("available"); // tier 0
    });

    it('marks unavailable items', () => {
      const result = ResourceGate.filterCatalog(items, 1);
      const sword = result.find(r => r.item.name === "Sword");
      expect(sword.availability).toBe("unavailable"); // resources 1 < tier 2
    });
  });
});
