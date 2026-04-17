import { WodDefenseDialog } from '../../../module/combat/ui/wod-defense-dialog.js';

function makeSnapshot(overrides = {}) {
  return {
    system: {
      attributes: { dexterity: 3, wits: 3, stamina: 2 },
      abilities: { athletics: 2, brawl: 2, melee: 3 },
      arete: overrides.arete ?? 0,
      health: { derived: { currentPenalty: overrides.penalty ?? 0 } },
    },
    capabilities: {
      aretePool: overrides.arete ?? 0,
      canCountermagick: (overrides.arete ?? 0) > 0,
    },
  };
}

function makeTarget(name = "Defender") {
  return {
    id: "target-1",
    name,
    system: {
      attributes: { dexterity: 3 },
      abilities: { athletics: 2, brawl: 2, melee: 3 },
      miscellaneous: { health: { derived: { currentPenalty: 0 } } },
    },
    items: [],
    effects: [],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('WodDefenseDialog', () => {

  describe('buildDefenseOptions()', () => {
    it('builds dodge: Dex + Athletics', () => {
      const options = WodDefenseDialog.buildDefenseOptions(makeSnapshot(), ["dodge"]);
      expect(options).toHaveLength(1);
      expect(options[0].actionId).toBe("dodge");
      expect(options[0].pool).toBe(5); // Dex 3 + Athletics 2
      expect(options[0].difficulty).toBe(6);
    });

    it('builds block: Dex + Brawl', () => {
      const options = WodDefenseDialog.buildDefenseOptions(makeSnapshot(), ["block"]);
      expect(options[0].pool).toBe(5); // Dex 3 + Brawl 2
    });

    it('builds parry: Dex + Melee', () => {
      const options = WodDefenseDialog.buildDefenseOptions(makeSnapshot(), ["parry"]);
      expect(options[0].pool).toBe(6); // Dex 3 + Melee 3
    });

    it('builds desperate-defense: Dex + max(Athletics, Brawl)', () => {
      const options = WodDefenseDialog.buildDefenseOptions(makeSnapshot(), ["desperate-defense"]);
      expect(options[0].pool).toBe(5); // Dex 3 + max(2, 2) = 5
    });

    it('builds countermagick: Arete, diff 7', () => {
      const options = WodDefenseDialog.buildDefenseOptions(
        makeSnapshot({ arete: 4 }),
        ["countermagick"]
      );
      expect(options[0].pool).toBe(4);
      expect(options[0].difficulty).toBe(7);
    });

    it('applies wound penalty to pool', () => {
      const options = WodDefenseDialog.buildDefenseOptions(
        makeSnapshot({ penalty: -2 }),
        ["dodge"]
      );
      expect(options[0].pool).toBe(3); // 5 - 2
      expect(options[0].penalty).toBe(-2);
    });

    it('clamps pool at 0', () => {
      const options = WodDefenseDialog.buildDefenseOptions(
        makeSnapshot({ penalty: -10 }),
        ["dodge"]
      );
      expect(options[0].pool).toBe(0);
    });

    it('returns multiple options for multiple defenses', () => {
      const options = WodDefenseDialog.buildDefenseOptions(
        makeSnapshot(),
        ["dodge", "block", "parry"]
      );
      expect(options).toHaveLength(3);
    });

    it('filters out unknown action IDs', () => {
      const options = WodDefenseDialog.buildDefenseOptions(makeSnapshot(), ["unknown-action"]);
      expect(options).toHaveLength(0);
    });

    it('includes all expected fields', () => {
      const options = WodDefenseDialog.buildDefenseOptions(makeSnapshot(), ["dodge", "block", "parry"]);
      expect(options.find(o => o.actionId === "dodge").pool).toBe(5);
      expect(options.find(o => o.actionId === "block").pool).toBe(5);
      expect(options.find(o => o.actionId === "parry").pool).toBe(6);
    });
  });

  describe('noDefense()', () => {
    it('returns null actionId and 0 pool', () => {
      const decl = WodDefenseDialog.noDefense();
      expect(decl.actionId).toBeNull();
      expect(decl.pool).toBe(0);
      expect(decl.difficulty).toBe(0);
    });
  });

  describe('selectDefense()', () => {
    it('builds DefenseDeclaration from option', () => {
      const option = { actionId: "dodge", pool: 5, difficulty: 6 };
      const decl = WodDefenseDialog.selectDefense(option);
      expect(decl.actionId).toBe("dodge");
      expect(decl.pool).toBe(5);
      expect(decl.difficulty).toBe(6);
    });
  });

  describe('ATTACK_NARRATIVES', () => {
    it('melee: hand-to-hand', () => {
      expect(WodDefenseDialog.ATTACK_NARRATIVES.melee).toContain("hand-to-hand");
    });

    it('ranged: distance', () => {
      expect(WodDefenseDialog.ATTACK_NARRATIVES.ranged).toContain("distance");
    });

    it('spirit: ephemeral', () => {
      expect(WodDefenseDialog.ATTACK_NARRATIVES.spirit).toContain("ephemeral");
    });

    it('magick: magickal', () => {
      expect(WodDefenseDialog.ATTACK_NARRATIVES.magick).toContain("magickal");
    });
  });

  describe('prompt()', () => {
    it('returns noDefense in headless mode (no Dialog global)', async () => {
      // In test environment, Dialog is undefined → headless fallback
      const result = await WodDefenseDialog.prompt(
        makeTarget(),
        { attackerName: "Mage", attackType: "melee" },
        ["dodge", "block"],
        { snapshot: makeSnapshot() }
      );

      // Headless mode returns noDefense directly
      expect(result.actionId).toBeNull();
      expect(result.pool).toBe(0);
    });

    it('noDefense has null actionId and 0 pool', async () => {
      const result = await WodDefenseDialog.prompt(
        makeTarget(),
        { attackerName: "Enemy", attackType: "ranged" },
        ["dodge"],
        { snapshot: makeSnapshot() }
      );

      expect(result.actionId).toBeNull();
      expect(result.pool).toBe(0);
    });
  });
});
