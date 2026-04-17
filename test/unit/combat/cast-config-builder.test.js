import { CastConfigBuilder } from '../../../module/combat/ui/cast-config-builder.js';

function makeSnapshot(overrides = {}) {
  return {
    capabilities: {
      canCastEffects: overrides.canCastEffects ?? true,
      requiresInstrumentsToCast: overrides.requiresInstruments ?? false,
      aretePool: overrides.arete ?? 3,
    },
    system: {
      arete: overrides.arete ?? 3,
    },
    items: overrides.items ?? [],
  };
}

function makeInstrument(overrides = {}) {
  return {
    id: overrides.id ?? "inst-1",
    name: overrides.name ?? "Wand",
    source: "item",
    isPersonalized: overrides.isPersonalized ?? false,
    isUnique: overrides.isUnique ?? false,
    sphereAffinity: overrides.sphereAffinity ?? null,
  };
}

describe('CastConfigBuilder', () => {

  describe('checkEligibility()', () => {
    it('can cast when canCastEffects is true', () => {
      expect(CastConfigBuilder.checkEligibility(makeSnapshot()).canCast).toBe(true);
    });

    it('cannot cast when canCastEffects is false', () => {
      const result = CastConfigBuilder.checkEligibility(makeSnapshot({ canCastEffects: false }));
      expect(result.canCast).toBe(false);
      expect(result.reason).toContain("cannot cast");
    });
  });

  describe('requiresInstruments()', () => {
    it('false for Mage', () => {
      expect(CastConfigBuilder.requiresInstruments(makeSnapshot())).toBe(false);
    });

    it('true for Technocrat', () => {
      expect(CastConfigBuilder.requiresInstruments(makeSnapshot({ requiresInstruments: true }))).toBe(true);
    });
  });

  describe('getInstruments()', () => {
    it('returns instruments from actor items', () => {
      const actor = {
        items: [
          { id: "i1", name: "Crystal Ball", system: { instrument: { isInstrument: true, isUnique: true } } },
          { id: "i2", name: "Sword", system: { instrument: { isInstrument: false } } },
          { id: "i3", name: "Ring", system: { instrument: { isInstrument: true, sphereAffinity: "forces" } } },
        ],
      };
      const instruments = CastConfigBuilder.getInstruments(actor);
      expect(instruments).toHaveLength(2);
      expect(instruments[0].name).toBe("Crystal Ball");
      expect(instruments[0].isUnique).toBe(true);
      expect(instruments[1].sphereAffinity).toBe("forces");
    });

    it('returns empty when no instruments', () => {
      expect(CastConfigBuilder.getInstruments({ items: [] })).toHaveLength(0);
    });
  });

  describe('computeInstrumentBonus()', () => {
    it('no bonus for standard instrument', () => {
      const result = CastConfigBuilder.computeInstrumentBonus([makeInstrument()], []);
      expect(result.bonus).toBe(0);
    });

    it('-1 for personalized', () => {
      const result = CastConfigBuilder.computeInstrumentBonus(
        [makeInstrument({ isPersonalized: true })], []
      );
      expect(result.bonus).toBe(-1);
    });

    it('-1 for unique', () => {
      const result = CastConfigBuilder.computeInstrumentBonus(
        [makeInstrument({ isUnique: true })], []
      );
      expect(result.bonus).toBe(-1);
    });

    it('-1 for specialized (sphere match)', () => {
      const result = CastConfigBuilder.computeInstrumentBonus(
        [makeInstrument({ sphereAffinity: "forces" })],
        ["forces"]
      );
      expect(result.bonus).toBe(-1);
    });

    it('-2 for unique + specialized (stacking)', () => {
      const result = CastConfigBuilder.computeInstrumentBonus(
        [makeInstrument({ isUnique: true, sphereAffinity: "forces" })],
        ["forces"]
      );
      expect(result.bonus).toBe(-2);
    });

    it('caps at -3', () => {
      const result = CastConfigBuilder.computeInstrumentBonus([
        makeInstrument({ isUnique: true, sphereAffinity: "forces" }),
        makeInstrument({ id: "i2", name: "Staff", isUnique: true, sphereAffinity: "life" }),
      ], ["forces", "life"]);
      // -2 + -2 = -4, but capped at -3
      expect(result.bonus).toBe(-3);
    });

    it('no bonus if sphere affinity does not match selected spheres', () => {
      const result = CastConfigBuilder.computeInstrumentBonus(
        [makeInstrument({ sphereAffinity: "forces" })],
        ["life"]
      );
      expect(result.bonus).toBe(0);
    });
  });

  describe('buildDifficultyBreakdown()', () => {
    it('includes fast-cast penalty when in combat', () => {
      const result = CastConfigBuilder.buildDifficultyBreakdown({ isFastCast: true });
      expect(result.modifiers.some(m => m.label === "Fast-cast (combat)")).toBe(true);
      expect(result.totalModifier).toBe(1);
    });

    it('no fast-cast when weapon IS an instrument', () => {
      const result = CastConfigBuilder.buildDifficultyBreakdown({ isFastCast: true, isUsingFocusWeapon: true });
      expect(result.modifiers.some(m => m.label === "Fast-cast (combat)")).toBe(false);
    });

    it('includes Quintessence reduction (capped at -3)', () => {
      const result = CastConfigBuilder.buildDifficultyBreakdown({ quintessenceSpend: 5 });
      const qMod = result.modifiers.find(m => m.label === "Quintessence");
      expect(qMod.value).toBe(-3);
    });

    it('includes instrument bonus', () => {
      const result = CastConfigBuilder.buildDifficultyBreakdown({ instrumentBonus: -2 });
      expect(result.modifiers.some(m => m.label === "Instruments" && m.value === -2)).toBe(true);
    });
  });

  describe('buildSpellConfig()', () => {
    it('always sets requiresGmInput and requiresClassification', () => {
      const config = CastConfigBuilder.buildSpellConfig({});
      expect(config.requiresGmInput).toBe(true);
      expect(config.requiresClassification).toBe(true);
    });

    it('passes through cast mode', () => {
      expect(CastConfigBuilder.buildSpellConfig({ castMode: "vaf" }).castMode).toBe("vaf");
    });

    it('caps quintessence at 3', () => {
      expect(CastConfigBuilder.buildSpellConfig({ quintessenceSpend: 5 }).quintessenceSpent).toBe(3);
    });

    it('converts willpower spend to 0/1', () => {
      expect(CastConfigBuilder.buildSpellConfig({ willpowerSpend: true }).willpowerSpent).toBe(1);
      expect(CastConfigBuilder.buildSpellConfig({ willpowerSpend: false }).willpowerSpent).toBe(0);
    });
  });

  describe('getResolverMethod()', () => {
    it('maps cast modes to SpellResolver methods', () => {
      expect(CastConfigBuilder.getResolverMethod("effect")).toBe("resolveEffect");
      expect(CastConfigBuilder.getResolverMethod("vaf")).toBe("resolveViolenceAsFocus");
      expect(CastConfigBuilder.getResolverMethod("vem")).toBe("resolveViolenceEnhancesMagick");
      expect(CastConfigBuilder.getResolverMethod("mev")).toBe("resolveMagickEnhancesViolence");
    });

    it('defaults to resolveEffect for unknown mode', () => {
      expect(CastConfigBuilder.getResolverMethod("unknown")).toBe("resolveEffect");
    });
  });
});
