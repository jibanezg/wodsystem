import { WodCombat } from '../../../module/combat/wod-combat.js';
import { WodCombatant } from '../../../module/combat/wod-combatant.js';
import { WodCombatTracker } from '../../../module/combat/wod-combat-tracker.js';

describe('WodCombat', () => {
  it('extends Combat', () => {
    const combat = new WodCombat();
    expect(combat).toBeInstanceOf(Combat);
  });

  it('has system defaults after _initialize', () => {
    const combat = new WodCombat();
    combat._initialize();
    expect(combat.system.swiftMode).toBe(false);
    expect(combat.system.combatMode).toBe("standard");
    expect(combat.system.autoRerollInitiative).toBe(true);
    expect(combat.system.gmIntercept).toBe(false);
  });

  it('preserves existing system values on _initialize', () => {
    const combat = new WodCombat({ system: { swiftMode: true, gmIntercept: true } });
    combat._initialize();
    expect(combat.system.swiftMode).toBe(true);
    expect(combat.system.gmIntercept).toBe(true);
    expect(combat.system.autoRerollInitiative).toBe(true); // default filled in
  });

  it('has SYSTEM_DEFAULTS static property', () => {
    expect(WodCombat.SYSTEM_DEFAULTS).toEqual({
      swiftMode: false,
      combatMode: "standard",
      autoRerollInitiative: true,
      gmIntercept: false,
    });
  });
});

describe('WodCombatant', () => {
  it('extends Combatant', () => {
    const combatant = new WodCombatant();
    expect(combatant).toBeInstanceOf(Combatant);
  });

  it('has system defaults after _initialize', () => {
    const combatant = new WodCombatant();
    combatant._initialize();
    expect(combatant.system.initiativeFormula).toBe("");
    expect(combatant.system.actionState).toBe("idle");
    expect(combatant.system.timerRemaining).toBe(0);
    expect(combatant.system.isMook).toBe(false);
  });

  it('preserves existing system values on _initialize', () => {
    const combatant = new WodCombatant({ system: { isMook: true, actionState: "acting" } });
    combatant._initialize();
    expect(combatant.system.isMook).toBe(true);
    expect(combatant.system.actionState).toBe("acting");
    expect(combatant.system.timerRemaining).toBe(0); // default filled in
  });

  it('has SYSTEM_DEFAULTS static property', () => {
    expect(WodCombatant.SYSTEM_DEFAULTS).toEqual({
      initiativeFormula: "",
      actionState: "idle",
      timerRemaining: 0,
      isMook: false,
    });
  });
});

describe('WodCombatTracker', () => {
  it('extends CombatTracker', () => {
    const tracker = new WodCombatTracker();
    expect(tracker).toBeInstanceOf(CombatTracker);
  });
});
