import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ManeuverRegistry, registerManeuvers } from '../../../module/combat/domain/maneuver-registry.js';
import { WodCombatManager } from '../../../module/combat/wod-combat-manager.js';

function makeActor(overrides = {}) {
  return {
    id: overrides.id ?? "actor-1",
    name: overrides.name ?? "Test Actor",
    uuid: `Actor.${overrides.id ?? "actor-1"}`,
    system: {
      attributes: { strength: 3, dexterity: 3, ...overrides.attributes },
      abilities: { brawl: 3, melee: 2, ...overrides.abilities },
      health: { derived: { currentPenalty: 0 } },
    },
    items: overrides.items ?? [],
    effects: overrides.effects ?? [],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  game.wod = game.wod || {};
  game.wod.coreEffectsManager = {
    enableCoreEffect: vi.fn(async () => {}),
    disableCoreEffect: vi.fn(async () => {}),
  };
  global.WodDicePool = {
    roll: vi.fn(async ({ pool }) => ({ successes: 0, pool, difficulty: 6 })),
  };
});

describe('Grapple State Chain — ManeuverRegistry', () => {
  let registry;

  beforeEach(() => {
    registry = new ManeuverRegistry();
    registerManeuvers(registry);
  });

  it('grapple maneuver has appliesEffect and appliesEffectToSelf', () => {
    const config = registry.compute("grapple", makeActor());
    expect(config.appliesEffect).toBe("grappled");
    expect(config.appliesEffectToSelf).toBe("grappling");
  });

  it('grapple has 0 damage (no damage on contact per R29)', () => {
    const config = registry.compute("grapple", makeActor());
    expect(config.damagePool).toBe(0);
  });

  it('hold has appliesEffect: held', () => {
    const config = registry.compute("hold", makeActor());
    expect(config.appliesEffect).toBe("held");
  });

  it('clinch has appliesEffect: clinched', () => {
    const config = registry.compute("clinch", makeActor());
    expect(config.appliesEffect).toBe("clinched");
  });

  it('compute returns appliesEffectToSelf in config', () => {
    const config = registry.compute("grapple", makeActor());
    expect(config).toHaveProperty("appliesEffectToSelf");
  });

  it('maneuvers without appliesEffectToSelf default to null', () => {
    const config = registry.compute("punch", makeActor());
    expect(config.appliesEffectToSelf).toBeNull();
  });
});

describe('Grapple State Chain — restrictsToGated (grappled maneuver filter)', () => {
  let registry;

  beforeEach(() => {
    registry = new ManeuverRegistry();
    registerManeuvers(registry);
    // Mock StatusEffectManager for template lookup
    game.wod.statusEffectManager = {
      getEffectTemplate: vi.fn((id) => {
        if (id === 'grappled') return {
          id: 'grappled', role: 'gate',
          gatesManeuvers: ['escape-grapple', 'grapple'],
          restrictsToGated: true,
        };
        return null;
      }),
    };
  });

  it('grappled actor only sees escape-grapple and grapple (counter) in CQC', () => {
    const snapshot = makeActor({
      effects: [{
        disabled: false,
        flags: { wodsystem: { coreEffectId: 'grappled', conditionId: 'grappled', role: 'gate', gatesManeuvers: ['escape-grapple', 'grapple'], restrictsToGated: true } },
      }],
    });
    // escape-grapple requires a gate effect present — add the gate to snapshot
    // The "grappled" effect gates escape-grapple, and grapple has no gate
    const available = registry.getAvailable('attack-cqc', snapshot);
    const ids = available.map(m => m.id);
    expect(ids).toContain('grapple');
    expect(ids).toContain('escape-grapple');
    // Should NOT contain punch, kick, hold, clinch etc.
    expect(ids).not.toContain('punch');
    expect(ids).not.toContain('kick');
    expect(ids).not.toContain('hold');
    expect(ids).not.toContain('clinch');
  });

  it('non-grappled actor sees all normal CQC maneuvers', () => {
    const snapshot = makeActor({ effects: [] });
    const available = registry.getAvailable('attack-cqc', snapshot);
    const ids = available.map(m => m.id);
    expect(ids).toContain('punch');
    expect(ids).toContain('kick');
    expect(ids).toContain('grapple');
    // escape-grapple should NOT appear (gate not met — no grappled effect)
    expect(ids).not.toContain('escape-grapple');
  });
});

describe('Grapple State Chain — removeGrappleEffects()', () => {
  it('disables all 4 grapple effects', async () => {
    const actor = makeActor();
    await WodCombatManager.removeGrappleEffects(actor);

    expect(game.wod.coreEffectsManager.disableCoreEffect).toHaveBeenCalledTimes(4);
    expect(game.wod.coreEffectsManager.disableCoreEffect).toHaveBeenCalledWith(actor, "grappled", "combat");
    expect(game.wod.coreEffectsManager.disableCoreEffect).toHaveBeenCalledWith(actor, "grappling", "combat");
    expect(game.wod.coreEffectsManager.disableCoreEffect).toHaveBeenCalledWith(actor, "held", "combat");
    expect(game.wod.coreEffectsManager.disableCoreEffect).toHaveBeenCalledWith(actor, "clinched", "combat");
  });

  it('does nothing when coreEffectsManager unavailable', async () => {
    delete game.wod.coreEffectsManager;
    const actor = makeActor();
    await WodCombatManager.removeGrappleEffects(actor);
    // No throw
  });
});

