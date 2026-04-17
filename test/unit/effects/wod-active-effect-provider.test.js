import { WodActiveEffectProvider } from '../../../module/effects/wod-active-effect-provider.js';

function makeEffect(name, changes, disabled = false) {
  return { name, changes, disabled, id: `effect-${name}` };
}

describe('WodActiveEffectProvider', () => {
  const provider = new WodActiveEffectProvider();

  describe('getModifiers (self-directed)', () => {
    it('returns empty array with no effects', () => {
      const snapshot = { effects: [] };
      expect(provider.getModifiers(snapshot, {})).toEqual([]);
    });

    it('extracts dice modifier from system.modifiers.pool change', () => {
      const snapshot = { effects: [
        makeEffect("Intoxicated", [{ key: "system.modifiers.pool", value: -1, direction: "self" }]),
      ]};
      const result = provider.getModifiers(snapshot, {});
      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(-1);
      expect(result[0].type).toBe("dice");
      expect(result[0].source).toBe("Intoxicated");
    });

    it('extracts difficulty modifier from system.modifiers.difficulty change', () => {
      const snapshot = { effects: [
        makeEffect("Blinded", [{ key: "system.modifiers.difficulty", value: 2, direction: "self" }]),
      ]};
      const result = provider.getModifiers(snapshot, {});
      expect(result[0].value).toBe(2);
      expect(result[0].type).toBe("difficulty");
    });

    it('skips disabled effects', () => {
      const snapshot = { effects: [
        makeEffect("Disabled", [{ key: "system.modifiers.pool", value: -3, direction: "self" }], true),
      ]};
      expect(provider.getModifiers(snapshot, {})).toEqual([]);
    });

    it('skips changes with unrecognized keys', () => {
      const snapshot = { effects: [
        makeEffect("Unknown", [{ key: "system.foo.bar", value: 5, direction: "self" }]),
      ]};
      expect(provider.getModifiers(snapshot, {})).toEqual([]);
    });

    it('skips opponent-directed changes', () => {
      const snapshot = { effects: [
        makeEffect("Stunned", [{ key: "system.modifiers.difficulty", value: -2, direction: "opponent" }]),
      ]};
      expect(provider.getModifiers(snapshot, {})).toEqual([]);
    });

    it('treats missing direction as "self"', () => {
      const snapshot = { effects: [
        makeEffect("Wounded", [{ key: "system.modifiers.pool", value: -2 }]),
      ]};
      const result = provider.getModifiers(snapshot, {});
      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(-2);
    });

    it('combines modifiers from multiple effects', () => {
      const snapshot = { effects: [
        makeEffect("Wound", [{ key: "system.modifiers.pool", value: -2 }]),
        makeEffect("Drug", [{ key: "system.modifiers.pool", value: -1 }]),
      ]};
      const result = provider.getModifiers(snapshot, {});
      expect(result).toHaveLength(2);
      expect(result.reduce((sum, m) => sum + m.value, 0)).toBe(-3);
    });
  });

  describe('getOpponentModifiers (opponent-directed)', () => {
    it('returns empty array with no effects', () => {
      expect(provider.getOpponentModifiers({ effects: [] }, {})).toEqual([]);
    });

    it('extracts opponent-directed modifier', () => {
      const snapshot = { effects: [
        makeEffect("Stunned", [{ key: "system.modifiers.difficulty", value: -2, direction: "opponent" }]),
      ]};
      const result = provider.getOpponentModifiers(snapshot, {});
      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(-2);
      expect(result[0].type).toBe("difficulty");
    });

    it('skips self-directed changes', () => {
      const snapshot = { effects: [
        makeEffect("Blinded", [{ key: "system.modifiers.difficulty", value: 2, direction: "self" }]),
      ]};
      expect(provider.getOpponentModifiers(snapshot, {})).toEqual([]);
    });

    it('filters opponent-melee for ranged attacks', () => {
      const snapshot = { effects: [
        makeEffect("KnockedDown", [{ key: "system.modifiers.difficulty", value: -2, direction: "opponent-melee" }]),
      ]};
      // Ranged attack should NOT get melee-only bonus
      const result = provider.getOpponentModifiers(snapshot, { attackType: "ranged" });
      expect(result).toEqual([]);
    });

    it('includes opponent-melee for melee attacks', () => {
      const snapshot = { effects: [
        makeEffect("KnockedDown", [{ key: "system.modifiers.difficulty", value: -2, direction: "opponent-melee" }]),
      ]};
      const result = provider.getOpponentModifiers(snapshot, { attackType: "melee" });
      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(-2);
    });

    it('filters opponent-ranged for melee attacks', () => {
      const snapshot = { effects: [
        makeEffect("KnockedDown", [{ key: "system.modifiers.difficulty", value: 2, direction: "opponent-ranged" }]),
      ]};
      const result = provider.getOpponentModifiers(snapshot, { attackType: "melee" });
      expect(result).toEqual([]);
    });

    it('includes opponent-ranged for ranged attacks', () => {
      const snapshot = { effects: [
        makeEffect("KnockedDown", [{ key: "system.modifiers.difficulty", value: 2, direction: "opponent-ranged" }]),
      ]};
      const result = provider.getOpponentModifiers(snapshot, { attackType: "ranged" });
      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(2);
    });

    it('generic opponent applies to both melee and ranged', () => {
      const snapshot = { effects: [
        makeEffect("Immobilized", [{ key: "system.modifiers.difficulty", value: -2, direction: "opponent" }]),
      ]};
      expect(provider.getOpponentModifiers(snapshot, { attackType: "melee" })).toHaveLength(1);
      expect(provider.getOpponentModifiers(snapshot, { attackType: "ranged" })).toHaveLength(1);
    });

    it('combines multiple opponent modifiers from multiple effects', () => {
      const snapshot = { effects: [
        makeEffect("Stunned", [{ key: "system.modifiers.difficulty", value: -2, direction: "opponent" }]),
        makeEffect("Flanked", [{ key: "system.modifiers.difficulty", value: -1, direction: "opponent-melee" }]),
      ]};
      const result = provider.getOpponentModifiers(snapshot, { attackType: "melee" });
      expect(result).toHaveLength(2);
    });
  });
});
