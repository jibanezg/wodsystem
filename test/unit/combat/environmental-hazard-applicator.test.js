import { EnvironmentalHazardApplicator } from '../../../module/combat/domain/environmental-hazard-applicator.js';
import { DamageApplicator } from '../../../module/combat/domain/damage-applicator.js';

let _rollQueue = [];
global.WodDicePool = {
  roll: vi.fn(async (ctx) => {
    if (_rollQueue.length > 0) return _rollQueue.shift();
    return { successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: ctx.pool, finalDifficulty: ctx.difficulty };
  }),
};

function makeTarget(overrides = {}) {
  return {
    id: overrides.id ?? "target-1",
    name: "Target",
    type: "Mortal",
    system: {
      attributes: { stamina: overrides.stamina ?? 2 },
      miscellaneous: {
        health: {
          maximum: 7,
          levels: makeLevels(),
          derived: { currentPenalty: 0, totalDamage: 0, bashingDamage: 0, lethalDamage: 0, aggravatedDamage: 0, isIncapacitated: false },
        },
      },
    },
    update: vi.fn(async () => {}),
  };
}

function makeLevels() {
  return Array.from({ length: 7 }, (_, i) => ({
    index: i,
    name: ["Bruised", "Hurt", "Injured", "Wounded", "Mauled", "Crippled", "Incapacitated"][i],
    penalty: [0, -1, -1, -2, -2, -5, 0][i],
    damageType: null,
    marked: false,
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  _rollQueue = [];
});

describe('EnvironmentalHazardApplicator', () => {

  // --- Fire ---

  describe('Fire Contact', () => {
    it('rolls 1 die Aggravated diff 6', async () => {
      _rollQueue = [{ successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 1, finalDifficulty: 6 }];
      const target = makeTarget();
      const result = await EnvironmentalHazardApplicator.apply(target, "fire-contact");

      expect(result.hazardType).toBe("fire-contact");
      expect(result.damagePool).toBe(1);
      expect(result.roll).not.toBeNull();
      expect(result.netDamage).toBe(1);
      expect(WodDicePool.roll).toHaveBeenCalledWith(expect.objectContaining({ pool: 1, difficulty: 6 }));
      expect(target.update).toHaveBeenCalled();
    });
  });

  describe('Fire Immersed', () => {
    it('rolls 3 dice Aggravated diff 6', async () => {
      _rollQueue = [{ successes: 2, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 3, finalDifficulty: 6 }];
      const target = makeTarget();
      const result = await EnvironmentalHazardApplicator.apply(target, "fire-immersed");

      expect(result.damagePool).toBe(3);
      expect(result.netDamage).toBe(2);
      expect(WodDicePool.roll).toHaveBeenCalledWith(expect.objectContaining({ pool: 3, difficulty: 6 }));
    });
  });

  // --- Explosions ---

  describe('Explosion', () => {
    it('uses blastPower as dice pool, Lethal by default, diff 6', async () => {
      _rollQueue = [{ successes: 5, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 12, finalDifficulty: 6 }];
      const target = makeTarget();
      const result = await EnvironmentalHazardApplicator.apply(target, "explosion", {
        blastPower: 12,
        damageType: "L",
      });

      expect(result.damagePool).toBe(12);
      expect(result.netDamage).toBe(5);
      expect(WodDicePool.roll).toHaveBeenCalledWith(expect.objectContaining({ pool: 12, difficulty: 6 }));
    });

    it('fire-based explosions use diff 4', async () => {
      _rollQueue = [{ successes: 4, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 8, finalDifficulty: 4 }];
      const target = makeTarget();
      await EnvironmentalHazardApplicator.apply(target, "explosion", {
        blastPower: 8,
        damageType: "A",
        isFireBased: true,
      });

      expect(WodDicePool.roll).toHaveBeenCalledWith(expect.objectContaining({ pool: 8, difficulty: 4 }));
    });

    it('duck-and-cover reduces dice pool before rolling', async () => {
      _rollQueue = [{ successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 9, finalDifficulty: 6 }];
      const target = makeTarget();
      const result = await EnvironmentalHazardApplicator.apply(target, "explosion", {
        blastPower: 12,
        duckAndCoverSuccesses: 3,
      });

      expect(result.damagePool).toBe(9); // 12 - 3
      expect(WodDicePool.roll).toHaveBeenCalledWith(expect.objectContaining({ pool: 9 }));
    });

    it('distance falloff reduces successes after rolling', async () => {
      _rollQueue = [{ successes: 5, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 12, finalDifficulty: 6 }];
      const target = makeTarget();
      const result = await EnvironmentalHazardApplicator.apply(target, "explosion", {
        blastPower: 12,
        distanceFalloff: 3, // 3 yards beyond blast area
      });

      expect(result.netDamage).toBe(2); // 5 successes - 3 falloff
    });

    it('cover rating reduces successes after rolling', async () => {
      _rollQueue = [{ successes: 5, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 12, finalDifficulty: 6 }];
      const target = makeTarget();
      const result = await EnvironmentalHazardApplicator.apply(target, "explosion", {
        blastPower: 12,
        coverRating: 2,
      });

      expect(result.netDamage).toBe(3); // 5 - 2
    });

    it('falloff + cover combined, clamped at 0', async () => {
      _rollQueue = [{ successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 12, finalDifficulty: 6 }];
      const target = makeTarget();
      const result = await EnvironmentalHazardApplicator.apply(target, "explosion", {
        blastPower: 12,
        distanceFalloff: 2,
        coverRating: 3,
      });

      expect(result.netDamage).toBe(0); // 3 - 2 - 3 = -2 → clamped to 0
    });

    it('concussion grenade: Bashing, diff 6', async () => {
      _rollQueue = [{ successes: 4, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 8, finalDifficulty: 6 }];
      const target = makeTarget();
      const result = await EnvironmentalHazardApplicator.apply(target, "explosion", {
        blastPower: 8,
        damageType: "B",
      });

      expect(result.healthUpdate.damageType).toBe("B");
    });
  });

  // --- Falls ---

  describe('Fall', () => {
    it('20 feet soft surface = 2 dice Bashing', async () => {
      _rollQueue = [{ successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 2, finalDifficulty: 6 }];
      const target = makeTarget();
      const result = await EnvironmentalHazardApplicator.apply(target, "fall", { feet: 20 });

      expect(result.damagePool).toBe(2);
      expect(WodDicePool.roll).toHaveBeenCalledWith(expect.objectContaining({ pool: 2 }));
    });

    it('40 feet hard surface = 6 dice (4 + 2)', async () => {
      _rollQueue = [{ successes: 3, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 6, finalDifficulty: 6 }];
      const target = makeTarget();
      const result = await EnvironmentalHazardApplicator.apply(target, "fall", { feet: 40, hardSurface: true });

      expect(result.damagePool).toBe(6); // ceil(40/10)=4 + 2
    });

    it('caps at 10 dice (before hard surface bonus)', async () => {
      _rollQueue = [{ successes: 5, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 12, finalDifficulty: 6 }];
      const target = makeTarget();
      const result = await EnvironmentalHazardApplicator.apply(target, "fall", { feet: 200, hardSurface: true });

      expect(result.damagePool).toBe(12); // min(10, 20) = 10 + 2
    });

    it('athletics successes reduce pool', async () => {
      _rollQueue = [{ successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 1, finalDifficulty: 6 }];
      const target = makeTarget();
      const result = await EnvironmentalHazardApplicator.apply(target, "fall", {
        feet: 30,
        athleticsSuccesses: 2,
      });

      expect(result.damagePool).toBe(1); // ceil(30/10)=3 - 2
    });

    it('15 feet rounds up to 2 dice', async () => {
      _rollQueue = [{ successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 2, finalDifficulty: 6 }];
      const target = makeTarget();
      const result = await EnvironmentalHazardApplicator.apply(target, "fall", { feet: 15 });

      expect(result.damagePool).toBe(2); // ceil(15/10) = 2
    });
  });

  // --- Electrocution (fixed health levels, no roll per A18) ---

  describe('Electrocution', () => {
    it('minor: 2 Lethal, no roll', async () => {
      const target = makeTarget();
      const result = await EnvironmentalHazardApplicator.apply(target, "electrocution-minor");

      expect(result.hazardType).toBe("electrocution-minor");
      expect(result.damagePool).toBe(2);
      expect(result.roll).toBeNull();
      expect(result.netDamage).toBe(2);
      expect(WodDicePool.roll).not.toHaveBeenCalled();
      expect(target.update).toHaveBeenCalled();
    });

    it('major: 4 Lethal, no roll', async () => {
      const target = makeTarget();
      const result = await EnvironmentalHazardApplicator.apply(target, "electrocution-major");

      expect(result.netDamage).toBe(4);
      expect(result.roll).toBeNull();
    });

    it('severe: 6 Lethal, no roll', async () => {
      const target = makeTarget();
      const result = await EnvironmentalHazardApplicator.apply(target, "electrocution-severe");

      expect(result.netDamage).toBe(6);
      expect(result.roll).toBeNull();
    });

    it('fatal: 8 Lethal, no roll', async () => {
      const target = makeTarget();
      const result = await EnvironmentalHazardApplicator.apply(target, "electrocution-fatal");

      expect(result.netDamage).toBe(8);
      expect(result.roll).toBeNull();
    });
  });

  // --- Drowning ---

  describe('Drowning', () => {
    it('1 Lethal per turn, no roll, no soak', async () => {
      const target = makeTarget();
      const result = await EnvironmentalHazardApplicator.apply(target, "drowning");

      expect(result.damagePool).toBe(1);
      expect(result.roll).toBeNull();
      expect(result.netDamage).toBe(1);
      expect(result.healthUpdate.damageType).toBe("L");
      expect(WodDicePool.roll).not.toHaveBeenCalled();
    });
  });

  // --- Cold/Heat ---

  describe('Cold/Heat', () => {
    it('1 Bashing per scene, no roll', async () => {
      const target = makeTarget();
      const result = await EnvironmentalHazardApplicator.apply(target, "cold-heat");

      expect(result.damagePool).toBe(1);
      expect(result.roll).toBeNull();
      expect(result.healthUpdate.damageType).toBe("B");
    });
  });

  // --- Starvation / Dehydration ---

  describe('Starvation', () => {
    it('1 Lethal, no roll', async () => {
      const target = makeTarget();
      const result = await EnvironmentalHazardApplicator.apply(target, "starvation");

      expect(result.netDamage).toBe(1);
      expect(result.roll).toBeNull();
      expect(result.healthUpdate.damageType).toBe("L");
    });
  });

  describe('Dehydration', () => {
    it('1 Lethal, no roll', async () => {
      const target = makeTarget();
      const result = await EnvironmentalHazardApplicator.apply(target, "dehydration");

      expect(result.netDamage).toBe(1);
      expect(result.roll).toBeNull();
      expect(result.healthUpdate.damageType).toBe("L");
    });
  });

  // --- Edge cases ---

  describe('Edge cases', () => {
    it('unknown hazard type throws', async () => {
      await expect(EnvironmentalHazardApplicator.apply(makeTarget(), "lava-bath"))
        .rejects.toThrow("Unknown hazard type: lava-bath");
    });

    it('zero-foot fall produces 0 pool', async () => {
      const target = makeTarget();
      const result = await EnvironmentalHazardApplicator.apply(target, "fall", { feet: 0 });

      expect(result.damagePool).toBe(0);
      expect(result.netDamage).toBe(0);
      expect(WodDicePool.roll).not.toHaveBeenCalled();
    });

    it('explosion with 0 blastPower produces 0 damage', async () => {
      const target = makeTarget();
      const result = await EnvironmentalHazardApplicator.apply(target, "explosion", { blastPower: 0 });

      expect(result.damagePool).toBe(0);
      expect(result.netDamage).toBe(0);
      expect(WodDicePool.roll).not.toHaveBeenCalled();
    });

    it('emits HAZARD_APPLIED hook', async () => {
      _rollQueue = [{ successes: 1, ones: 0, botch: false, dice: [], modifiers: [], finalPool: 1, finalDifficulty: 6 }];
      await EnvironmentalHazardApplicator.apply(makeTarget(), "fire-contact");

      expect(Hooks.callAll).toHaveBeenCalledWith(
        "wod.combat.hazardApplied",
        expect.objectContaining({ hazardType: "fire-contact" })
      );
    });
  });
});
