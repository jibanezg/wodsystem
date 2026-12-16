/** PROP-009 — M20 casting rules (pure). */
import { describe, it, expect } from 'vitest';
import { castDifficulty, castModifiers, divideSuccesses, paradoxFor, durationInCombat, instrumentBonus, difficultyRange, resultModifier } from '../../../module/combat/domain/cast-effect.js';
import { areteOf, sphereRatings, paradoxPath, avatarRating } from '../../../module/combat/domain/mage-traits.js';

describe("cast difficulty", () => {
  it("highest Sphere + 3/4/5; modifiers net ±3; 3–10", () => {
    expect(difficultyRange({ spheres: { forces: 2, prime: 1 } })).toEqual([5, 6, 7]);
    const big = castDifficulty({ spheres: { forces: 5 }, vulgarity: "vulgar-witnessed", modifiers: [{ label: "distracted", value: 2 }, { label: "no instruments", value: 3 }] });
    expect(big.difficulty).toBe(10); // 5 + 5 + 3 (capped from +5) = 13 → 10
    expect(big.steps.some((s) => s.label.startsWith("modifiers at most"))).toBe(true);
    expect(castDifficulty({ spheres: { forces: 1 }, modifiers: castModifiers({ quintessence: 5, fastCast: false }) }).difficulty).toBe(3);
  });

  it("instruments: personalized −1, unique + specialized −2, never past −3", () => {
    expect(instrumentBonus([{ name: "Ring", isPersonalized: true }]).bonus).toBe(-1);
    expect(instrumentBonus([{ name: "Staff", isUnique: true, sphereAffinity: "Forces" }], ["forces"]).bonus).toBe(-2);
    expect(instrumentBonus([{ name: "a", isUnique: true, sphereAffinity: "forces" }, { name: "b", isUnique: true, sphereAffinity: "forces" }], ["forces"]).bonus).toBe(-3);
  });

  it("instruments: personalized, unique and specialized stack on one instrument (Project Lead 2026-12-16)", () => {
    expect(instrumentBonus([{ name: "Wand", isPersonalized: true, isUnique: true, sphereAffinity: "forces" }], ["forces"]).bonus).toBe(-3);
    expect(instrumentBonus([{ name: "Ring", isPersonalized: true, isUnique: true }], ["forces"]).bonus).toBe(-2);
  });
});

describe("Dividing Successes and Table 6", () => {
  it("divided successes: no default duration (until next turn); extra targets and duration levels are added to what it needs; the rest is strength", () => {
    expect(divideSuccesses({ successes: 1, needed: 2 }).ok).toBe(false);
    expect(divideSuccesses({ successes: 2, needed: 1 })).toMatchObject({ duration: "turn", strength: 2, targetsReached: 1 });
    expect(divideSuccesses({ successes: 5, needed: 2, targets: 3, extraDuration: 1 })).toMatchObject({ targetsReached: 3, duration: "scene", strength: 2 });
    expect(divideSuccesses({ successes: 6, needed: 2, extraDuration: 2 })).toMatchObject({ duration: "day", strength: 4 });
    // declared before the roll: 2 + 3 more targets = 5 needed — 3 isn't enough for anyone
    expect(divideSuccesses({ successes: 3, needed: 2, targets: 4 })).toMatchObject({ ok: false, total: 5 });
    expect(divideSuccesses({ successes: 5, needed: 2, targets: 4 })).toMatchObject({ ok: true, total: 5, targetsReached: 4 });
  });
  it("in combat: a turn = 1 round, a scene ends with the combat, longer outlasts it", () => {
    expect(durationInCombat("turn")).toEqual({ rounds: 1, endsWithCombat: true });
    expect(durationInCombat("scene")).toEqual({ rounds: null, endsWithCombat: true });
    expect(durationInCombat("day").endsWithCombat).toBe(false);
  });
  it("help / hinder modifiers on the target's rolls", () => {
    expect(resultModifier("hinder", "difficulty", 3)).toEqual({ key: "system.modifiers.difficulty", value: 3 });
    expect(resultModifier("hinder", "dice", 2)).toEqual({ key: "system.modifiers.pool", value: -2 });
    expect(resultModifier("help", "difficulty", 4)).toEqual({ key: "system.modifiers.difficulty", value: -4 });
  });
});

describe("Paradox (R09)", () => {
  it("vulgar success +1; botches by classification", () => {
    expect(paradoxFor({ vulgarity: "vulgar", success: true, highest: 3 })).toBe(1);
    // M 222–224: "Did you fail? … (Take Paradox.)" — a failed vulgar cast still takes 1; coincidental doesn't
    expect(paradoxFor({ vulgarity: "vulgar", success: false, highest: 3 })).toBe(1);
    expect(paradoxFor({ vulgarity: "vulgar-witnessed", success: false, highest: 3 })).toBe(1);
    expect(paradoxFor({ vulgarity: "coincidental", success: false, highest: 3 })).toBe(0);
    expect(paradoxFor({ vulgarity: "coincidental", success: true, highest: 3 })).toBe(0);
    expect(paradoxFor({ vulgarity: "coincidental", botch: true, highest: 3 })).toBe(3);
    expect(paradoxFor({ vulgarity: "vulgar", botch: true, highest: 3 })).toBe(4);
    expect(paradoxFor({ vulgarity: "vulgar-witnessed", botch: true, highest: 3 })).toBe(8);
  });
});

describe("mage traits from the sheet data", () => {
  it("reads Enlightenment, Sphere ratings (strings), Paradox path and the Avatar background", () => {
    const system = { advantages: { enlightenment: { current: "3" }, paradox: { current: "1" } }, spheres: { forces: { rating: "2" }, mind: { rating: "0" } },
      miscellaneous: { backgrounds: [{ name: "Avatar/ Genius", value: 4 }] } };
    expect(areteOf(system)).toBe(3);
    expect(sphereRatings(system)).toEqual({ forces: 2, mind: 0 });
    expect(paradoxPath(system)).toBe("system.advantages.paradox.current");
    expect(avatarRating(system)).toBe(4);
    expect(areteOf({ arete: 2 })).toBe(2); // older flat data still works
  });
});
