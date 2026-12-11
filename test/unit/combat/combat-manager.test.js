import { WodCombatManager } from '../../../module/combat/wod-combat-manager.js';
import { CombatConditionApplicator } from '../../../module/combat/domain/combat-condition-applicator.js';

// Mock domain resolvers
vi.mock('../../../module/combat/domain/combat-resolver.js', () => ({
  CombatResolver: {
    resolve: vi.fn(async () => ({
      attackRoll: { successes: 3 }, defenseRoll: null, netSuccesses: 3,
      damageRoll: { successes: 2 }, soakRoll: null, netDamage: 2, damageType: "L",
    })),
  },
}));

vi.mock('../../../module/combat/domain/spell-resolver.js', () => ({
  SpellResolver: {
    resolveEffect: vi.fn(async () => ({ success: true, successes: 3, areteRoll: { successes: 3 }, paradoxGained: 0 })),
    resolveViolenceAsFocus: vi.fn(async () => ({ success: true })),
    resolveViolenceEnhancesMagick: vi.fn(async () => ({ success: true })),
    resolveMagickEnhancesViolence: vi.fn(async () => ({ success: true })),
  },
}));

vi.mock('../../../module/combat/domain/spirit-combat-resolver.js', () => ({
  SpiritCombatResolver: {
    resolve: vi.fn(async () => ({
      eligible: true, attackRoll: { successes: 3 }, netDamage: 2, damageType: "B",
    })),
  },
}));

vi.mock('../../../module/combat/narrator/combat-narrator.js', () => ({
  CombatNarrator: {
    reportResolution: vi.fn(async () => ({})),
    reportSpell: vi.fn(async () => ({})),
    reportBotch: vi.fn(async () => ({})),
    reportSpiritCombat: vi.fn(async () => ({})),
  },
}));

// Mock CombatConditionApplicator
vi.spyOn(CombatConditionApplicator, 'applyFromResult').mockResolvedValue([]);
vi.spyOn(CombatConditionApplicator, 'clearTurnConditions').mockResolvedValue([]);

const mockManager = {
  enableCoreEffect: vi.fn(async () => {}),
  disableCoreEffect: vi.fn(async () => {}),
  isCoreEffectEnabled: vi.fn(() => false),
};

function makeCombatant(overrides = {}) {
  return {
    id: "c1",
    actor: {
      id: "actor-1",
      name: "Test Actor",
      type: overrides.type ?? "Mage",
      system: {
        attributes: { dexterity: 3, willpower: 5, stamina: 2 },
        abilities: { melee: 3, brawl: 2 },
        spheres: overrides.spheres ?? {},
        arete: overrides.arete ?? 3,
        miscellaneous: { health: { derived: { currentPenalty: 0 }, levels: [] } },
      },
      items: overrides.items ?? [
        { type: "weapon", system: { equipped: true, weapon_category: "melee-blade" } },
        { type: "weapon", system: { equipped: true, weapon_category: "ranged-gun", clip: 6 } },
      ],
      effects: overrides.effects ?? [],
    },
    flags: { wodsystem: { turnLocked: overrides.turnLocked ?? false } },
  };
}

function makeTarget() {
  return {
    id: "target-1",
    name: "Target",
    type: "Mortal",
    system: {
      attributes: { stamina: 2 },
      miscellaneous: { health: { derived: {}, levels: [] } },
    },
    items: [], effects: [],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  game.wod.coreEffectsManager = mockManager;
  game.wod.actions = {
    has: vi.fn(() => true),
    get: vi.fn((id) => ({
      isAbortReaction: ["dodge", "block", "parry", "desperate-defense", "countermagick"].includes(id),
      execute: vi.fn(),
      label: `WODSYSTEM.Combat.Action.${id}`,
      buildAttackContext: vi.fn(() => ({ pool: 5, difficulty: 6 })),
      buildContext: vi.fn(() => ({})),
      buildDefenseContext: vi.fn(() => ({})),
    })),
    getAll: vi.fn(() => [
      { id: "attack-melee", label: "L", isAbortReaction: false },
      { id: "attack-cqc", label: "L", isAbortReaction: false },
      { id: "attack-ranged", label: "L", isAbortReaction: false },
      { id: "dodge", label: "L", isAbortReaction: true },
      { id: "block", label: "L", isAbortReaction: true },
      { id: "parry", label: "L", isAbortReaction: true },
      { id: "desperate-defense", label: "L", isAbortReaction: true },
      { id: "countermagick", label: "L", isAbortReaction: true },
      { id: "cast-effect", label: "L", isAbortReaction: false },
      { id: "spirit-attack", label: "L", isAbortReaction: false },
      { id: "move", label: "L", isAbortReaction: false },
      { id: "pass", label: "L", isAbortReaction: false },
    ]),
    size: 12,
  };
  game.combat = { system: { gmIntercept: false } };
  CombatConditionApplicator.applyFromResult.mockResolvedValue([]);
  CombatConditionApplicator.clearTurnConditions.mockResolvedValue([]);
});

