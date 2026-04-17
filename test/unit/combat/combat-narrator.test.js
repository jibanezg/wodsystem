import { CombatNarrator } from '../../../module/combat/narrator/combat-narrator.js';

function makeActor(name = "Attacker") {
  return { id: "actor-1", name, type: "Mage" };
}

function makeRoll(overrides = {}) {
  return {
    successes: overrides.successes ?? 3,
    ones: overrides.ones ?? 0,
    botch: overrides.botch ?? false,
    dice: overrides.dice ?? [8, 6, 3, 9, 1],
    finalPool: overrides.finalPool ?? 5,
    finalDifficulty: overrides.finalDifficulty ?? 6,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('CombatNarrator', () => {

  // --- reportResolution ---

  describe('reportResolution()', () => {
    it('creates a ChatMessage with all roll sections', async () => {
      const result = {
        attackRoll: makeRoll({ successes: 4 }),
        defenseRoll: makeRoll({ successes: 1 }),
        netSuccesses: 3,
        damageRoll: makeRoll({ successes: 3, finalPool: 7 }),
        soakRoll: makeRoll({ successes: 1, finalPool: 3 }),
        netDamage: 2,
        damageType: "L",
      };

      const msg = await CombatNarrator.reportResolution(result, makeActor("Mage"), makeActor("Mortal"));

      expect(ChatMessage.create).toHaveBeenCalledTimes(1);
      const call = ChatMessage.create.mock.calls[0][0];
      expect(call.content).toContain("wod-combat-card");
      expect(call.content).toContain("Mage");
      expect(call.content).toContain("Mortal");
      expect(call.content).toContain("Attack");
      expect(call.content).toContain("Defense");
      expect(call.content).toContain("Damage");
      expect(call.content).toContain("Soak");
      expect(call.content).toContain("2 Lethal damage");
      expect(call.flags.wodsystem.combatResult).toBe(true);
    });

    it('shows "No defense declared" when defense is null', async () => {
      const result = {
        attackRoll: makeRoll(),
        defenseRoll: null,
        netSuccesses: 3,
        damageRoll: makeRoll(),
        soakRoll: null,
        netDamage: 3,
        damageType: "B",
      };

      await CombatNarrator.reportResolution(result, makeActor(), makeActor("Target"));

      const content = ChatMessage.create.mock.calls[0][0].content;
      expect(content).toContain("No defense declared");
      expect(content).toContain("No soak");
    });

    it('includes active modifiers when present', async () => {
      const result = {
        attackRoll: makeRoll(),
        defenseRoll: null,
        netSuccesses: 3,
        modifiers: [
          { source: "Target Stunned", value: -2, type: "difficulty" },
          { source: "Flanked", value: -1, type: "difficulty" },
        ],
        damageRoll: makeRoll(),
        netDamage: 3,
        damageType: "L",
      };

      await CombatNarrator.reportResolution(result, makeActor(), makeActor("Target"));

      const content = ChatMessage.create.mock.calls[0][0].content;
      expect(content).toContain("Target Stunned");
      expect(content).toContain("Flanked");
      expect(content).toContain("Modifiers:");
    });

    it('emits COMBAT_NARRATED hook', async () => {
      const result = {
        attackRoll: makeRoll(),
        defenseRoll: null,
        netSuccesses: 3,
        damageRoll: makeRoll(),
        netDamage: 2,
        damageType: "L",
      };

      await CombatNarrator.reportResolution(result, makeActor(), makeActor("Target"));

      expect(Hooks.callAll).toHaveBeenCalledWith(
        "wod.combat.combatNarrated",
        expect.objectContaining({ content: expect.any(String) })
      );
    });

    it('displays damage type badge for Aggravated', async () => {
      const result = {
        attackRoll: makeRoll(),
        defenseRoll: null,
        netSuccesses: 3,
        damageRoll: makeRoll(),
        netDamage: 4,
        damageType: "A",
      };

      await CombatNarrator.reportResolution(result, makeActor(), makeActor("Target"));
      const content = ChatMessage.create.mock.calls[0][0].content;
      expect(content).toContain("Aggravated");
    });
  });

  // --- reportSpell ---

  describe('reportSpell()', () => {
    it('creates a ChatMessage for successful spell', async () => {
      const result = {
        areteRoll: makeRoll({ successes: 3, finalPool: 4, finalDifficulty: 5 }),
        success: true,
        successes: 3,
        botch: false,
        paradoxGained: 1,
      };

      await CombatNarrator.reportSpell(result, makeActor("Caster"), makeActor("Target"));

      const content = ChatMessage.create.mock.calls[0][0].content;
      expect(content).toContain("Caster");
      expect(content).toContain("Target");
      expect(content).toContain("Spell");
      expect(content).toContain("Arete");
      expect(content).toContain("Spell succeeds");
      expect(content).toContain("+1 Paradox");
    });

    it('handles botch spell', async () => {
      const result = {
        areteRoll: makeRoll({ successes: 0, ones: 2, botch: true }),
        success: false,
        botch: true,
        paradoxGained: 5,
      };

      await CombatNarrator.reportSpell(result, makeActor("Caster"));

      const content = ChatMessage.create.mock.calls[0][0].content;
      expect(content).toContain("BOTCH");
      expect(content).toContain("+5 Paradox");
    });

    it('shows "No Target" for self-effect spells', async () => {
      const result = {
        areteRoll: makeRoll(),
        success: true,
        successes: 2,
        botch: false,
        paradoxGained: 0,
      };

      await CombatNarrator.reportSpell(result, makeActor("Caster"), null);

      const content = ChatMessage.create.mock.calls[0][0].content;
      // No target → shown as "—" in the title
      expect(content).toContain("—");
    });

    it('includes damage section for combat spells', async () => {
      const result = {
        areteRoll: makeRoll(),
        success: true,
        successes: 3,
        botch: false,
        paradoxGained: 0,
        damageRoll: makeRoll({ successes: 4, finalPool: 6 }),
        netDamage: 4,
        damageType: "L",
      };

      await CombatNarrator.reportSpell(result, makeActor("Caster"), makeActor("Target"));

      const content = ChatMessage.create.mock.calls[0][0].content;
      expect(content).toContain("Damage");
      expect(content).toContain("4 Lethal damage");
    });
  });

  // --- reportBotch ---

  describe('reportBotch()', () => {
    it('creates a ChatMessage for botch', async () => {
      const roll = makeRoll({ successes: 0, ones: 3, botch: true });

      await CombatNarrator.reportBotch(roll, makeActor("Fumbler"));

      const content = ChatMessage.create.mock.calls[0][0].content;
      expect(content).toContain("Fumbler");
      expect(content).toContain("BOTCH");
      expect(content).toContain("Critical failure");
      expect(content).toContain("Attack");
    });
  });

  // --- reportSpiritCombat ---

  describe('reportSpiritCombat()', () => {
    it('creates a ChatMessage for spirit combat', async () => {
      const result = {
        attackRoll: makeRoll({ successes: 3 }),
        defenseRoll: makeRoll({ successes: 1 }),
        damageRoll: makeRoll({ successes: 2 }),
        soakRoll: makeRoll({ successes: 1 }),
        netDamage: 1,
        damageType: "B",
        spiritDestroyed: false,
      };

      await CombatNarrator.reportSpiritCombat(result, makeActor("Spirit A"), makeActor("Spirit B"));

      const content = ChatMessage.create.mock.calls[0][0].content;
      expect(content).toContain("Spirit Combat");
      expect(content).toContain("Spirit A");
      expect(content).toContain("Spirit B");
    });

    it('shows destruction message when spirit is destroyed', async () => {
      const result = {
        attackRoll: makeRoll(),
        damageRoll: makeRoll({ successes: 10 }),
        netDamage: 10,
        damageType: "B",
        spiritDestroyed: true,
      };

      await CombatNarrator.reportSpiritCombat(result, makeActor("Mage"), makeActor("Spirit"));

      const content = ChatMessage.create.mock.calls[0][0].content;
      expect(content).toContain("Spirit is destroyed");
    });
  });

  // --- Dice display ---

  describe('Dice display', () => {
    it('marks successes and ones in dice display', async () => {
      const result = {
        attackRoll: makeRoll({ dice: [8, 6, 3, 1, 10], finalDifficulty: 6 }),
        defenseRoll: null,
        netSuccesses: 3,
        damageRoll: makeRoll(),
        netDamage: 2,
        damageType: "L",
      };

      await CombatNarrator.reportResolution(result, makeActor(), makeActor("T"));

      const content = ChatMessage.create.mock.calls[0][0].content;
      // 8, 6, 10 are >= 6 (success class); 1 has one class; 3 has failure
      expect(content).toContain('wod-die-success');
      expect(content).toContain('wod-die-one');
      expect(content).toContain('wod-die-failure');
    });
  });
});
