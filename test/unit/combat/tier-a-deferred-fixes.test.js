import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ManeuverEffectProcessor } from '../../../module/combat/domain/maneuver-effect-processor.js';
import { ManeuverRegistry, registerManeuvers } from '../../../module/combat/domain/maneuver-registry.js';
import { WodCombatManager } from '../../../module/combat/wod-combat-manager.js';
import { DamageApplicator } from '../../../module/combat/domain/damage-applicator.js';
import { CombatConditionApplicator } from '../../../module/combat/domain/combat-condition-applicator.js';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const statusEffectsPath = resolve(__dirname, '../../../datasource/status-effects.json');
const statusEffectsData = JSON.parse(readFileSync(statusEffectsPath, 'utf-8'));

function makeSnapshot(overrides = {}) {
  return {
    system: {
      attributes: { strength: 3, dexterity: 3, stamina: 2, ...overrides.attributes },
      abilities: { brawl: 3, melee: 3, ...overrides.abilities },
      health: { derived: { currentPenalty: 0 } },
    },
    items: overrides.items ?? [],
    effects: overrides.effects ?? [],
    capabilities: overrides.capabilities ?? {},
  };
}

describe('8-INT-010 — Tier A Deferred Fixes', () => {

  describe('AC1: maneuverUseless blocks damage', () => {
    it('modifySoakContext returns maneuverUseless: true when armor >= uselessAbove', () => {
      const config = { armorInteraction: { bypasses: false, uselessAbove: 3 } };
      const result = ManeuverEffectProcessor.modifySoakContext(config, { armorDice: 4, armorRating: 4 });
      expect(result.maneuverUseless).toBe(true);
    });

    it('modifySoakContext returns maneuverUseless: false when armor < uselessAbove', () => {
      const config = { armorInteraction: { bypasses: false, uselessAbove: 3 } };
      const result = ManeuverEffectProcessor.modifySoakContext(config, { armorDice: 2, armorRating: 2 });
      expect(result.maneuverUseless).toBe(false);
    });
  });

  describe('AC2: selfEffect.modifier forwarded', () => {
    beforeEach(() => {
      vi.spyOn(CombatConditionApplicator, 'apply').mockResolvedValue({ applied: true });
    });

    it('forwards modifier to CombatConditionApplicator.apply()', async () => {
      const config = { selfEffect: { condition: "vulnerability", when: "always", duration: "until-end-of-turn", modifier: -1 } };
      const attacker = { id: "att", name: "Test", uuid: "Actor.att", system: { attributes: {}, abilities: {}, health: { derived: { currentPenalty: 0 } } }, effects: [] };
      const result = { netSuccesses: 2, netDamage: 1 };

      await ManeuverEffectProcessor.process(config, result, attacker, attacker);

      expect(CombatConditionApplicator.apply).toHaveBeenCalledWith(
        attacker, "vulnerability",
        expect.objectContaining({ modifier: -1, duration: "until-end-of-turn" })
      );
    });

    it('forwards null modifier when not specified', async () => {
      const config = { selfEffect: { condition: "stunned", when: "always", duration: "1-turn" } };
      const attacker = { id: "att", name: "Test", uuid: "Actor.att", system: { attributes: {}, abilities: {}, health: { derived: { currentPenalty: 0 } } }, effects: [] };

      await ManeuverEffectProcessor.process(config, { netSuccesses: 1, netDamage: 0 }, attacker, attacker);

      expect(CombatConditionApplicator.apply).toHaveBeenCalledWith(
        attacker, "stunned",
        expect.objectContaining({ modifier: null })
      );
    });
  });

  describe('AC4: Defeated combatants skipped in tick processing', () => {
    beforeEach(() => {
      vi.spyOn(DamageApplicator, 'apply').mockResolvedValue({ damageApplied: 1 });
    });

    it('skips defeated combatant', async () => {
      const actor = {
        id: "dead", name: "Dead Guy",
        uuid: "Actor.dead",
        system: { attributes: { stamina: 2 }, abilities: {}, health: { derived: { currentPenalty: 0 } } },
        effects: [{ name: "Bleeding", flags: { wodsystem: { tickEffect: { damage: "fixed:1", damageType: "L", perRound: true } } } }],
      };
      const combat = {
        combatants: [{ actor, defeated: true }],
      };

      const results = await WodCombatManager.processOngoingEffects(combat);
      expect(results).toHaveLength(0);
      expect(DamageApplicator.apply).not.toHaveBeenCalled();
    });

    it('processes non-defeated combatant normally', async () => {
      const actor = {
        id: "alive", name: "Alive",
        uuid: "Actor.alive",
        system: { attributes: { stamina: 2 }, abilities: {}, health: { derived: { currentPenalty: 0 } } },
        effects: [{ name: "Bleeding", flags: { wodsystem: { tickEffect: { damage: "fixed:1", damageType: "L", perRound: true } } } }],
      };
      const combat = {
        combatants: [{ actor, defeated: false }],
      };

      const results = await WodCombatManager.processOngoingEffects(combat);
      expect(results).toHaveLength(1);
      expect(DamageApplicator.apply).toHaveBeenCalled();
    });
  });

  describe('AC5: Hold/Clinch apply grappling to initiator', () => {
    let registry;

    beforeEach(() => {
      registry = new ManeuverRegistry();
      registerManeuvers(registry);
    });

    it('hold has appliesEffectToSelf: "grappling"', () => {
      const config = registry.compute("hold", makeSnapshot({
        effects: [{ flags: { wodsystem: { role: "gate", gatesManeuvers: ["hold"] } } }],
      }));
      expect(config.appliesEffectToSelf).toBe("grappling");
    });

    it('clinch has appliesEffectToSelf: "grappling"', () => {
      const config = registry.compute("clinch", makeSnapshot({
        effects: [{ flags: { wodsystem: { role: "gate", gatesManeuvers: ["clinch"] } } }],
      }));
      expect(config.appliesEffectToSelf).toBe("grappling");
    });
  });

  describe('AC6: Older effects have explicit direction: "self"', () => {
    const effectMap = new Map(statusEffectsData.effects.map(e => [e.id, e]));

    for (const id of ["wounded", "intoxicated", "stimulated", "crashed"]) {
      it(`${id} changes[] have explicit direction: "self"`, () => {
        const effect = effectMap.get(id);
        expect(effect).toBeDefined();
        for (const change of effect.changes) {
          if (change.key.startsWith("system.modifiers.")) {
            expect(change.direction).toBe("self");
          }
        }
      });
    }
  });
});
