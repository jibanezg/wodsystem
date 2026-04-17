import { describe, it, expect, vi, beforeEach } from 'vitest';
import { WodCombatManager } from '../../../module/combat/wod-combat-manager.js';
import { DamageApplicator } from '../../../module/combat/domain/damage-applicator.js';

function makeEffect(name, tickEffect) {
  return {
    name,
    flags: {
      wodsystem: { tickEffect },
    },
  };
}

function makeActor(id, name, effects = [], attributes = {}) {
  return {
    id,
    name,
    uuid: `Actor.${id}`,
    system: {
      attributes: { strength: 3, dexterity: 3, stamina: 2, ...attributes },
      abilities: { brawl: 2 },
      health: { derived: { currentPenalty: 0 } },
    },
    effects,
  };
}

function makeCombat(combatants) {
  return {
    combatants: combatants.map(c => ({
      actor: c,
      id: `comb-${c.id}`,
    })),
    round: 1,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(DamageApplicator, 'apply').mockResolvedValue({ damageApplied: 1, damageType: "L" });
  game.wod = game.wod || {};
});

describe('Ongoing Effect Tick Phase — processOngoingEffects()', () => {

  it('processes fixed:N damage (Bleeding: 1L)', async () => {
    const actor = makeActor("a1", "Victim", [
      makeEffect("Bleeding", { damage: "fixed:1", damageType: "L", perRound: true }),
    ]);
    const combat = makeCombat([actor]);

    const results = await WodCombatManager.processOngoingEffects(combat);

    expect(results).toHaveLength(1);
    expect(results[0].actorName).toBe("Victim");
    expect(results[0].damage).toBe(1);
    expect(results[0].damageType).toBe("L");
    expect(DamageApplicator.apply).toHaveBeenCalledWith(actor, 1, "L", 2); // stamina=2 from makeActor defaults
  });

  it('processes attribute-based damage via CombatSnapshot (Clinch: Str/B)', async () => {
    const actor = makeActor("a1", "Grappled", [
      makeEffect("Clinched", { damage: "strength", damageType: "B", perRound: true }),
    ], { strength: 4, stamina: 3 });
    const combat = makeCombat([actor]);

    const results = await WodCombatManager.processOngoingEffects(combat);

    expect(results).toHaveLength(1);
    expect(results[0].damage).toBe(4); // Strength = 4 (from flattened snapshot)
    expect(results[0].damageType).toBe("B");
    // P1: stamina passed for stun detection
    expect(DamageApplicator.apply).toHaveBeenCalledWith(actor, 4, "B", 3);
  });

  it('multiple tick effects stack independently', async () => {
    const actor = makeActor("a1", "Unlucky", [
      makeEffect("Bleeding", { damage: "fixed:1", damageType: "L", perRound: true }),
      makeEffect("On Fire", { damage: "fixed:1", damageType: "L", perRound: true }),
    ]);
    const combat = makeCombat([actor]);

    const results = await WodCombatManager.processOngoingEffects(combat);

    expect(results).toHaveLength(2);
    expect(DamageApplicator.apply).toHaveBeenCalledTimes(2);
  });

  it('skips effects with perRound: false', async () => {
    const actor = makeActor("a1", "Test", [
      makeEffect("Not Ticking", { damage: "fixed:2", damageType: "L", perRound: false }),
    ]);
    const combat = makeCombat([actor]);

    const results = await WodCombatManager.processOngoingEffects(combat);

    expect(results).toHaveLength(0);
    expect(DamageApplicator.apply).not.toHaveBeenCalled();
  });

  it('skips effects without tickEffect', async () => {
    const actor = makeActor("a1", "Clean", [
      { name: "Stunned", flags: { wodsystem: { blocksActions: true } } },
    ]);
    const combat = makeCombat([actor]);

    const results = await WodCombatManager.processOngoingEffects(combat);

    expect(results).toHaveLength(0);
  });

  it('returns empty array with no combatants', async () => {
    const results = await WodCombatManager.processOngoingEffects({ combatants: [] });
    expect(results).toEqual([]);
  });

  it('returns empty array with null combat', async () => {
    const results = await WodCombatManager.processOngoingEffects(null);
    expect(results).toEqual([]);
  });

  it('processes multiple combatants independently', async () => {
    const actor1 = makeActor("a1", "Bleeder", [
      makeEffect("Bleeding", { damage: "fixed:1", damageType: "L", perRound: true }),
    ]);
    const actor2 = makeActor("a2", "Burning", [
      makeEffect("On Fire", { damage: "fixed:2", damageType: "L", perRound: true }),
    ]);
    const combat = makeCombat([actor1, actor2]);

    const results = await WodCombatManager.processOngoingEffects(combat);

    expect(results).toHaveLength(2);
    expect(DamageApplicator.apply).toHaveBeenCalledWith(actor1, 1, "L", 2);
    expect(DamageApplicator.apply).toHaveBeenCalledWith(actor2, 2, "L", 2);
  });

  it('skips 0-damage ticks', async () => {
    const actor = makeActor("a1", "Test", [
      makeEffect("Zero", { damage: "fixed:0", damageType: "B", perRound: true }),
    ]);
    const combat = makeCombat([actor]);

    const results = await WodCombatManager.processOngoingEffects(combat);

    expect(results).toHaveLength(0);
    expect(DamageApplicator.apply).not.toHaveBeenCalled();
  });

  it('handles fixed:N format correctly', async () => {
    const actor = makeActor("a1", "Test", [
      makeEffect("Heavy Fire", { damage: "fixed:3", damageType: "A", perRound: true }),
    ]);
    const combat = makeCombat([actor]);

    const results = await WodCombatManager.processOngoingEffects(combat);

    expect(results[0].damage).toBe(3);
    expect(results[0].damageType).toBe("A");
    expect(DamageApplicator.apply).toHaveBeenCalledWith(actor, 3, "A", 2);
  });

  it('defaults damageType to B when missing', async () => {
    const actor = makeActor("a1", "Test", [
      makeEffect("NoType", { damage: "fixed:1", perRound: true }),
    ]);
    const combat = makeCombat([actor]);

    const results = await WodCombatManager.processOngoingEffects(combat);

    expect(results[0].damageType).toBe("B");
    expect(DamageApplicator.apply).toHaveBeenCalledWith(actor, 1, "B", 2);
  });
});
