/**
 * STORY-INT-004 — AoE Dispatch + Falloff Integration Tests
 *
 * Real imports: AoEResolver, EnvironmentalHazardApplicator, ToxinApplicator, DamageApplicator
 * Mock only: WodDicePool.roll() (queue), actor.update() (spy)
 */
import { AoEResolver } from '../../module/combat/domain/aoe-resolver.js';
import { EnvironmentalHazardApplicator } from '../../module/combat/domain/environmental-hazard-applicator.js';
import { ToxinApplicator } from '../../module/combat/domain/toxin-applicator.js';

let _rollQueue = [];
global.WodDicePool = {
  roll: vi.fn(async (ctx) => {
    if (_rollQueue.length > 0) return _rollQueue.shift();
    return { successes: 2, ones: 0, botch: false, dice: [] };
  }),
};
function queueRolls(...results) { _rollQueue.push(...results); }
function roll(successes) {
  return { successes, ones: 0, botch: false, dice: [] };
}

function makeHealthLevels() {
  return [
    { index: 0, name: "Bruised",       penalty: 0,  damageType: null, marked: false },
    { index: 1, name: "Hurt",          penalty: -1, damageType: null, marked: false },
    { index: 2, name: "Injured",       penalty: -1, damageType: null, marked: false },
    { index: 3, name: "Wounded",       penalty: -2, damageType: null, marked: false },
    { index: 4, name: "Mauled",        penalty: -2, damageType: null, marked: false },
    { index: 5, name: "Crippled",      penalty: -5, damageType: null, marked: false },
    { index: 6, name: "Incapacitated", penalty: 0,  damageType: null, marked: false },
  ];
}

function makeActor(id = "actor-1", stamina = 3) {
  return {
    id,
    type: "Mortal",
    system: {
      attributes: { stamina },
      miscellaneous: { health: { maximum: 7, levels: makeHealthLevels(), derived: { currentPenalty: 0, totalDamage: 0, bashingDamage: 0, lethalDamage: 0, aggravatedDamage: 0, isIncapacitated: false } } },
    },
    effects: [],
    flags: { wodsystem: {} },
    update: vi.fn(async () => {}),
  };
}

function makeToken(id, actor, distanceFromCenter = 0) {
  return { id, actor, distanceFromCenter };
}

function makeExplosiveItem(overrides = {}) {
  return {
    name: overrides.name ?? "Grenade",
    system: {
      subtype: "explosive",
      blast_area: overrides.blast_area ?? 1,    // 1 = ~3.3 yards
      blast_power: overrides.blast_power ?? 4,
      damage_type: overrides.damage_type ?? "L",
      burn: overrides.burn ?? false,
    },
  };
}

function makeToxinItem(overrides = {}) {
  return {
    name: overrides.name ?? "Gas Grenade",
    system: {
      subtype: "toxin",
      toxin_rating: overrides.toxin_rating ?? 3,
      toxin_difficulty: overrides.toxin_difficulty ?? 7,
      damage_type: overrides.damage_type ?? "B",
      drugConditionId: overrides.drugConditionId ?? null,
    },
  };
}

const mockManager = {
  enableCoreEffect: vi.fn(async () => {}),
  disableCoreEffect: vi.fn(async () => {}),
  isCoreEffectEnabled: vi.fn(() => false),
};

beforeEach(() => {
  vi.clearAllMocks();
  _rollQueue = [];
  game.wod.coreEffectsManager = mockManager;
  mockManager.isCoreEffectEnabled.mockReturnValue(false);
});

