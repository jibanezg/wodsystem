import { describe, it, expect } from 'vitest';
import { castTotal, needsRitual, ritualMaxRolls, ritualDifficulty, startRitual, ritualRoll, holdRitual, interfere } from '../../../module/combat/domain/ritual.js';

describe("ritual rules (M20 pp.538–540)", () => {
  it("total = Effect + extra targets + Duration; a ritual when it's more than the dice", () => {
    expect(castTotal({ needed: 2, targets: 2, extraDuration: 2 })).toBe(5);
    expect(castTotal({ needed: 2, targets: 4, area: true })).toBe(2);
    expect(needsRitual(4, 3)).toBe(true);
    expect(needsRitual(3, 3)).toBe(false);
    expect(ritualMaxRolls(7, 4)).toBe(11); // the book's houngan
  });

  it("failed rolls add +1; past 9 each +1 is one more success needed instead", () => {
    expect(ritualDifficulty(6, 2)).toEqual({ difficulty: 8, extraSuccesses: 0 });
    expect(ritualDifficulty(7, 4)).toEqual({ difficulty: 9, extraSuccesses: 2 });
    expect(ritualDifficulty(10, 1)).toEqual({ difficulty: 10, extraSuccesses: 1 });
  });

  it("a roll after the first adds a Paradox point; no successes is a failed roll", () => {
    let s = startRitual({ total: 4, maxRolls: 3 });
    let r = ritualRoll(s, { gained: 2 });
    expect(r).toMatchObject({ outcome: "continue", paradoxNow: 0 });
    r = ritualRoll(r.state, { gained: 0 });
    expect(r).toMatchObject({ outcome: "continue", paradoxNow: 1, state: { penalty: 1, paradoxAdded: 1 } });
    r = ritualRoll(r.state, { gained: 1 });
    expect(r.outcome).toBe("exhausted"); // 3 of 3 rolls, 3 of 4 successes
    s = startRitual({ total: 3, maxRolls: 5 });
    expect(ritualRoll(ritualRoll(s, { gained: 1 }).state, { gained: 1, extraNeeded: 1 }).outcome).toBe("continue");
  });

  it("botch → hold (Willpower + a success) → +1; no Willpower or no success → disaster; interference twice → disaster", () => {
    let r = ritualRoll(startRitual({ total: 5, maxRolls: 8 }), { gained: 2 });
    r = ritualRoll(r.state, { botch: true });
    expect(r).toMatchObject({ outcome: "holding", state: { holding: true, paradoxKept: 1, paradoxAdded: 0 } });
    expect(holdRitual(r.state, { willpower: 0 }).outcome).toBe("disaster");
    const held = holdRitual(r.state, { willpower: 3 });
    expect(held).toMatchObject({ outcome: "continue", state: { successes: 1, penalty: 1, holding: false } });
    expect(ritualRoll(held.state, { botch: true }).outcome).toBe("disaster");
    const i1 = interfere(startRitual({ total: 5, maxRolls: 8 }), { passed: true });
    expect(i1.outcome).toBe("holding");
    expect(interfere({ ...i1.state, holding: false, botches: 0 }, { passed: true }).outcome).toBe("disaster");
    expect(interfere(startRitual({ total: 5, maxRolls: 8 }), { passed: false }).outcome).toBe("disaster");
  });
});