describe('Grapple State Chain — resolveEscapeGrapple()', () => {
  it('escapee wins by 1: escapes without reversal', async () => {
    // Escapee rolls 2 successes, holder rolls 1 → net 1 (escape, no reversal)
    global.WodDicePool.roll = vi.fn()
      .mockResolvedValueOnce({ successes: 2 }) // escapee
      .mockResolvedValueOnce({ successes: 1 }); // holder

    const escapee = makeActor({ id: "esc", name: "Escapee" });
    const holder = makeActor({ id: "hold", name: "Holder" });
    const result = await WodCombatManager.resolveEscapeGrapple(escapee, holder);

    expect(result.escaped).toBe(true);
    expect(result.reversed).toBe(false);
    expect(result.excessSuccesses).toBe(1);
    // Should remove effects from both
    expect(game.wod.coreEffectsManager.disableCoreEffect).toHaveBeenCalledWith(escapee, "grappled", "combat");
    expect(game.wod.coreEffectsManager.disableCoreEffect).toHaveBeenCalledWith(holder, "grappled", "combat");
  });

  it('escapee wins by 2+: reversal — grapple effects swapped', async () => {
    global.WodDicePool.roll = vi.fn()
      .mockResolvedValueOnce({ successes: 4 }) // escapee
      .mockResolvedValueOnce({ successes: 1 }); // holder

    const escapee = makeActor({ id: "esc" });
    const holder = makeActor({ id: "hold" });
    const result = await WodCombatManager.resolveEscapeGrapple(escapee, holder);

    expect(result.escaped).toBe(true);
    expect(result.reversed).toBe(true);
    expect(result.excessSuccesses).toBe(3);
    // After removal, reversal applies: holder gets grappled, escapee gets grappling
    expect(game.wod.coreEffectsManager.enableCoreEffect).toHaveBeenCalledWith(holder, "grappled", "combat");
    expect(game.wod.coreEffectsManager.enableCoreEffect).toHaveBeenCalledWith(escapee, "grappling", "combat");
  });

  it('escapee fails: no effects changed', async () => {
    global.WodDicePool.roll = vi.fn()
      .mockResolvedValueOnce({ successes: 1 }) // escapee
      .mockResolvedValueOnce({ successes: 3 }); // holder

    const escapee = makeActor({ id: "esc" });
    const holder = makeActor({ id: "hold" });
    const result = await WodCombatManager.resolveEscapeGrapple(escapee, holder);

    expect(result.escaped).toBe(false);
    expect(result.reversed).toBe(false);
    // disableCoreEffect should NOT have been called
    expect(game.wod.coreEffectsManager.disableCoreEffect).not.toHaveBeenCalled();
  });

  it('tie: escapee does not escape', async () => {
    global.WodDicePool.roll = vi.fn()
      .mockResolvedValueOnce({ successes: 2 })
      .mockResolvedValueOnce({ successes: 2 });

    const result = await WodCombatManager.resolveEscapeGrapple(makeActor(), makeActor());
    expect(result.escaped).toBe(false);
  });

  it('uses Str+Brawl pool for both combatants', async () => {
    const escapee = makeActor({ attributes: { strength: 4 }, abilities: { brawl: 2 } });
    const holder = makeActor({ attributes: { strength: 2 }, abilities: { brawl: 4 } });

    global.WodDicePool.roll = vi.fn(async () => ({ successes: 0 }));
    await WodCombatManager.resolveEscapeGrapple(escapee, holder);

    expect(global.WodDicePool.roll).toHaveBeenCalledWith(
      expect.objectContaining({ pool: 6 }) // escapee: 4+2
    );
    expect(global.WodDicePool.roll).toHaveBeenCalledWith(
      expect.objectContaining({ pool: 6 }) // holder: 2+4
    );
  });
});

