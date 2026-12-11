/**
 * Sheet roll window: automatic wound and armor penalties, Willpower to ignore wounds.
 */
import { automaticPenalties } from '../../../module/dice/roll-adjustments.js';

const traits = (...names) => names.map(name => ({ name, value: 3 }));

describe("Automatic penalties on sheet rolls", () => {
  it("applies the wound penalty unless the GM turned it off or Willpower ignores it", () => {
    expect(automaticPenalties({ woundPenalty: -2, traits: traits("Dexterity", "Athletics") }).modifiers)
      .toEqual([expect.objectContaining({ type: "poolBonus", value: -2 })]);
    expect(automaticPenalties({ woundPenalty: -2, traits: traits("Wits"), applyWounds: false }).woundApplies).toBe(false);
    const ignored = automaticPenalties({ woundPenalty: -2, traits: traits("Wits"), ignoreWounds: true });
    expect(ignored.woundApplies).toBe(true);
    expect(ignored.modifiers).toHaveLength(0);
  });

  it("wounds never reduce Willpower, Arete and the like (the Wounded effect's own exclusions)", () => {
    expect(automaticPenalties({ woundPenalty: -2, traits: traits("Willpower") }).woundApplies).toBe(false);
    expect(automaticPenalties({ woundPenalty: -2, traits: traits("Arete") }).woundApplies).toBe(false);
  });

  it("armor PEN only when Dexterity is in the pool", () => {
    expect(automaticPenalties({ armorPenalty: 2, traits: traits("Dexterity", "Stealth") }).modifiers)
      .toEqual([expect.objectContaining({ value: -2 })]);
    expect(automaticPenalties({ armorPenalty: 2, traits: traits("Strength") }).modifiers).toHaveLength(0);
  });
});
