import { ActionValidator } from '../../../module/combat/domain/action-validator.js';
import { WodCombatActionRegistry } from '../../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../../module/combat/actions/register-actions.js';

function makeRegistry() {
  const r = new WodCombatActionRegistry();
  registerActions(r);
  return r;
}

function makeSnapshot(overrides = {}) {
  return {
    type: overrides.type ?? "Mortal",
    system: {
      attributes: overrides.attributes ?? {},
      abilities: overrides.abilities ?? {},
    },
    items: overrides.items ?? [],
    effects: overrides.effects ?? [],
    capabilities: {
      canCastEffects: overrides.canCastEffects ?? false,
      canCountermagick: overrides.canCountermagick ?? false,
      canAttackSpirits: overrides.canAttackSpirits ?? false,
      ...(overrides.capabilities ?? {}),
    },
  };
}

function withCondition(flag) {
  return [{ flags: { wodsystem: { [flag]: true } } }];
}

function meleeWeapon() {
  return { type: "weapon", system: { equipped: true, weapon_category: "melee-blade" } };
}

function rangedWeapon(clip = 6) {
  return { type: "weapon", system: { equipped: true, weapon_category: "ranged-gun", clip } };
}

describe('ActionValidator', () => {
  let registry;

  beforeEach(() => {
    registry = makeRegistry();
  });

  describe('Mortal — no magic, no weapons', () => {
    it('returns basic actions (CQC, defense, move)', () => {
      const valid = ActionValidator.getValidActions(makeSnapshot(), registry);
      expect(valid).toContain("attack-cqc");
      expect(valid).toContain("defense");
      expect(valid).toContain("move");
    });

    it('excludes cast-effect for non-mage', () => {
      const valid = ActionValidator.getValidActions(makeSnapshot(), registry);
      expect(valid).not.toContain("cast-effect");
    });

    it('excludes spirit-attack', () => {
      const valid = ActionValidator.getValidActions(makeSnapshot(), registry);
      expect(valid).not.toContain("spirit-attack");
    });

    it('excludes attack-melee without melee weapon', () => {
      const valid = ActionValidator.getValidActions(makeSnapshot(), registry);
      expect(valid).not.toContain("attack-melee");
    });

    it('excludes attack-ranged without ranged weapon', () => {
      const valid = ActionValidator.getValidActions(makeSnapshot(), registry);
      expect(valid).not.toContain("attack-ranged");
    });

    it('defense always included (maneuver eligibility at pick time)', () => {
      const valid = ActionValidator.getValidActions(makeSnapshot(), registry);
      expect(valid).toContain("defense");
    });
  });

  describe('Armed Mortal', () => {
    it('includes attack-melee + defense with melee weapon', () => {
      const valid = ActionValidator.getValidActions(makeSnapshot({ items: [meleeWeapon()] }), registry);
      expect(valid).toContain("attack-melee");
      expect(valid).toContain("defense");
    });

    it('includes attack-ranged with ranged weapon', () => {
      const valid = ActionValidator.getValidActions(makeSnapshot({ items: [rangedWeapon()] }), registry);
      expect(valid).toContain("attack-ranged");
    });

    it('excludes attack-ranged when ammo = 0', () => {
      const valid = ActionValidator.getValidActions(makeSnapshot({ items: [rangedWeapon(0)] }), registry);
      expect(valid).not.toContain("attack-ranged");
    });
  });

  describe('Mage — canCastEffects', () => {
    it('includes cast-effect', () => {
      const valid = ActionValidator.getValidActions(makeSnapshot({
        canCastEffects: true, canCountermagick: true,
      }), registry);
      expect(valid).toContain("cast-effect");
    });
  });

  describe('Stunned (blocksActions)', () => {
    it('returns empty array', () => {
      const valid = ActionValidator.getValidActions(makeSnapshot({
        effects: withCondition("blocksActions"),
      }), registry);
      expect(valid).toEqual([]);
    });
  });

  describe('Unconscious (blocksActions)', () => {
    it('returns empty array', () => {
      const valid = ActionValidator.getValidActions(makeSnapshot({
        effects: withCondition("blocksActions"),
      }), registry);
      expect(valid).toEqual([]);
    });
  });

  describe('Blinded (blocksDefense)', () => {
    it('excludes defense', () => {
      const valid = ActionValidator.getValidActions(makeSnapshot({
        effects: withCondition("blocksDefense"),
        items: [meleeWeapon()],
      }), registry);
      expect(valid).not.toContain("defense");
    });

    it('still includes attack-cqc, move, pass', () => {
      const valid = ActionValidator.getValidActions(makeSnapshot({
        effects: withCondition("blocksDefense"),
      }), registry);
      expect(valid).toContain("attack-cqc");
      expect(valid).toContain("move");
    });
  });

  describe('Knocked Down / Immobilized', () => {
    it('excludes move', () => {
      const valid = ActionValidator.getValidActions(makeSnapshot({
        effects: withCondition("isImmobilized"),
      }), registry);
      expect(valid).not.toContain("move");
    });

    it('still includes attack-cqc', () => {
      const valid = ActionValidator.getValidActions(makeSnapshot({
        effects: withCondition("isImmobilized"),
      }), registry);
      expect(valid).toContain("attack-cqc");
    });
  });

  describe('Grappled', () => {
    it('only attack-cqc, pass, and abort reactions available', () => {
      const valid = ActionValidator.getValidActions(makeSnapshot({
        effects: withCondition("isGrappled"),
        canCastEffects: true,
        items: [meleeWeapon(), rangedWeapon()],
      }), registry);
      expect(valid).toContain("attack-cqc");
      expect(valid).toContain("defense");
      expect(valid).not.toContain("attack-melee");
      expect(valid).not.toContain("attack-ranged");
      expect(valid).not.toContain("cast-effect");
      expect(valid).not.toContain("move");
    });
  });

  describe('isAbortReactionValid', () => {
    it('returns true for defense', () => {
      expect(ActionValidator.isAbortReactionValid("defense", registry)).toBe(true);
    });

    it('returns false for attack-melee', () => {
      expect(ActionValidator.isAbortReactionValid("attack-melee", registry)).toBe(false);
    });

    it('returns false for unknown action', () => {
      expect(ActionValidator.isAbortReactionValid("nonexistent", registry)).toBe(false);
    });
  });
});
