import { WodCombatActionRegistry } from '../../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../../module/combat/actions/register-actions.js';

describe('WodCombatActionRegistry', () => {
  let registry;

  beforeEach(() => {
    registry = new WodCombatActionRegistry();
  });

  it('starts empty', () => {
    expect(registry.size).toBe(0);
  });

  it('registers and retrieves an action', () => {
    registry.register("test", { label: "Test", isAbortReaction: false });
    expect(registry.get("test").label).toBe("Test");
  });

  it('throws on unknown action', () => {
    expect(() => registry.get("nonexistent")).toThrow("unknown action");
  });

  it('has() returns true/false correctly', () => {
    registry.register("test", { label: "Test" });
    expect(registry.has("test")).toBe(true);
    expect(registry.has("nope")).toBe(false);
  });

  it('getAll() returns descriptors with id, label, isAbortReaction', () => {
    registry.register("a", { label: "A", isAbortReaction: true });
    registry.register("b", { label: "B", isAbortReaction: false });
    const all = registry.getAll();
    expect(all).toHaveLength(2);
    expect(all[0]).toEqual({ id: "a", label: "A", isAbortReaction: true });
    expect(all[1]).toEqual({ id: "b", label: "B", isAbortReaction: false });
  });

  it('getAll() defaults isAbortReaction to false', () => {
    registry.register("x", { label: "X" });
    expect(registry.getAll()[0].isAbortReaction).toBe(false);
  });
});

describe('registerActions()', () => {
  let registry;

  beforeEach(() => {
    registry = new WodCombatActionRegistry();
    registerActions(registry);
  });

  it('registers exactly 7 actions (pass removed — End Turn auto-queues; move replaced by token dragging; refill clip added)', () => {
    expect(registry.size).toBe(7);
  });

  it('does NOT register "move" — movement is tracked by dragging the token', () => {
    expect(registry.has("move")).toBe(false);
  });

  const expectedActions = [
    'attack-melee', 'attack-cqc', 'attack-ranged',
    'defense',
    'cast-effect',
    'reload',
  ];

  for (const id of expectedActions) {
    it(`registers "${id}"`, () => {
      expect(registry.has(id)).toBe(true);
    });
  }

  it('does NOT register "grapple" as a top-level action', () => {
    expect(registry.has("grapple")).toBe(false);
  });

  const abortReactions = ['defense'];
  for (const id of abortReactions) {
    it(`"${id}" has isAbortReaction: true`, () => {
      expect(registry.get(id).isAbortReaction).toBe(true);
    });
  }

  const nonAbortActions = ['attack-melee', 'attack-cqc', 'attack-ranged', 'cast-effect', 'reload'];
  for (const id of nonAbortActions) {
    it(`"${id}" has isAbortReaction: false`, () => {
      expect(registry.get(id).isAbortReaction).toBe(false);
    });
  }

  it('all actions have an execute function (stubs)', () => {
    for (const id of expectedActions) {
      const handler = registry.get(id);
      expect(typeof handler.execute).toBe('function');
    }
  });

  it('all actions have buildAttackContext, buildContext, or buildDefenseContext', () => {
    for (const id of expectedActions) {
      const handler = registry.get(id);
      const hasBuild = typeof handler.buildAttackContext === 'function'
        || typeof handler.buildContext === 'function'
        || typeof handler.buildDefenseContext === 'function';
      expect(hasBuild).toBe(true);
    }
  });

  it('all actions have i18n label strings', () => {
    for (const id of expectedActions) {
      expect(typeof registry.get(id).label).toBe('string');
      expect(registry.get(id).label.startsWith('WODSYSTEM.')).toBe(true);
    }
  });
});
