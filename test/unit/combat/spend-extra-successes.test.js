import { describe, it, expect } from 'vitest';
import { divideSuccesses, spendExtraSuccesses } from '../../../module/combat/domain/cast-effect.js';

describe("spendExtraSuccesses (Project Lead 2026-12-16)", () => {
  const div = divideSuccesses({ successes: 5, needed: 1 }); // 4 extra, strength 5
  it("no GM say: the extras stay on strength, up to the Effect's limit", () => {
    expect(spendExtraSuccesses(div, null, { extra: 4 })).toMatchObject({ division: { strength: 5 }, unused: 0 });
    expect(spendExtraSuccesses(div, null, { extra: 4, max: 3 })).toMatchObject({ division: { strength: 3 }, spent: { strength: 2 }, unused: 2 });
  });
  it("the GM's split: Duration steps, more targets, strength; never more than there is", () => {
    const r = spendExtraSuccesses(div, { duration: 2, targets: 1, strength: 5 }, { extra: 4, targetsAvailable: 1 });
    expect(r.division).toMatchObject({ strength: 2, durationLevel: 2, duration: "day", targetsReached: 2 });
    expect(r.spent).toEqual({ strength: 1, duration: 2, targets: 1 });
    expect(r.unused).toBe(0);
  });
  it("no Duration when it can't last longer (kept running, delayed); no more targets than were picked", () => {
    const r = spendExtraSuccesses(div, { duration: 3, targets: 3 }, { extra: 4, durationOk: false, targetsAvailable: 1 });
    expect(r.spent).toEqual({ strength: 0, duration: 0, targets: 1 });
    expect(r.unused).toBe(3);
  });
});
