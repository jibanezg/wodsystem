import { InitiativeService } from '../../../module/combat/domain/initiative-service.js';

function mockD10(value) {
  global.Roll = class MockRoll {
    constructor(formula) { this.formula = formula; }
    async evaluate() {
      this.dice = [{ results: [{ result: value }] }];
      this._total = value;
      return this;
    }
    get total() { return this._total; }
  };
}

afterEach(() => {
  global.Roll = class Roll {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.dice = [{ results: [] }]; this._total = 0; return this; }
    get total() { return this._total; }
  };
});

describe('InitiativeService', () => {
  describe('roll() — standard (Dex + Wits + 1d10)', () => {
    it('returns correct total: Dex + Wits + die', async () => {
      mockD10(7);
      const snapshot = { system: { attributes: { dexterity: 3, wits: 4 } } };
      const result = await InitiativeService.roll(snapshot);
      expect(result.total).toBe(14); // 3 + 4 + 7
      expect(result.dieResult).toBe(7);
      expect(result.bonus).toBe(7); // Dex + Wits
    });

    it('formula string includes Dex and Wits', async () => {
      mockD10(5);
      const snapshot = { system: { attributes: { dexterity: 2, wits: 3 } } };
      const result = await InitiativeService.roll(snapshot);
      expect(result.formula).toContain("Dex 2");
      expect(result.formula).toContain("Wits 3");
      expect(result.formula).toContain("1d10");
    });

    it('handles missing attributes gracefully', async () => {
      mockD10(5);
      const snapshot = { system: { attributes: {} } };
      const result = await InitiativeService.roll(snapshot);
      expect(result.total).toBe(5); // 0 + 0 + 5
      expect(result.bonus).toBe(0);
    });

    it('handles missing system gracefully', async () => {
      mockD10(3);
      const snapshot = { system: {} };
      const result = await InitiativeService.roll(snapshot);
      expect(result.total).toBe(3);
    });

    it('uses Dexterity NOT Alertness', async () => {
      mockD10(1);
      const snapshot = { system: { attributes: { dexterity: 5, wits: 2, alertness: 10 } } };
      const result = await InitiativeService.roll(snapshot);
      // Should be 5 + 2 + 1 = 8, NOT 10 + anything
      expect(result.total).toBe(8);
    });

    it('does NOT modify the snapshot', async () => {
      mockD10(5);
      const snapshot = { system: { attributes: { dexterity: 3, wits: 2 } } };
      const original = JSON.stringify(snapshot);
      await InitiativeService.roll(snapshot);
      expect(JSON.stringify(snapshot)).toBe(original);
    });
  });

  describe('rollSpirit() — Willpower + 1d10', () => {
    it('uses Willpower instead of Dex + Wits', async () => {
      mockD10(6);
      const snapshot = { system: { attributes: { willpower: 8 } } };
      const result = await InitiativeService.rollSpirit(snapshot);
      expect(result.total).toBe(14); // 8 + 6
      expect(result.bonus).toBe(8);
    });

    it('formula mentions Willpower', async () => {
      mockD10(4);
      const snapshot = { system: { attributes: { willpower: 5 } } };
      const result = await InitiativeService.rollSpirit(snapshot);
      expect(result.formula).toContain("Willpower");
      expect(result.formula).not.toContain("Dex");
    });

    it('handles missing willpower', async () => {
      mockD10(3);
      const snapshot = { system: { attributes: {} } };
      const result = await InitiativeService.rollSpirit(snapshot);
      expect(result.total).toBe(3);
    });
  });
});
