/**
 * Sheet roll dialog quick adjustments:
 *  - spending Willpower = one automatic success that rolled 1s cannot cancel (both dice APIs)
 *  - a roll with a Willpower success cannot botch
 *  - preview math mirrors WodDicePool clamping
 */
import { describe, it, expect, afterEach } from "vitest";
import { WodDicePool } from "../../../module/dice/wod-dice-pool.js";
import {
  getSpendableWillpower, buildQuickModifiers, previewRoll, clampDifficulty, WILLPOWER_MODIFIER_TYPE,
} from "../../../module/dice/roll-adjustments.js";

const mockDice = (values) => {
  global.Roll = class {
    async evaluate() { this.dice = [{ results: values.map(result => ({ result })) }]; return this; }
    get total() { return values.reduce((a, b) => a + b, 0); }
  };
};

describe("Willpower success in WodDicePool", () => {
  afterEach(() => { delete global.Roll; });

  it("legacy API: 1s cancel rolled successes but never the Willpower success", async () => {
    mockDice([7, 1, 1]); // 1 success, 2 ones → normally 0
    const r = await new WodDicePool(3, 6, { modifiers: [{ type: "willpower", value: 1 }] }).roll();
    expect(r.successes).toBe(1);
    expect(r.willpowerSuccesses).toBe(1);
    expect(r.isSuccess).toBe(true);
    expect(r.isBotch).toBe(false);
  });

  it("legacy API: a would-be botch becomes 1 success, not a botch", async () => {
    mockDice([1, 3, 4]);
    const r = await new WodDicePool(3, 6, { modifiers: [{ type: "willpower", value: 1 }] }).roll();
    expect(r.successes).toBe(1);
    expect(r.isBotch).toBe(false);
  });

  it("legacy API: adds on top of normal successes", async () => {
    mockDice([8, 9, 2]);
    const r = await new WodDicePool(3, 6, { modifiers: [{ type: "willpower", value: 1 }] }).roll();
    expect(r.successes).toBe(3);
  });

  it("legacy API without Willpower still botches", async () => {
    mockDice([1, 3, 4]);
    const r = await new WodDicePool(3, 6).roll();
    expect(r.successes).toBe(0);
    expect(r.isBotch).toBe(true);
  });

  it("static API behaves the same", async () => {
    mockDice([1, 1, 3]);
    const r = await WodDicePool.roll({ pool: 3, difficulty: 6, extraModifiers: [{ type: "willpower", value: 1 }] });
    expect(r.successes).toBe(1);
    expect(r.willpowerSuccesses).toBe(1);
    expect(r.botch).toBe(false);
    expect(r.finalPool).toBe(3); // Willpower doesn't add dice
  });
});

describe("roll-adjustments helpers", () => {
  it("reads spendable temporary Willpower; null when the actor has none", () => {
    expect(getSpendableWillpower({ system: { miscellaneous: { willpower: { permanent: 5, temporary: 3 } } } }))
      .toEqual({ current: 3, permanent: 5, path: "system.miscellaneous.willpower.temporary" });
    expect(getSpendableWillpower({ system: { attributes: { willpower: { current: 4 } } } })).toBeNull();
    expect(getSpendableWillpower(null)).toBeNull();
  });

  it("builds quick modifiers only for non-default values", () => {
    expect(buildQuickModifiers({})).toEqual([]);
    const mods = buildQuickModifiers({ diceBonus: -2, spendWillpower: true, labels: { dice: "Sit", willpower: "WP" } });
    expect(mods).toEqual([
      { name: "Sit", type: "poolBonus", value: -2, quick: true },
      { name: "WP", type: WILLPOWER_MODIFIER_TYPE, value: 1, quick: true },
    ]);
  });

  it("previews effects + quick modifiers with WodDicePool's clamping", () => {
    const p = previewRoll({
      basePool: 2,
      difficulty: 9,
      modifiers: [
        { type: "poolBonus", value: -5 },
        { type: "difficultyMod", value: 3 },
        { type: "autoSuccess", value: 1 },
        { type: "willpower", value: 1 },
      ],
    });
    expect(p).toEqual({ pool: 1, difficulty: 10, autoSuccesses: 1, autoFails: 0, willpowerSuccesses: 1 });
  });

  it("clamps difficulty to 2–10", () => {
    expect(clampDifficulty(1)).toBe(2);
    expect(clampDifficulty("12")).toBe(10);
    expect(clampDifficulty("abc")).toBe(6);
  });
});
