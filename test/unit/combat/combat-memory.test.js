import { describe, it, expect, vi, beforeEach } from 'vitest';
import { CombatMemory } from '../../../module/combat/domain/combat-memory.js';
import { ManeuverRegistry, registerManeuvers } from '../../../module/combat/domain/maneuver-registry.js';

function makeActor(memory = {}) {
  const flags = { wodsystem: {} };
  if (Object.keys(memory).length > 0) {
    flags.wodsystem.combatMemory = memory;
  }
  return {
    id: "actor-1",
    name: "Test",
    flags,
    getFlag(ns, key) {
      return this.flags?.[ns]?.[key];
    },
    setFlag: vi.fn(async function (ns, key, value) {
      if (!this.flags[ns]) this.flags[ns] = {};
      this.flags[ns][key] = value;
    }),
    unsetFlag: vi.fn(async function (ns, key) {
      if (this.flags[ns]) delete this.flags[ns][key];
    }),
  };
}

function makeSnapshot(memory = {}) {
  return {
    system: {
      attributes: { dexterity: 3, strength: 3 },
      abilities: { "martial arts": 4, martialarts: 4, athletics: 3 },
      // STORY-11.7: thunder-kick now requires Hard Style specialty (combat-rules.md R32).
      // Fixture includes both so picker-availability assertions still hit the expected paths.
      specialties: { "martial arts": ["Hard Style"] },
      health: { derived: { currentPenalty: 0 } },
    },
    flags: {
      wodsystem: Object.keys(memory).length > 0 ? { combatMemory: memory } : {},
    },
    items: [],
    effects: [],
    capabilities: {},
  };
}

describe('CombatMemory — get/set/clear API', () => {
  it('get() returns empty object when no memory', () => {
    const actor = makeActor();
    expect(CombatMemory.get(actor)).toEqual({});
  });

  it('get() returns stored memory', () => {
    const actor = makeActor({ lastAction: { actionId: "attack-cqc" } });
    expect(CombatMemory.get(actor).lastAction.actionId).toBe("attack-cqc");
  });

  it('set() writes a key to memory', async () => {
    const actor = makeActor();
    await CombatMemory.set(actor, "lastAction", { actionId: "dodge", round: 3 });
    expect(actor.flags.wodsystem.combatMemory.lastAction).toEqual({ actionId: "dodge", round: 3 });
  });

  it('set() merges — does not overwrite other keys', async () => {
    const actor = makeActor({ cooldowns: { "thunder-kick": 1 } });
    await CombatMemory.set(actor, "lastAction", { actionId: "punch" });
    const mem = actor.flags.wodsystem.combatMemory;
    expect(mem.cooldowns).toEqual({ "thunder-kick": 1 });
    expect(mem.lastAction).toEqual({ actionId: "punch" });
  });

  it('clear() removes combat memory', async () => {
    const actor = makeActor({ cooldowns: {}, lastAction: {} });
    await CombatMemory.clear(actor);
    expect(actor.unsetFlag).toHaveBeenCalledWith("wodsystem", "combatMemory");
    expect(actor.flags.wodsystem.combatMemory).toBeUndefined();
  });

  it('clear() does not throw when no memory exists', async () => {
    const actor = makeActor();
    await expect(CombatMemory.clear(actor)).resolves.not.toThrow();
  });
});

describe('CombatMemory — isOnCooldown()', () => {
  it('returns false when no cooldown recorded', () => {
    const actor = makeActor();
    expect(CombatMemory.isOnCooldown(actor, "thunder-kick", 5, 10)).toBe(false);
  });

  it('returns true when within cooldown period', () => {
    const actor = makeActor({ cooldowns: { "thunder-kick": 3 } });
    expect(CombatMemory.isOnCooldown(actor, "thunder-kick", 5, 6)).toBe(true); // 6-3=3 < 5
  });

  it('returns false when cooldown expired', () => {
    const actor = makeActor({ cooldowns: { "thunder-kick": 3 } });
    expect(CombatMemory.isOnCooldown(actor, "thunder-kick", 5, 8)).toBe(false); // 8-3=5, not < 5
  });

  it('returns false for different maneuver', () => {
    const actor = makeActor({ cooldowns: { "thunder-kick": 3 } });
    expect(CombatMemory.isOnCooldown(actor, "typhoon-kick", 5, 4)).toBe(false);
  });

  it('works with snapshot (flag access, no getFlag)', () => {
    const snap = makeSnapshot({ cooldowns: { "thunder-kick": 2 } });
    expect(CombatMemory.isOnCooldown(snap, "thunder-kick", 5, 5)).toBe(true); // 5-2=3 < 5
  });
});

describe('CombatMemory — clearAll()', () => {
  it('clears memory for all combatants', async () => {
    const actor1 = makeActor({ lastAction: {} });
    const actor2 = makeActor({ cooldowns: {} });
    const combat = {
      combatants: [{ actor: actor1 }, { actor: actor2 }],
    };

    await CombatMemory.clearAll(combat);

    expect(actor1.unsetFlag).toHaveBeenCalled();
    expect(actor2.unsetFlag).toHaveBeenCalled();
  });

  it('handles null combat gracefully', async () => {
    await expect(CombatMemory.clearAll(null)).resolves.not.toThrow();
  });
});

describe('CombatMemory — Thunder Kick cooldown gate', () => {
  let registry;

  beforeEach(() => {
    registry = new ManeuverRegistry();
    registerManeuvers(registry);
    game.combat = { round: 10 };
  });

  it('thunder-kick available when not on cooldown', () => {
    const snap = makeSnapshot();
    const available = registry.getAvailable("attack-cqc", snap, { currentRound: 10 });
    expect(available.some(m => m.id === "thunder-kick")).toBe(true);
  });

  it('thunder-kick blocked when on cooldown', () => {
    const snap = makeSnapshot({ cooldowns: { "thunder-kick": 8 } });
    const available = registry.getAvailable("attack-cqc", snap, { currentRound: 10 });
    // 10-8=2 < 5 → still on cooldown
    expect(available.some(m => m.id === "thunder-kick")).toBe(false);
  });

  it('thunder-kick available after cooldown expires', () => {
    const snap = makeSnapshot({ cooldowns: { "thunder-kick": 4 } });
    const available = registry.getAvailable("attack-cqc", snap, { currentRound: 10 });
    // 10-4=6 >= 5 → cooldown expired
    expect(available.some(m => m.id === "thunder-kick")).toBe(true);
  });
});