describe('WodCombatManager', () => {

  describe('resolveAction() — routing', () => {
    it('routes pass action without resolver', async () => {
      const result = await WodCombatManager.resolveAction(makeCombatant(), { actionId: "pass" });
      expect(result.actionId).toBe("pass");
      expect(result.resolved).toBe(true);
    });

    it('routes move action without resolver', async () => {
      const result = await WodCombatManager.resolveAction(makeCombatant(), { actionId: "move" });
      expect(result.actionId).toBe("move");
      expect(result.resolved).toBe(true);
    });

    it('routes cast-effect to SpellResolver.resolveEffect', async () => {
      const { SpellResolver } = await import('../../../module/combat/domain/spell-resolver.js');
      await WodCombatManager.resolveAction(makeCombatant(), { actionId: "cast-effect" });
      expect(SpellResolver.resolveEffect).toHaveBeenCalled();
    });

    it('routes cast-effect with castMode=vaf to resolveViolenceAsFocus', async () => {
      const { SpellResolver } = await import('../../../module/combat/domain/spell-resolver.js');
      await WodCombatManager.resolveAction(makeCombatant(), {
        actionId: "cast-effect", castMode: "vaf", target: makeTarget(),
      });
      expect(SpellResolver.resolveViolenceAsFocus).toHaveBeenCalled();
    });

    it('routes spirit-attack to SpiritCombatResolver', async () => {
      const { SpiritCombatResolver } = await import('../../../module/combat/domain/spirit-combat-resolver.js');
      await WodCombatManager.resolveAction(
        makeCombatant({ type: "Spirit", spheres: { spirit: 3 } }),
        { actionId: "spirit-attack", target: makeTarget() }
      );
      expect(SpiritCombatResolver.resolve).toHaveBeenCalled();
    });

    it('routes melee attack to CombatResolver', async () => {
      const { CombatResolver } = await import('../../../module/combat/domain/combat-resolver.js');
      await WodCombatManager.resolveAction(makeCombatant(), {
        actionId: "attack-melee", target: makeTarget(),
      });
      expect(CombatResolver.resolve).toHaveBeenCalled();
    });

    it('returns error when attack has no target', async () => {
      const result = await WodCombatManager.resolveAction(makeCombatant(), {
        actionId: "attack-melee",
      });
      expect(result.error).toContain("requires a target");
    });
  });

  describe('resolveAction() — turn lock', () => {
    it('rejects non-abort action when turn-locked', async () => {
      const result = await WodCombatManager.resolveAction(
        makeCombatant({ turnLocked: true }),
        { actionId: "attack-melee", target: makeTarget() }
      );
      expect(result.error).toContain("Turn is locked");
    });

    it('allows abort reaction when turn-locked', async () => {
      const result = await WodCombatManager.resolveAction(
        makeCombatant({ turnLocked: true }),
        { actionId: "dodge" }
      );
      // Dodge is an abort reaction — should resolve, not be blocked
      expect(result.resolved).toBe(true);
      expect(result.defenseType).toBe("dodge");
    });
  });

  describe('resolveAction() — narration', () => {
    it('calls CombatNarrator.reportResolution for combat results', async () => {
      const { CombatNarrator } = await import('../../../module/combat/narrator/combat-narrator.js');
      await WodCombatManager.resolveAction(makeCombatant(), {
        actionId: "attack-melee", target: makeTarget(),
      });
      expect(CombatNarrator.reportResolution).toHaveBeenCalled();
    });

    it('calls CombatNarrator.reportSpell for cast-effect', async () => {
      const { CombatNarrator } = await import('../../../module/combat/narrator/combat-narrator.js');
      await WodCombatManager.resolveAction(makeCombatant(), { actionId: "cast-effect" });
      expect(CombatNarrator.reportSpell).toHaveBeenCalled();
    });
  });

  describe('resolveAction() — hooks', () => {
    it('emits ACTION_RESOLVED hook', async () => {
      await WodCombatManager.resolveAction(makeCombatant(), { actionId: "pass" });
      expect(Hooks.callAll).toHaveBeenCalledWith(
        "wod.combat.actionResolved",
        expect.objectContaining({ actionId: "pass" })
      );
    });
  });

  describe('resolveAction() — error handling', () => {
    it('catches resolver errors and returns error result', async () => {
      const { CombatResolver } = await import('../../../module/combat/domain/combat-resolver.js');
      CombatResolver.resolve.mockRejectedValueOnce(new Error("Test explosion"));

      const result = await WodCombatManager.resolveAction(makeCombatant(), {
        actionId: "attack-melee", target: makeTarget(),
      });
      expect(result.error).toBe("Test explosion");
      expect(ui.notifications.error).toHaveBeenCalled();
    });
  });

  describe('getValidActions()', () => {
    it('delegates to ActionValidator', () => {
      const result = WodCombatManager.getValidActions(makeCombatant());
      // Returns whatever ActionValidator returns (mocked via snapshot)
      expect(Array.isArray(result)).toBe(true);
    });
  });

  describe('startTurn()', () => {
    it('emits TURN_STARTED hook', async () => {
      await WodCombatManager.startTurn(makeCombatant());
      expect(Hooks.callAll).toHaveBeenCalledWith(
        "wod.combat.turnStarted",
        expect.objectContaining({ combatant: expect.any(Object) })
      );
    });
  });

  describe('endTurn()', () => {
    it('emits TURN_ENDED; does NOT wipe conditions itself (ConditionLifecycle expires them on the turn change)', async () => {
      const combatant = makeCombatant();
      await WodCombatManager.endTurn(combatant);

      // Wiping here removed a stun in the same round it was applied (GM clicking End Turn)
      expect(CombatConditionApplicator.clearTurnConditions).not.toHaveBeenCalled();
      expect(Hooks.callAll).toHaveBeenCalledWith(
        "wod.combat.turnEnded",
        expect.objectContaining({ combatant })
      );
    });
  });

  describe('abortAction()', () => {
    it('validates reaction is abort-eligible', async () => {
      game.wod.actions.get.mockReturnValue({ isAbortReaction: false });
      const result = await WodCombatManager.abortAction(makeCombatant(), "attack-melee");
      expect(result.error).toContain("not a valid abort reaction");
    });
  });
});
