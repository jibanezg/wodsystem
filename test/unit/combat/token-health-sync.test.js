import { TokenHealthSync } from '../../../module/combat/ui/token-health-sync.js';

function makeLevels(markedUpTo = -1, damageType = "L") {
  return Array.from({ length: 7 }, (_, i) => ({
    index: i,
    name: ["Bruised", "Hurt", "Injured", "Wounded", "Mauled", "Crippled", "Incapacitated"][i],
    penalty: [0, -1, -1, -2, -2, -5, 0][i],
    damageType: i <= markedUpTo ? damageType : null,
    marked: i <= markedUpTo,
  }));
}

function makeActor(markedUpTo = -1) {
  return {
    id: "actor-1",
    system: {
      miscellaneous: {
        health: {
          levels: makeLevels(markedUpTo),
          derived: {},
        },
      },
    },
  };
}

describe('TokenHealthSync', () => {

  describe('refresh()', () => {
    it('Healthy (no marks) → null status', async () => {
      const result = await TokenHealthSync.refresh(makeActor(-1));
      expect(result.status).toBeNull();
      expect(result.level).toBe("healthy");
    });

    it('Bruised (level 0) → null status', async () => {
      const result = await TokenHealthSync.refresh(makeActor(0));
      expect(result.status).toBeNull();
      expect(result.level).toBe("bruised");
    });

    it('Hurt (level 1) → wounded status', async () => {
      const result = await TokenHealthSync.refresh(makeActor(1));
      expect(result.status).toBe("wounded");
      expect(result.level).toBe("hurt");
    });

    it('Injured (level 2) → wounded status', async () => {
      const result = await TokenHealthSync.refresh(makeActor(2));
      expect(result.status).toBe("wounded");
      expect(result.level).toBe("injured");
    });

    it('Wounded (level 3) → wounded status', async () => {
      const result = await TokenHealthSync.refresh(makeActor(3));
      expect(result.status).toBe("wounded");
      expect(result.level).toBe("wounded");
    });

    it('Mauled (level 4) → wounded status', async () => {
      const result = await TokenHealthSync.refresh(makeActor(4));
      expect(result.status).toBe("wounded");
      expect(result.level).toBe("mauled");
    });

    it('Crippled (level 5) → prone status', async () => {
      const result = await TokenHealthSync.refresh(makeActor(5));
      expect(result.status).toBe("prone");
      expect(result.level).toBe("crippled");
    });

    it('Incapacitated (level 6) → unconscious status', async () => {
      const result = await TokenHealthSync.refresh(makeActor(6));
      expect(result.status).toBe("unconscious");
      expect(result.level).toBe("incapacitated");
    });

    it('handles null actor', async () => {
      const result = await TokenHealthSync.refresh(null);
      expect(result.actorId).toBeNull();
      expect(result.status).toBeNull();
    });

    it('handles actor without health data', async () => {
      const result = await TokenHealthSync.refresh({ id: "a1", system: {} });
      expect(result.status).toBeNull();
      expect(result.level).toBe("healthy");
    });
  });

  describe('WOUND_STATUS_MAP', () => {
    it('has correct mappings', () => {
      expect(TokenHealthSync.WOUND_STATUS_MAP.bruised).toBeNull();
      expect(TokenHealthSync.WOUND_STATUS_MAP.hurt).toBe("wounded");
      expect(TokenHealthSync.WOUND_STATUS_MAP.crippled).toBe("prone");
      expect(TokenHealthSync.WOUND_STATUS_MAP.incapacitated).toBe("unconscious");
      expect(TokenHealthSync.WOUND_STATUS_MAP.dead).toBe("dead");
    });
  });
});
