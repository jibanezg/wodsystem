import { WodCombatManager } from '../../../module/combat/wod-combat-manager.js';

describe('WodCombatManager — API surface', () => {
  const expectedMethods = ['resolveAction', 'getValidActions', 'startTurn', 'endTurn', 'abortAction'];

  for (const method of expectedMethods) {
    it(`${method}() exists as a static method`, () => {
      expect(typeof WodCombatManager[method]).toBe('function');
    });
  }

  it('has the expected public static methods', () => {
    for (const method of expectedMethods) {
      expect(typeof WodCombatManager[method]).toBe('function');
    }
  });
});
