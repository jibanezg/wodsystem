import { IEffectProvider } from '../../../module/effects/i-effect-provider.js';
import { EffectRegistry } from '../../../module/effects/effect-registry.js';

describe('IEffectProvider', () => {
  it('throws when getModifiers is called on base class', () => {
    const provider = new IEffectProvider();
    expect(() => provider.getModifiers({}, {})).toThrow("must be implemented");
  });

  it('returns empty array for getOpponentModifiers by default', () => {
    const provider = new IEffectProvider();
    expect(provider.getOpponentModifiers({}, {})).toEqual([]);
  });
});

describe('EffectRegistry', () => {
  let registry;

  beforeEach(() => {
    registry = new EffectRegistry();
  });

  describe('register()', () => {
    it('accepts a provider with getModifiers', () => {
      const provider = { getModifiers: vi.fn(() => []) };
      expect(() => registry.register(provider)).not.toThrow();
      expect(registry.providerCount).toBe(1);
    });

    it('throws if provider has no getModifiers method', () => {
      expect(() => registry.register({})).toThrow("must implement getModifiers");
    });

    it('throws if provider.getModifiers is not a function', () => {
      expect(() => registry.register({ getModifiers: "not a function" })).toThrow("must implement getModifiers");
    });

    it('registers multiple providers', () => {
      registry.register({ getModifiers: vi.fn(() => []) });
      registry.register({ getModifiers: vi.fn(() => []) });
      expect(registry.providerCount).toBe(2);
    });
  });

  describe('getModifiers()', () => {
    it('returns empty array with no providers', () => {
      expect(registry.getModifiers({}, {})).toEqual([]);
    });

    it('returns modifiers from a single provider', () => {
      const modifier = { source: "TestProvider", label: "Test", value: -2, type: "dice" };
      registry.register({ getModifiers: () => [modifier] });
      const result = registry.getModifiers({}, {});
      expect(result).toEqual([modifier]);
    });

    it('returns combined modifiers from multiple providers', () => {
      const mod1 = { source: "WoundPenalty", label: "Wound Penalty", value: -2, type: "dice" };
      const mod2 = { source: "Blinded", label: "Blinded", value: 2, type: "difficulty" };
      registry.register({ getModifiers: () => [mod1] });
      registry.register({ getModifiers: () => [mod2] });

      const result = registry.getModifiers({}, {});
      expect(result).toHaveLength(2);
      expect(result).toContainEqual(mod1);
      expect(result).toContainEqual(mod2);
    });

    it('passes snapshot and rollContext to each provider', () => {
      const mockProvider = { getModifiers: vi.fn(() => []) };
      registry.register(mockProvider);

      const snapshot = { id: "actor-1" };
      const rollContext = { rollType: "attack" };
      registry.getModifiers(snapshot, rollContext);

      expect(mockProvider.getModifiers).toHaveBeenCalledWith(snapshot, rollContext);
    });

    it('flattens results from providers returning multiple modifiers', () => {
      const mods = [
        { source: "A", label: "A", value: -1, type: "dice" },
        { source: "B", label: "B", value: 1, type: "difficulty" },
      ];
      registry.register({ getModifiers: () => mods });
      registry.register({ getModifiers: () => [{ source: "C", label: "C", value: -3, type: "dice" }] });

      const result = registry.getModifiers({}, {});
      expect(result).toHaveLength(3);
    });
  });

  describe('getOpponentModifiers()', () => {
    it('returns empty array with no providers', () => {
      expect(registry.getOpponentModifiers({}, {})).toEqual([]);
    });

    it('returns empty array when providers have no getOpponentModifiers', () => {
      registry.register({ getModifiers: () => [] });
      expect(registry.getOpponentModifiers({}, {})).toEqual([]);
    });

    it('returns opponent modifiers from providers that implement getOpponentModifiers', () => {
      const opponentMod = { source: "Stunned", label: "Target Stunned", value: -2, type: "difficulty" };
      registry.register({
        getModifiers: () => [],
        getOpponentModifiers: () => [opponentMod],
      });

      const result = registry.getOpponentModifiers({}, {});
      expect(result).toEqual([opponentMod]);
    });

    it('combines opponent modifiers from multiple providers', () => {
      const mod1 = { source: "Stunned", label: "Stunned", value: -2, type: "difficulty" };
      const mod2 = { source: "Flanked", label: "Flanked", value: -1, type: "difficulty" };
      registry.register({
        getModifiers: () => [],
        getOpponentModifiers: () => [mod1],
      });
      registry.register({
        getModifiers: () => [],
        getOpponentModifiers: () => [mod2],
      });

      const result = registry.getOpponentModifiers({}, {});
      expect(result).toHaveLength(2);
      expect(result).toContainEqual(mod1);
      expect(result).toContainEqual(mod2);
    });

    it('skips providers without getOpponentModifiers and includes those with it', () => {
      const opponentMod = { source: "Cover", label: "In Cover", value: 2, type: "difficulty" };
      registry.register({ getModifiers: () => [] }); // no getOpponentModifiers
      registry.register({
        getModifiers: () => [],
        getOpponentModifiers: () => [opponentMod],
      });

      const result = registry.getOpponentModifiers({}, {});
      expect(result).toEqual([opponentMod]);
    });
  });
});
