import { CombatConditionApplicator } from '../../../module/combat/domain/combat-condition-applicator.js';

// Mock CoreEffectsManager
const mockManager = {
  enableCoreEffect: vi.fn(async () => {}),
  disableCoreEffect: vi.fn(async () => {}),
  isCoreEffectEnabled: vi.fn(() => false),
};

beforeEach(() => {
  vi.clearAllMocks();
  game.wod.coreEffectsManager = mockManager;
  mockManager.isCoreEffectEnabled.mockReturnValue(false);
});

function makeActor(id = "actor-1") {
  return {
    id,
    name: "Test Actor",
    effects: [],
    update: vi.fn(async () => {}),
  };
}

function makeCombatant(actor) {
  return { actor, id: "combatant-1" };
}

describe('CombatConditionApplicator', () => {

  // --- apply() ---

  describe('apply()', () => {
    it('delegates to CoreEffectsManager.enableCoreEffect()', async () => {
      const actor = makeActor();
      const result = await CombatConditionApplicator.apply(actor, "stunned");

      expect(result.applied).toBe(true);
      expect(result.conditionId).toBe("stunned");
      expect(result.actorId).toBe("actor-1");
      expect(mockManager.enableCoreEffect).toHaveBeenCalledWith(
        actor, "stunned", "combat", null
      );
    });

    it('fires CONDITION_APPLIED hook', async () => {
      await CombatConditionApplicator.apply(makeActor(), "knockedDown");

      expect(Hooks.callAll).toHaveBeenCalledWith(
        "wod.combat.conditionApplied",
        expect.objectContaining({ conditionId: "knockedDown", applied: true })
      );
    });

    it('is idempotent — does not re-apply if already active', async () => {
      mockManager.isCoreEffectEnabled.mockReturnValue(true);
      const actor = makeActor();
      const result = await CombatConditionApplicator.apply(actor, "stunned");

      expect(result.applied).toBe(false);
      expect(result.alreadyActive).toBe(true);
      expect(mockManager.enableCoreEffect).not.toHaveBeenCalled();
    });

    it('passes toxinConfig in data when provided', async () => {
      const actor = makeActor();
      const toxinConfig = { name: "Cyanide", rating: 6, damageType: "L" };
      await CombatConditionApplicator.apply(actor, "poisoned", { toxinConfig });

      expect(mockManager.enableCoreEffect).toHaveBeenCalledWith(
        actor, "poisoned", "combat", expect.objectContaining({ toxinConfig })
      );
    });

    it('uses custom sourceId when provided', async () => {
      const actor = makeActor();
      await CombatConditionApplicator.apply(actor, "stunned", { sourceId: "damage" });

      expect(mockManager.enableCoreEffect).toHaveBeenCalledWith(
        actor, "stunned", "damage", null
      );
    });

    it('returns false for null actor', async () => {
      const result = await CombatConditionApplicator.apply(null, "stunned");
      expect(result.applied).toBe(false);
    });

    it('returns false for null conditionId', async () => {
      const result = await CombatConditionApplicator.apply(makeActor(), null);
      expect(result.applied).toBe(false);
    });

    it('returns false when no manager available', async () => {
      game.wod.coreEffectsManager = null;
      const result = await CombatConditionApplicator.apply(makeActor(), "stunned");
      expect(result.applied).toBe(false);
    });
  });

  // --- remove() ---

  describe('remove()', () => {
    it('delegates to CoreEffectsManager.disableCoreEffect()', async () => {
      mockManager.isCoreEffectEnabled.mockReturnValue(true);
      const actor = makeActor();
      const result = await CombatConditionApplicator.remove(actor, "stunned");

      expect(result.removed).toBe(true);
      expect(result.conditionId).toBe("stunned");
      expect(mockManager.disableCoreEffect).toHaveBeenCalledWith(actor, "stunned", "removal", 999);
    });

    it('fires CONDITION_REMOVED hook', async () => {
      mockManager.isCoreEffectEnabled.mockReturnValue(true);
      await CombatConditionApplicator.remove(makeActor(), "stunned");

      expect(Hooks.callAll).toHaveBeenCalledWith(
        "wod.combat.conditionRemoved",
        expect.objectContaining({ conditionId: "stunned", removed: true })
      );
    });

    it('always removes sources and disables even when not currently active', async () => {
      mockManager.isCoreEffectEnabled.mockReturnValue(false);
      const result = await CombatConditionApplicator.remove(makeActor(), "stunned");
      // remove() now clears ALL sources to prevent stale re-application
      expect(result.removed).toBe(true);
      expect(mockManager.disableCoreEffect).toHaveBeenCalled();
    });

    it('returns false for null actor', async () => {
      const result = await CombatConditionApplicator.remove(null, "stunned");
      expect(result.removed).toBe(false);
    });
  });

  // --- applyFromResult() ---

  describe('applyFromResult()', () => {
    it('applies stunned when wasStunned is true', async () => {
      const actor = makeActor();
      const combatant = makeCombatant(actor);
      const result = { wasStunned: true, isUnconscious: false };

      const applied = await CombatConditionApplicator.applyFromResult(actor, combatant, result);

      expect(applied).toContain("stunned");
      expect(mockManager.enableCoreEffect).toHaveBeenCalledWith(
        actor, "stunned", "damage", null
      );
    });

    it('applies unconscious when isUnconscious is true', async () => {
      const actor = makeActor();
      const combatant = makeCombatant(actor);
      const result = { wasStunned: false, isUnconscious: true };

      const applied = await CombatConditionApplicator.applyFromResult(actor, combatant, result);

      expect(applied).toContain("unconscious");
    });

    it('applies both stunned and unconscious when both flags set', async () => {
      const actor = makeActor();
      const combatant = makeCombatant(actor);
      const result = { wasStunned: true, isUnconscious: true };

      const applied = await CombatConditionApplicator.applyFromResult(actor, combatant, result);

      expect(applied).toContain("stunned");
      expect(applied).toContain("unconscious");
    });

    it('applies nothing when no flags set', async () => {
      const actor = makeActor();
      const combatant = makeCombatant(actor);
      const result = { wasStunned: false, isUnconscious: false };

      const applied = await CombatConditionApplicator.applyFromResult(actor, combatant, result);

      expect(applied).toHaveLength(0);
      expect(mockManager.enableCoreEffect).not.toHaveBeenCalled();
    });
  });

  // --- clearTurnConditions() ---

  describe('clearTurnConditions()', () => {
    it('removes conditions with autoRemove: "nextTurn"', async () => {
      mockManager.isCoreEffectEnabled.mockReturnValue(true);
      const actor = makeActor();
      actor.effects = [
        { flags: { wodsystem: { conditionId: "stunned", autoRemove: "nextTurn" } } },
      ];
      const combatant = makeCombatant(actor);

      const cleared = await CombatConditionApplicator.clearTurnConditions(combatant);

      expect(cleared).toContain("stunned");
      expect(mockManager.disableCoreEffect).toHaveBeenCalledWith(actor, "stunned", "removal", 999);
    });

    it('does not remove conditions with other autoRemove values', async () => {
      const actor = makeActor();
      actor.effects = [
        { flags: { wodsystem: { conditionId: "blinded", autoRemove: "gmManual" } } },
        { flags: { wodsystem: { conditionId: "knockedDown", autoRemove: "standAction" } } },
      ];
      const combatant = makeCombatant(actor);

      const cleared = await CombatConditionApplicator.clearTurnConditions(combatant);

      expect(cleared).toHaveLength(0);
      expect(mockManager.disableCoreEffect).not.toHaveBeenCalled();
    });

    it('handles combatant with no actor gracefully', async () => {
      const cleared = await CombatConditionApplicator.clearTurnConditions({ actor: null });
      expect(cleared).toHaveLength(0);
    });

    it('handles null combatant gracefully', async () => {
      const cleared = await CombatConditionApplicator.clearTurnConditions(null);
      expect(cleared).toHaveLength(0);
    });
  });

  // --- hasCondition() ---

  describe('hasCondition()', () => {
    it('returns true when condition is active', () => {
      mockManager.isCoreEffectEnabled.mockReturnValue(true);
      expect(CombatConditionApplicator.hasCondition(makeActor(), "stunned")).toBe(true);
    });

    it('returns false when condition is not active', () => {
      mockManager.isCoreEffectEnabled.mockReturnValue(false);
      expect(CombatConditionApplicator.hasCondition(makeActor(), "stunned")).toBe(false);
    });

    it('returns false for null actor', () => {
      expect(CombatConditionApplicator.hasCondition(null, "stunned")).toBe(false);
    });

    it('returns false when no manager available', () => {
      game.wod.coreEffectsManager = null;
      expect(CombatConditionApplicator.hasCondition(makeActor(), "stunned")).toBe(false);
    });
  });
});
