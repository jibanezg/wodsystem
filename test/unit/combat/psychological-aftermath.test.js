import { CombatTraumaHandler } from '../../../module/combat/domain/combat-trauma-handler.js';

let _rollQueue = [];
global.WodDicePool = {
  roll: vi.fn(async (ctx) => {
    if (_rollQueue.length > 0) return _rollQueue.shift();
    return { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: ctx.pool, finalDifficulty: ctx.difficulty };
  }),
};

function makeAttacker(overrides = {}) {
  return {
    id: "attacker-1",
    name: overrides.name ?? "Mage",
    type: overrides.type ?? "Mage",
    system: {
      attributes: { willpower: overrides.willpower ?? 5 },
      flaws: overrides.flaws ?? [],
    },
  };
}

function makeDamageResult(overrides = {}) {
  return {
    actorId: "target-1",
    damageApplied: 5,
    damageType: "L",
    wasIncapacitated: overrides.wasIncapacitated ?? false,
    isDead: overrides.isDead ?? false,
    wasStunned: false,
    isUnconscious: false,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  _rollQueue = [];
});

describe('CombatTraumaHandler', () => {

  describe('evaluate()', () => {
    it('returns null when setting is disabled', () => {
      const result = CombatTraumaHandler.evaluate(
        makeDamageResult({ wasIncapacitated: true }),
        makeAttacker(),
        { psychologicalAftermathEnabled: false }
      );
      expect(result).toBeNull();
    });

    it('returns null when no incapacitation or death', () => {
      const result = CombatTraumaHandler.evaluate(
        makeDamageResult({ wasIncapacitated: false, isDead: false }),
        makeAttacker(),
        { psychologicalAftermathEnabled: true }
      );
      expect(result).toBeNull();
    });

    it('triggers on incapacitation', () => {
      const result = CombatTraumaHandler.evaluate(
        makeDamageResult({ wasIncapacitated: true }),
        makeAttacker(),
        { psychologicalAftermathEnabled: true }
      );
      expect(result.triggered).toBe(true);
      expect(result.outcome).toBe("incapacitated");
    });

    it('triggers on death', () => {
      const result = CombatTraumaHandler.evaluate(
        makeDamageResult({ isDead: true }),
        makeAttacker(),
        { psychologicalAftermathEnabled: true }
      );
      expect(result.triggered).toBe(true);
      expect(result.outcome).toBe("killed");
    });

    it('death takes precedence over incapacitation', () => {
      const result = CombatTraumaHandler.evaluate(
        makeDamageResult({ wasIncapacitated: true, isDead: true }),
        makeAttacker(),
        { psychologicalAftermathEnabled: true }
      );
      expect(result.outcome).toBe("killed");
    });

    it('includes attacker name and target id', () => {
      const result = CombatTraumaHandler.evaluate(
        makeDamageResult({ wasIncapacitated: true }),
        makeAttacker({ name: "John" }),
        { psychologicalAftermathEnabled: true }
      );
      expect(result.attackerName).toBe("John");
      expect(result.targetId).toBe("target-1");
    });

    it('includes willpower pool', () => {
      const result = CombatTraumaHandler.evaluate(
        makeDamageResult({ wasIncapacitated: true }),
        makeAttacker({ willpower: 7 }),
        { psychologicalAftermathEnabled: true }
      );
      expect(result.willpowerPool).toBe(7);
    });

    it('flags Mage attacker for Resonance note', () => {
      const result = CombatTraumaHandler.evaluate(
        makeDamageResult({ wasIncapacitated: true }),
        makeAttacker({ type: "Mage" }),
        { psychologicalAftermathEnabled: true }
      );
      expect(result.isMage).toBe(true);
      expect(result.resonanceNote).toBe(true);
    });

    it('flags Technocrat attacker for Resonance note', () => {
      const result = CombatTraumaHandler.evaluate(
        makeDamageResult({ wasIncapacitated: true }),
        makeAttacker({ type: "Technocrat" }),
        { psychologicalAftermathEnabled: true }
      );
      expect(result.isMage).toBe(true);
    });

    it('no Resonance note for non-Mage attacker', () => {
      const result = CombatTraumaHandler.evaluate(
        makeDamageResult({ wasIncapacitated: true }),
        makeAttacker({ type: "Mortal" }),
        { psychologicalAftermathEnabled: true }
      );
      expect(result.isMage).toBe(false);
      expect(result.resonanceNote).toBe(false);
    });
  });

  // --- Flaw detection ---

  describe('Flaw detection', () => {
    it('detects Berserker flaw', () => {
      const result = CombatTraumaHandler.evaluate(
        makeDamageResult({ wasIncapacitated: true }),
        makeAttacker({ flaws: [{ name: "Berserker" }] }),
        { psychologicalAftermathEnabled: true }
      );
      expect(result.flaws).toContain("berserker");
    });

    it('detects Icy flaw', () => {
      const result = CombatTraumaHandler.evaluate(
        makeDamageResult({ wasIncapacitated: true }),
        makeAttacker({ flaws: [{ name: "Icy" }] }),
        { psychologicalAftermathEnabled: true }
      );
      expect(result.flaws).toContain("icy");
    });

    it('detects PTSD flaw', () => {
      const result = CombatTraumaHandler.evaluate(
        makeDamageResult({ wasIncapacitated: true }),
        makeAttacker({ flaws: [{ name: "PTSD" }] }),
        { psychologicalAftermathEnabled: true }
      );
      expect(result.flaws).toContain("ptsd");
    });

    it('detects multiple flaws', () => {
      const result = CombatTraumaHandler.evaluate(
        makeDamageResult({ wasIncapacitated: true }),
        makeAttacker({ flaws: [{ name: "Berserker" }, { name: "PTSD" }] }),
        { psychologicalAftermathEnabled: true }
      );
      expect(result.flaws).toHaveLength(2);
    });

    it('case-insensitive flaw matching', () => {
      const result = CombatTraumaHandler.evaluate(
        makeDamageResult({ wasIncapacitated: true }),
        makeAttacker({ flaws: [{ name: "bErSeRkEr" }] }),
        { psychologicalAftermathEnabled: true }
      );
      expect(result.flaws).toContain("berserker");
    });

    it('empty flaws when none match', () => {
      const result = CombatTraumaHandler.evaluate(
        makeDamageResult({ wasIncapacitated: true }),
        makeAttacker({ flaws: [{ name: "Short Fuse" }] }),
        { psychologicalAftermathEnabled: true }
      );
      expect(result.flaws).toHaveLength(0);
    });

    it('handles string flaws array', () => {
      const result = CombatTraumaHandler.evaluate(
        makeDamageResult({ wasIncapacitated: true }),
        makeAttacker({ flaws: ["Icy", "Something Else"] }),
        { psychologicalAftermathEnabled: true }
      );
      expect(result.flaws).toContain("icy");
    });
  });

  // --- Willpower roll ---

  describe('rollWillpower()', () => {
    it('rolls Willpower pool at given difficulty', async () => {
      _rollQueue = [{ successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 5, finalDifficulty: 6 }];
      const result = await CombatTraumaHandler.rollWillpower(5, 6);

      expect(WodDicePool.roll).toHaveBeenCalledWith(expect.objectContaining({ pool: 5, difficulty: 6 }));
      expect(result.successes).toBe(3);
      expect(result.botch).toBe(false);
    });

    it('defaults to difficulty 6', async () => {
      _rollQueue = [{ successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 4, finalDifficulty: 6 }];
      await CombatTraumaHandler.rollWillpower(4);

      expect(WodDicePool.roll).toHaveBeenCalledWith(expect.objectContaining({ difficulty: 6 }));
    });

    it('reports botch', async () => {
      _rollQueue = [{ successes: 0, ones: 2, botch: true, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 7 }];
      const result = await CombatTraumaHandler.rollWillpower(3, 7);

      expect(result.botch).toBe(true);
      expect(result.successes).toBe(0);
    });
  });
});
