/**
 * Smoke test — confirms the test harness works.
 * If this passes, Vitest + Foundry mocks are correctly configured.
 */

describe('Test Harness', () => {
  it('runs a trivial assertion', () => {
    expect(true).toBe(true);
  });

  it('has Foundry global mocks available', () => {
    expect(global.game).toBeDefined();
    expect(global.game.actors).toBeDefined();
    expect(global.game.settings.get).toBeDefined();
    expect(global.game.i18n.localize).toBeDefined();
  });

  it('game.i18n.localize returns the key as-is', () => {
    expect(game.i18n.localize('WODSYSTEM.Test')).toBe('WODSYSTEM.Test');
  });

  it('Roll class exists and can be instantiated', () => {
    const roll = new Roll('2d10');
    expect(roll.formula).toBe('2d10');
  });

  it('foundry.utils.deepClone works', () => {
    const original = { a: 1, b: { c: 2 } };
    const clone = foundry.utils.deepClone(original);
    expect(clone).toEqual(original);
    expect(clone).not.toBe(original);
    expect(clone.b).not.toBe(original.b);
  });

  it('Actor stub can be created', () => {
    const actor = new Actor({ name: 'Test Mage', type: 'Mage', system: { arete: 3 } });
    expect(actor.name).toBe('Test Mage');
    expect(actor.type).toBe('Mage');
    expect(actor.system.arete).toBe(3);
  });

  it('CONST.ACTIVE_EFFECT_MODES is available', () => {
    expect(CONST.ACTIVE_EFFECT_MODES.ADD).toBe(2);
  });

  it('vi.fn() mocks work for game.settings', () => {
    game.settings.get.mockReturnValueOnce(true);
    expect(game.settings.get('wodsystem', 'swiftMode')).toBe(true);
    expect(game.settings.get).toHaveBeenCalledWith('wodsystem', 'swiftMode');
  });
});
