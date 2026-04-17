import { WoundPenaltyProvider } from '../../../module/effects/wound-penalty-provider.js';

function makeSnapshot(currentPenalty, isIncapacitated = false) {
  return {
    system: {
      miscellaneous: {
        health: {
          derived: { currentPenalty, isIncapacitated },
        },
      },
    },
  };
}

describe('WoundPenaltyProvider', () => {
  const provider = new WoundPenaltyProvider();

  it('returns empty array when healthy (penalty 0)', () => {
    const snapshot = makeSnapshot(0);
    expect(provider.getModifiers(snapshot, {})).toEqual([]);
  });

  it('returns -1 dice modifier at Hurt level', () => {
    const result = provider.getModifiers(makeSnapshot(-1), {});
    expect(result).toHaveLength(1);
    expect(result[0].value).toBe(-1);
    expect(result[0].type).toBe("dice");
    expect(result[0].source).toBe("WoundPenalty");
  });

  it('returns -1 dice modifier at Injured level', () => {
    const result = provider.getModifiers(makeSnapshot(-1), {});
    expect(result[0].value).toBe(-1);
  });

  it('returns -2 dice modifier at Wounded level', () => {
    const result = provider.getModifiers(makeSnapshot(-2), {});
    expect(result[0].value).toBe(-2);
  });

  it('returns -2 dice modifier at Mauled level', () => {
    const result = provider.getModifiers(makeSnapshot(-2), {});
    expect(result[0].value).toBe(-2);
  });

  it('returns -5 dice modifier at Crippled level', () => {
    const result = provider.getModifiers(makeSnapshot(-5), {});
    expect(result[0].value).toBe(-5);
  });

  it('returns empty array when incapacitated (cannot act)', () => {
    const snapshot = makeSnapshot(-5, true);
    expect(provider.getModifiers(snapshot, {})).toEqual([]);
  });

  it('returns empty array when health data is missing', () => {
    expect(provider.getModifiers({ system: {} }, {})).toEqual([]);
  });

  it('returns empty array when derived is missing', () => {
    const snapshot = { system: { miscellaneous: { health: {} } } };
    expect(provider.getModifiers(snapshot, {})).toEqual([]);
  });

  it('returns empty array for positive penalty (should not happen but defensive)', () => {
    expect(provider.getModifiers(makeSnapshot(1), {})).toEqual([]);
  });

  it('has correct label from i18n', () => {
    const result = provider.getModifiers(makeSnapshot(-2), {});
    expect(result[0].label).toBe("WODSYSTEM.Effects.WoundPenalty");
  });
});
