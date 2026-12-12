/**
 * Epic 8 — Combat Subsystem Refactoring Integration Tests
 * Cross-cutting tests for the three subsystems: Round, Action, Combat State.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ManeuverRegistry, registerManeuvers } from '../../module/combat/domain/maneuver-registry.js';
import { ManeuverEffectProcessor } from '../../module/combat/domain/maneuver-effect-processor.js';
import { CombatMemory } from '../../module/combat/domain/combat-memory.js';
import { SurroundedDetector } from '../../module/combat/domain/surrounded-detector.js';
import { CombatConditionApplicator } from '../../module/combat/domain/combat-condition-applicator.js';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const statusEffectsPath = resolve(__dirname, '../../datasource/status-effects.json');
const statusEffectsData = JSON.parse(readFileSync(statusEffectsPath, 'utf-8'));

function makeSnapshot(overrides = {}) {
  return {
    system: {
      attributes: { dexterity: 3, strength: 3, stamina: 2, perception: 3, manipulation: 4, wits: 3, ...overrides.attributes },
      abilities: { brawl: 3, melee: 3, athletics: 2, "martial arts": 3, martialarts: 3, firearms: 2, ...overrides.abilities },
      // STORY-11.7: thunder-kick (and other Hard-Style R32 maneuvers) require Hard Style specialty.
      // Default fixture includes it so pre-11.7 availability assertions still hold.
      specialties: { "martial arts": ["Hard Style"], ...overrides.specialties },
      health: { derived: { currentPenalty: 0 } },
    },
    items: overrides.items ?? [],
    effects: overrides.effects ?? [],
    capabilities: { aretePool: 0, canCountermagick: false, ...overrides.capabilities },
    flags: { wodsystem: overrides.combatMemory ? { combatMemory: overrides.combatMemory } : {} },
  };
}

function gateEffect(effectId, gatesManeuvers) {
  return { flags: { wodsystem: { role: "gate", coreEffectId: effectId, gatesManeuvers } } };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(CombatConditionApplicator, 'apply').mockResolvedValue({ applied: true });
  global.WodDicePool = { roll: vi.fn(async () => ({ successes: 0 })) };
  game.wod = game.wod || {};
  game.combat = { round: 5 };
});

describe('INT — Grapple State Chain (Round → Action → Combat State)', () => {
  let registry;

  beforeEach(() => {
    registry = new ManeuverRegistry();
    registerManeuvers(registry);
  });

  it('Grappled effect enables Hold/Clinch; Held enables Joint Lock/Shiv/Curbstomp', () => {
    // Step 1: Actor gets Grappled
    const grappled = makeSnapshot({ effects: [gateEffect("grappled", ["hold", "clinch"])] });
    const available = registry.getAvailable("attack-cqc", grappled);
    const ids = available.map(m => m.id);
    expect(ids).toContain("hold");
    expect(ids).toContain("clinch");
    expect(ids).not.toContain("joint-lock"); // not yet

    // Step 2: Actor gets Held (after Hold maneuver)
    const held = makeSnapshot({ effects: [gateEffect("held", ["joint-lock", "shiv", "curbstomp", "escape-grapple", "release-grapple"])] });
    const heldAvailable = registry.getAvailable("attack-cqc", held);
    const heldIds = heldAvailable.map(m => m.id);
    expect(heldIds).toContain("joint-lock");
    expect(heldIds).toContain("escape-grapple");
    expect(heldIds).toContain("curbstomp");
  });

  it('Hold and Clinch apply grappling to initiator', () => {
    const holdConfig = registry.compute("hold", makeSnapshot({
      effects: [gateEffect("grappled", ["hold", "clinch"])],
    }));
    expect(holdConfig.appliesEffect).toBe("held");
    expect(holdConfig.appliesEffectToSelf).toBe("grappling");

    const clinchConfig = registry.compute("clinch", makeSnapshot({
      effects: [gateEffect("grappled", ["hold", "clinch"])],
    }));
    expect(clinchConfig.appliesEffect).toBe("clinched");
    expect(clinchConfig.appliesEffectToSelf).toBe("grappling");
  });
});

describe('INT — Consumable Lifecycle (Aiming: accumulate → consume → remove)', () => {

  it('Aiming effect is consumable with persistWhile', () => {
    const effect = statusEffectsData.effects.find(e => e.id === "aiming");
    expect(effect.role).toBe("consumable");
    expect(effect.consumeOn).toBe("nextRangedAttack");
    expect(effect.persistWhile).toEqual(["aim", "attack-ranged"]);
  });

  it('CombatMemory tracks aim accumulation', async () => {
    const actor = {
      id: "a1", flags: { wodsystem: {} },
      getFlag(ns, key) { return this.flags?.[ns]?.[key]; },
      setFlag: vi.fn(async function(ns, key, val) { if (!this.flags[ns]) this.flags[ns] = {}; this.flags[ns][key] = val; }),
      unsetFlag: vi.fn(async function(ns, key) { delete this.flags[ns]?.[key]; }),
    };

    // Aim turn 1
    await CombatMemory.set(actor, "accumulators", { aiming: { bonus: 1, targetId: "t1" } });
    expect(CombatMemory.get(actor).accumulators.aiming.bonus).toBe(1);

    // Aim turn 2
    await CombatMemory.set(actor, "accumulators", { aiming: { bonus: 2, targetId: "t1" } });
    expect(CombatMemory.get(actor).accumulators.aiming.bonus).toBe(2);

    // Consumed
    await CombatMemory.set(actor, "accumulators", { aiming: null });
    expect(CombatMemory.get(actor).accumulators.aiming).toBeNull();
  });
});

describe('INT — Multi-Phase Resolution (Feint phase 1 → difficulty reduction → phase 2)', () => {

  it('Feint phase 2 context uses reduced difficulty from phase 1', () => {
    const feintDef = { pool: "dexterity+weaponAbility", difficulty: 6, label: "Strike", diffReduction: true };
    const phase1Result = { netSuccesses: 2 };
    const attacker = { id: "a1", name: "Feinter", uuid: "Actor.a1",
      system: { attributes: { dexterity: 3 }, abilities: { melee: 3 }, health: { derived: { currentPenalty: 0 } } }, effects: [] };

    const phase2Ctx = ManeuverEffectProcessor.buildSecondPhaseContext(feintDef, phase1Result, attacker, { weaponAbility: "melee" });

    expect(phase2Ctx.pool).toBe(6); // Dex 3 + Melee 3
    expect(phase2Ctx.difficulty).toBe(4); // 6 - 2 (phase 1 successes)
    expect(phase2Ctx.diffReduction).toBe(2);
  });
});

describe('INT — Tier 3 ManeuverEffectProcessor (secondaryRoll + selfEffect)', () => {

  it('Head Butt: selfEffect fires when all damage soaked', async () => {
    const config = { selfEffect: { condition: "stunned", when: "allDamageSoaked", duration: "1-turn" } };
    const result = { netSuccesses: 2, netDamage: 0 }; // all soaked
    const attacker = { id: "att", name: "Headbutter", uuid: "Actor.att",
      system: { attributes: {}, abilities: {}, health: { derived: { currentPenalty: 0 } } }, effects: [] };

    const effects = await ManeuverEffectProcessor.process(config, result, attacker, {});
    expect(effects.selfEffectApplied.conditionApplied).toBe("stunned");
  });

  it('Nerve Strike: secondary roll only on 3+ successes', async () => {
    global.WodDicePool.roll.mockResolvedValue({ successes: 0 }); // target fails
    const config = { secondaryRoll: { roller: "defender", pool: "stamina", difficulty: 8, onFail: "stunned", threshold: 3 } };

    // 2 successes — below threshold
    const effects1 = await ManeuverEffectProcessor.process(config, { netSuccesses: 2 }, {}, { id: "t", name: "T", uuid: "A.t", system: { attributes: { stamina: 3 }, abilities: {}, health: { derived: { currentPenalty: 0 } } }, effects: [] });
    expect(effects1.secondaryRollResult).toBeNull();

    // 4 successes — above threshold
    const effects2 = await ManeuverEffectProcessor.process(config, { netSuccesses: 4 }, {}, { id: "t", name: "T", uuid: "A.t", system: { attributes: { stamina: 3 }, abilities: {}, health: { derived: { currentPenalty: 0 } } }, effects: [] });
    expect(effects2.secondaryRollResult).not.toBeNull();
    expect(effects2.secondaryRollResult.failed).toBe(true);
  });
});

describe('INT — Surrounded Detection (spatial → modifier)', () => {

  it('3 hostiles surrounding → penalty 3, capped at 4 for 5+', () => {
    expect(SurroundedDetector.computePenalty(3)).toBe(3);
    expect(SurroundedDetector.computePenalty(5)).toBe(4);
    expect(SurroundedDetector.computePenalty(1)).toBe(0);
  });
});

describe('INT — Status Effect Roles Taxonomy', () => {

  it('32 total effects with 4 roles', () => {
    expect(statusEffectsData.effects.length).toBe(32);
    const roles = {};
    statusEffectsData.effects.forEach(e => { roles[e.role] = (roles[e.role] || 0) + 1; });
    expect(roles.modifier).toBeGreaterThanOrEqual(15);
    expect(roles.gate).toBeGreaterThanOrEqual(4);
    expect(roles.bidirectional).toBeGreaterThanOrEqual(6);
    expect(roles.consumable).toBeGreaterThanOrEqual(3);
  });

  it('all effects with persistWhile are consumable, cover, or gate', () => {
    const withPersist = statusEffectsData.effects.filter(e => e.persistWhile !== undefined);
    for (const effect of withPersist) {
      const isConsumable = effect.role === "consumable";
      const isCover = effect.id.startsWith("cover");
      const isGate = effect.role === "gate";
      expect(isConsumable || isCover || isGate).toBe(true);
    }
  });
});

describe('INT — Cooldown via CombatMemory', () => {

  it('Thunder Kick blocked when on cooldown, available after', () => {
    const registry = new ManeuverRegistry();
    registerManeuvers(registry);

    // On cooldown (used round 3, current round 5, cooldown 5)
    const onCooldown = makeSnapshot({ combatMemory: { cooldowns: { "thunder-kick": 3 } } });
    const available1 = registry.getAvailable("attack-cqc", onCooldown, { currentRound: 5 });
    expect(available1.some(m => m.id === "thunder-kick")).toBe(false);

    // Cooldown expired (used round 3, current round 8)
    const expired = makeSnapshot({ combatMemory: { cooldowns: { "thunder-kick": 3 } } });
    const available2 = registry.getAvailable("attack-cqc", expired, { currentRound: 8 });
    expect(available2.some(m => m.id === "thunder-kick")).toBe(true);
  });
});

describe('INT — Linked Effect Data-Driven Configuration', () => {

  it('all effects with linkedEffect have a valid effectId target in the same dataset', () => {
    const allIds = new Set(statusEffectsData.effects.map(e => e.id));
    const withLinked = statusEffectsData.effects.filter(e => e.linkedEffect);
    expect(withLinked.length).toBeGreaterThanOrEqual(3); // grappling, held, clinched
    for (const effect of withLinked) {
      expect(effect.linkedEffect.effectId).toBeDefined();
      expect(allIds.has(effect.linkedEffect.effectId)).toBe(true);
    }
  });

  it('linkedEffect chain: grappling/held/clinched all link to grappled', () => {
    const grappling = statusEffectsData.effects.find(e => e.id === 'grappling');
    const held = statusEffectsData.effects.find(e => e.id === 'held');
    const clinched = statusEffectsData.effects.find(e => e.id === 'clinched');
    expect(grappling.linkedEffect.effectId).toBe('grappled');
    expect(held.linkedEffect.effectId).toBe('grappled');
    expect(clinched.linkedEffect.effectId).toBe('grappled');
  });

  it('end-to-end: CombatMemory stores and retrieves linked target across effect boundary', async () => {
    // Simulate the full flow: apply grappling → store linked target → read it back
    const attacker = {
      id: 'attacker-1', name: 'Raiden',
      getFlag: vi.fn((ns, key) => attacker._flags?.[ns]?.[key]),
      setFlag: vi.fn(async (ns, key, val) => {
        attacker._flags = attacker._flags || {};
        attacker._flags[ns] = attacker._flags[ns] || {};
        attacker._flags[ns][key] = val;
      }),
      unsetFlag: vi.fn(async (ns, key) => {
        if (attacker._flags?.[ns]) delete attacker._flags[ns][key];
      }),
      _flags: {},
    };
    const target = { id: 'target-1', name: 'Opponent' };

    // Step 1: Store linked target (as step 5b would)
    const effectId = 'grappling';
    const memKey = `linkedTarget:${effectId}`;
    await CombatMemory.set(attacker, memKey, target.id);

    // Step 2: Verify it's stored
    const memory = CombatMemory.get(attacker);
    expect(memory[memKey]).toBe('target-1');

    // Step 3: Simulate cleanup — read the stored target ID
    const storedTargetId = memory[memKey];
    expect(storedTargetId).toBe(target.id);

    // Step 4: Clear the key (as cleanup would)
    await CombatMemory.set(attacker, memKey, null);
    const clearedMemory = CombatMemory.get(attacker);
    expect(clearedMemory[memKey]).toBeNull();
  });
});