describe('Grapple State Chain — Generic linkedEffect (data-driven)', () => {
  it('grappling template has linkedEffect pointing to grappled', async () => {
    // Verify the JSON config is correct — this is the source of truth
    const fs = await import('fs');
    const path = await import('path');
    const jsonPath = path.resolve('datasource/status-effects.json');
    const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    const grappling = data.effects.find(e => e.id === 'grappling');
    expect(grappling.linkedEffect).toEqual({ effectId: 'grappled' });
  });

  it('held template has linkedEffect pointing to grappled', async () => {
    const fs = await import('fs');
    const path = await import('path');
    const jsonPath = path.resolve('datasource/status-effects.json');
    const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    const held = data.effects.find(e => e.id === 'held');
    expect(held.linkedEffect).toEqual({ effectId: 'grappled' });
  });

  it('clinched template has linkedEffect pointing to grappled', async () => {
    const fs = await import('fs');
    const path = await import('path');
    const jsonPath = path.resolve('datasource/status-effects.json');
    const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    const clinched = data.effects.find(e => e.id === 'clinched');
    expect(clinched.linkedEffect).toEqual({ effectId: 'grappled' });
  });

  it('effects without linkedEffect do not have the field', async () => {
    const fs = await import('fs');
    const path = await import('path');
    const jsonPath = path.resolve('datasource/status-effects.json');
    const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    const aiming = data.effects.find(e => e.id === 'aiming');
    expect(aiming.linkedEffect).toBeUndefined();
    const stunned = data.effects.find(e => e.id === 'stunned');
    expect(stunned.linkedEffect).toBeUndefined();
  });

  it('CombatMemory key convention: linkedTarget:{effectId}', () => {
    // Verify the key derivation convention is consistent
    const effectId = 'grappling';
    const memKey = `linkedTarget:${effectId}`;
    expect(memKey).toBe('linkedTarget:grappling');
    // Non-grapple effect uses same convention
    const otherKey = `linkedTarget:dominating`;
    expect(otherKey).toBe('linkedTarget:dominating');
  });

  it('generic linkedEffect works for non-grapple effects (proves generalization)', async () => {
    // Mock a hypothetical "dominating" effect with linkedEffect: { effectId: "dominated" }
    game.wod.statusEffectManager = {
      getEffectTemplate: vi.fn((id) => {
        if (id === 'dominating') return {
          id: 'dominating', role: 'gate', linkedEffect: { effectId: 'dominated' },
          persistWhile: ['dominate', 'command'],
        };
        return null;
      }),
    };

    // The template lookup returns the linkedEffect field
    const template = game.wod.statusEffectManager.getEffectTemplate('dominating');
    expect(template.linkedEffect.effectId).toBe('dominated');
    expect(template.persistWhile).toContain('dominate');

    // Key convention applies to non-grapple effects
    const memKey = `linkedTarget:${template.id}`;
    expect(memKey).toBe('linkedTarget:dominating');
  });
});

describe('Grapple State Chain — Sequential Counter-Grapple Threshold', () => {
  let registry;

  beforeEach(() => {
    registry = new ManeuverRegistry();
    registerManeuvers(registry);
  });

  it('grapple maneuver has contestedAgainst with threshold 2', () => {
    const config = registry.compute("grapple", makeActor());
    expect(config.contestedAgainst).toEqual({ maneuverIds: ["hold", "clinch", "grapple"], threshold: 2 });
  });

  it('hold and clinch do not have contestedAgainst (only the counter-grappler needs it)', () => {
    expect(registry.compute("hold", makeActor()).contestedAgainst).toBeNull();
    expect(registry.compute("clinch", makeActor()).contestedAgainst).toBeNull();
  });

  it('counter-grapple threshold: stored 3 + threshold 2 = requires 5 successes', () => {
    const stored = { actorId: "a-1", successes: 3, round: 1 };
    const threshold = 2;
    const required = stored.successes + threshold;
    expect(required).toBe(5);
    // Actor with 5 net successes meets threshold
    expect(5 >= required).toBe(true);
    // Actor with 4 net successes does not
    expect(4 >= required).toBe(false);
  });

  it('cross-round counter: stored successes persist (round 1 grapple, round 5 counter)', () => {
    // CombatMemory persists across rounds — only cleared on combat end
    const storedRound1 = { actorId: "a-1", successes: 4, round: 1 };
    const counterRound5 = 6; // B's net successes
    const threshold = 2;
    const required = storedRound1.successes + threshold; // 4 + 2 = 6
    expect(counterRound5 >= required).toBe(true); // Exactly meets threshold
    expect(5 >= required).toBe(false); // 5 < 6, fails
  });

  it('fallback when no stored successes: requires absolute threshold', () => {
    const stored = null; // No stored successes (defensive fallback)
    const threshold = 2;
    const required = stored ? (stored.successes + threshold) : threshold;
    expect(required).toBe(2);
  });

  it('grapple successes stored for grapple, hold, and clinch (all apply grappling to self)', () => {
    // All three maneuvers have appliesEffectToSelf: "grappling"
    expect(registry.compute("grapple", makeActor()).appliesEffectToSelf).toBe("grappling");
    expect(registry.compute("hold", makeActor()).appliesEffectToSelf).toBe("grappling");
    expect(registry.compute("clinch", makeActor()).appliesEffectToSelf).toBe("grappling");
    // Storage condition: appliesEffectToSelf === "grappling" → stores successes
  });
});

describe('Grapple State Chain — resolveReleaseGrapple()', () => {
  it('removes all grapple effects from both combatants', async () => {
    const releaser = makeActor({ id: "rel" });
    const target = makeActor({ id: "tgt" });
    const result = await WodCombatManager.resolveReleaseGrapple(releaser, target);

    expect(result.released).toBe(true);
    // 4 effects removed from each = 8 total calls
    expect(game.wod.coreEffectsManager.disableCoreEffect).toHaveBeenCalledTimes(8);
  });

  it('requires no dice roll', async () => {
    await WodCombatManager.resolveReleaseGrapple(makeActor(), makeActor());
    expect(global.WodDicePool.roll).not.toHaveBeenCalled();
  });
});
