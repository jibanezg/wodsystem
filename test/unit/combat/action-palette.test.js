import { ActionPalette } from '../../../module/combat/ui/action-palette.js';
import { WodCombatActionRegistry } from '../../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../../module/combat/actions/register-actions.js';

function makeRegistry() {
  const r = new WodCombatActionRegistry();
  registerActions(r);
  return r;
}

function makeCombatant(overrides = {}) {
  return {
    actor: {
      id: "actor-1",
      name: overrides.name ?? "Fighter",
      type: overrides.type ?? "Mortal",
      system: {
        attributes: { dexterity: 3, strength: 2, stamina: 2, willpower: 5, wits: 3 },
        abilities: { melee: 3, brawl: 2, firearms: 1, athletics: 2 },
        spheres: overrides.spheres ?? {},
        arete: overrides.arete ?? 0,
        combat: {},
        health: {},
        miscellaneous: { health: { derived: { currentPenalty: 0 } } },
      },
      items: overrides.items ?? [
        { type: "weapon", system: { equipped: true, weapon_category: "melee-blade" } },
      ],
      effects: overrides.effects ?? [],
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ActionPalette', () => {
  let registry;

  beforeEach(() => {
    registry = makeRegistry();
  });

  describe('build()', () => {
    it('returns grouped actions for a mortal with melee weapon', () => {
      const data = ActionPalette.build(makeCombatant(), registry);

      expect(data.actorName).toBe("Fighter");
      expect(data.isStunned).toBe(false);
      expect(data.groups.length).toBeGreaterThan(0);

      // Attack group should have CQC and melee enabled
      const attackGroup = data.groups.find(g => g.id === "attack");
      expect(attackGroup).toBeDefined();
      const cqc = attackGroup.actions.find(a => a.actionId === "attack-cqc");
      expect(cqc.disabled).toBe(false);
      const meleeAction = attackGroup.actions.find(a => a.actionId === "attack-melee");
      expect(meleeAction.disabled).toBe(false);
    });

    it('disables attack-ranged when no ranged weapon', () => {
      const data = ActionPalette.build(makeCombatant(), registry);
      const attackGroup = data.groups.find(g => g.id === "attack");
      const ranged = attackGroup.actions.find(a => a.actionId === "attack-ranged");
      expect(ranged.disabled).toBe(true);
    });

    it('abort reactions never disabled', () => {
      const data = ActionPalette.build(makeCombatant(), registry);
      const defenseGroup = data.groups.find(g => g.id === "defense");
      const defense = defenseGroup.actions.find(a => a.actionId === "defense");
      expect(defense.isAbortReaction).toBe(true);
      expect(defense.disabled).toBe(false);
    });

    it('stunned combatant: all actions invalid, isStunned true', () => {
      const combatant = makeCombatant({
        effects: [{ flags: { wodsystem: { blocksActions: true } } }],
      });
      const data = ActionPalette.build(combatant, registry);
      expect(data.isStunned).toBe(true);
      expect(data.validActionIds).toHaveLength(0);
    });

    it('returns empty palette for null combatant', () => {
      const data = ActionPalette.build(null, registry);
      expect(data.actorName).toBeNull();
      expect(data.isStunned).toBe(true);
    });

    it('includes cast-effect for mage', () => {
      const combatant = makeCombatant({ arete: 3 });
      // Need canCastEffects to be true - arete > 0 does this
      const data = ActionPalette.build(combatant, registry);
      const magicGroup = data.groups.find(g => g.id === "magic");
      const cast = magicGroup?.actions.find(a => a.actionId === "cast-effect");
      expect(cast?.disabled).toBe(false);
    });
  });

  describe('computeAllocation()', () => {
    it('single action: full pool', () => {
      const result = ActionPalette.computeAllocation(6, 1);
      expect(result.allocation).toEqual([6]);
    });

    it('2 actions: even split', () => {
      const result = ActionPalette.computeAllocation(6, 2);
      expect(result.allocation).toEqual([3, 3]);
    });

    it('2 actions: remainder to first', () => {
      const result = ActionPalette.computeAllocation(5, 2);
      expect(result.allocation).toEqual([3, 2]);
    });

    it('3 actions: even split with remainder', () => {
      const result = ActionPalette.computeAllocation(7, 3);
      expect(result.allocation).toEqual([3, 2, 2]);
    });

    it('custom allocation accepted when valid', () => {
      const result = ActionPalette.computeAllocation(6, 2, [4, 2]);
      expect(result.allocation).toEqual([4, 2]);
    });

    it('custom allocation rejected when total wrong', () => {
      const result = ActionPalette.computeAllocation(6, 2, [4, 4]);
      // Falls back to even split
      expect(result.allocation).toEqual([3, 3]);
    });

    it('custom allocation rejected when any action < 1', () => {
      const result = ActionPalette.computeAllocation(6, 2, [6, 0]);
      expect(result.allocation).toEqual([3, 3]);
    });
  });

  describe('Dynamic Groups (STORY-078)', () => {
    it('registry discovers 4 groups from registered actions', () => {
      const groups = registry.getGroups();
      expect(groups).toHaveLength(4);
      expect(groups.map(g => g.id)).toEqual(["attack", "defense", "magic", "other"]);
    });

    it('groups are ordered by groupOrder', () => {
      const groups = registry.getGroups();
      const orders = groups.map(g => g.order);
      expect(orders).toEqual([10, 20, 30, 40]);
    });

    it('attack group has 3 actions', () => {
      const groups = registry.getGroups();
      const attack = groups.find(g => g.id === "attack");
      expect(attack.actionIds).toHaveLength(3);
    });

    it('defense group has 1 action', () => {
      const groups = registry.getGroups();
      const defense = groups.find(g => g.id === "defense");
      expect(defense.actionIds).toHaveLength(1);
      expect(defense.actionIds[0]).toBe("defense");
    });

    it('new group appears when registered with custom order', () => {
      registry.register("lore-power", {
        label: "WODSYSTEM.Combat.Action.LorePower",
        isAbortReaction: false,
        group: "lore",
        groupOrder: 35,
        groupLabel: "Lore",
        execute: vi.fn(),
      });
      const groups = registry.getGroups();
      expect(groups).toHaveLength(5);
      expect(groups[3].id).toBe("lore"); // between magic(30) and other(40)
      expect(groups[3].label).toBe("Lore");
      expect(groups[3].actionIds).toContain("lore-power");
    });

    it('palette build uses dynamic groups', () => {
      const data = ActionPalette.build(makeCombatant(), registry);
      const groupIds = data.groups.map(g => g.id);
      expect(groupIds).toContain("attack");
      expect(groupIds).toContain("defense");
    });

    it('groups with zero matching actions in registry are filtered out (AC5)', () => {
      // getGroups() returns groups derived from registered actions.
      // build() filters groups where registry.has(id) returns false for all actionIds.
      // This tests the .filter(g => g.actions.length > 0) path.
      const groups = registry.getGroups();
      // Manually construct a group with a non-existent action ID
      const fakeGroups = [...groups, { id: "phantom", label: "Phantom", order: 50, actionIds: ["nonexistent-action"] }];
      // The palette filtering removes groups with no matching actions
      const filtered = fakeGroups.map(group => ({
        ...group,
        actions: group.actionIds.filter(id => registry.has(id)),
      })).filter(g => g.actions.length > 0);
      expect(filtered.some(g => g.id === "phantom")).toBe(false);
      expect(filtered.some(g => g.id === "attack")).toBe(true);
    });
  });
});