describe('AoEResolver dispatch', () => {

  describe('Explosive subtype → EnvironmentalHazardApplicator', () => {
    it('AoE1: explicit explosive subtype routes to EnvironmentalHazardApplicator', async () => {
      const spy = vi.spyOn(EnvironmentalHazardApplicator, 'apply');
      const actor = makeActor("a1");
      const tokens = [makeToken("tok1", actor, 0)];

      queueRolls(roll(3)); // blast roll → 3 successes → 3L

      const result = await AoEResolver.resolve(makeExplosiveItem(), tokens);

      expect(spy).toHaveBeenCalledWith(actor, "explosion", expect.any(Object));
      expect(result.results).toHaveLength(1);
      spy.mockRestore();
    });

    it('AoE2: item with blast_power inferred as explosive', async () => {
      const item = { name: "Improvised Bomb", system: { blast_area: 0, blast_power: 3, damage_type: "L" } };
      const actor = makeActor("a1");
      const tokens = [makeToken("tok1", actor, 0)];

      queueRolls(roll(2));

      const result = await AoEResolver.resolve(item, tokens);
      expect(result.subtype).toBe("explosive");
    });

    it('AoE3: three targets all receive damage (independent calls)', async () => {
      const actors = [makeActor("a1"), makeActor("a2"), makeActor("a3")];
      const tokens = actors.map((a, i) => makeToken(`tok${i+1}`, a, 0));

      // 3 blast rolls (one per token)
      queueRolls(roll(2), roll(2), roll(2));

      const result = await AoEResolver.resolve(makeExplosiveItem(), tokens);

      expect(result.results).toHaveLength(3);
      actors.forEach(a => expect(a.update).toHaveBeenCalled());
    });
  });

  describe('Toxin subtype → ToxinApplicator', () => {
    it('AoE4: explicit toxin subtype routes to ToxinApplicator', async () => {
      const spy = vi.spyOn(ToxinApplicator, 'apply');
      const actor = makeActor("a1");
      const tokens = [makeToken("tok1", actor, 0)];

      // resistance roll 0, damage roll 1
      queueRolls(roll(0), roll(1));

      const result = await AoEResolver.resolve(makeToxinItem(), tokens);

      expect(spy).toHaveBeenCalled();
      expect(result.subtype).toBe("toxin");
      spy.mockRestore();
    });

    it('AoE5: item with toxin_rating inferred as toxin', async () => {
      const item = { name: "Poison Cloud", system: { toxin_rating: 2, damage_type: "B" } };
      const actor = makeActor("a1");
      const tokens = [makeToken("tok1", actor, 0)];

      queueRolls(roll(0), roll(1));

      const result = await AoEResolver.resolve(item, tokens);
      expect(result.subtype).toBe("toxin");
    });

    it('AoE6: two toxin targets processed independently', async () => {
      const actors = [makeActor("a1"), makeActor("a2")];
      const tokens = actors.map((a, i) => makeToken(`tok${i+1}`, a, 0));

      // 2 tokens × (resistance + damage)
      queueRolls(roll(0), roll(2), roll(0), roll(1));

      const result = await AoEResolver.resolve(makeToxinItem(), tokens);

      expect(result.results).toHaveLength(2);
      expect(result.results[0].tokenId).toBe("tok1");
      expect(result.results[1].tokenId).toBe("tok2");
    });
  });

  describe('Empty and edge cases', () => {
    it('AoE7: empty token list → no applicator calls, no error', async () => {
      const result = await AoEResolver.resolve(makeExplosiveItem(), []);
      expect(result.results).toHaveLength(0);
      expect(result.tokenCount).toBe(0);
    });

    it('AoE8: token without actor skipped gracefully', async () => {
      const tokens = [
        { id: "tok1", actor: null, distanceFromCenter: 0 },
        makeToken("tok2", makeActor("a2"), 0),
      ];

      queueRolls(roll(2));

      const result = await AoEResolver.resolve(makeExplosiveItem(), tokens);
      // Only tok2 produces a result (tok1 skipped)
      expect(result.results).toHaveLength(1);
      expect(result.results[0].tokenId).toBe("tok2");
    });
  });

  describe('processOnHitEffects', () => {
    it('AoE9: bonusDamage effect applies extra damage via DamageApplicator', async () => {
      const actor = makeActor("a1");
      const ammo = {
        system: {
          onHitEffects: [{ type: "bonusDamage", amount: 2, damageType: "L" }],
        },
      };

      const results = await AoEResolver.processOnHitEffects(actor, ammo, {});
      expect(results).toHaveLength(1);
      expect(results[0].effectType).toBe("bonusDamage");
      expect(actor.update).toHaveBeenCalled();
    });

    it('AoE10: condition effect applies condition via CombatConditionApplicator', async () => {
      const actor = makeActor("a1");
      const ammo = {
        system: {
          onHitEffects: [{ type: "condition", conditionId: "blinded" }],
        },
      };

      const results = await AoEResolver.processOnHitEffects(actor, ammo, {});
      expect(results[0].effectType).toBe("condition");
      expect(mockManager.enableCoreEffect).toHaveBeenCalledWith(actor, "blinded", "combat", null);
    });

    it('AoE11: unknown effect type returns { unknown: true }', async () => {
      const actor = makeActor("a1");
      const ammo = {
        system: { onHitEffects: [{ type: "unknownEffect" }] },
      };
      const results = await AoEResolver.processOnHitEffects(actor, ammo, {});
      expect(results[0].unknown).toBe(true);
    });

    it('AoE12: null ammo returns empty array', async () => {
      const actor = makeActor("a1");
      const results = await AoEResolver.processOnHitEffects(actor, null, {});
      expect(results).toHaveLength(0);
    });
  });

  describe('applyPoisonedWeapon', () => {
    it('AoE13: poisoned weapon applies toxin to target and decrements uses', async () => {
      const actor = makeActor("a1");
      const weapon = {
        system: {
          appliedToxin: { name: "Cobra Venom", rating: 3, damageType: "L", uses: 2 },
        },
      };

      // resistance roll 0, damage roll 1
      queueRolls(roll(0), roll(1));

      const result = await AoEResolver.applyPoisonedWeapon(actor, weapon);
      expect(result.applied).toBe(true);
      expect(result.usesRemaining).toBe(1);
    });

    it('AoE14: weapon with 0 uses → not applied', async () => {
      const actor = makeActor("a1");
      const weapon = {
        system: { appliedToxin: { name: "Empty Venom", rating: 2, uses: 0 } },
      };

      const result = await AoEResolver.applyPoisonedWeapon(actor, weapon);
      expect(result.applied).toBe(false);
    });

    it('AoE15: weapon without appliedToxin → not applied', async () => {
      const actor = makeActor("a1");
      const weapon = { system: {} };

      const result = await AoEResolver.applyPoisonedWeapon(actor, weapon);
      expect(result.applied).toBe(false);
    });
  });
});
