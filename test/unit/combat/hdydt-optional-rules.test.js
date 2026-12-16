/**
 * PROP-016 — HDYDT martial-arts training (Deep Techniques, p.59) and "A Bit of Spirit?" (p.12).
 */
import { describe, it, expect } from 'vitest';
import { martialRequirement, withBitOfSpirit } from '../../../module/combat/domain/cast-effect.js';

describe("martialRequirement — HDYDT Deep Techniques (default)", () => {
  it("needs Martial Arts or Do 3+", () => {
    expect(martialRequirement({ abilities: { "martial arts": 2 }, highest: 2 }).ok).toBe(false);
    expect(martialRequirement({ abilities: { do: 3 }, highest: 2 }).ok).toBe(true);
  });
  it("the highest Sphere can't be above that rating (Marcus: MA 3 can't use Rank 4)", () => {
    const r = martialRequirement({ abilities: { "martial arts": 3 }, highest: 4 });
    expect(r).toMatchObject({ ok: false, block: true });
    expect(martialRequirement({ abilities: { "martial arts": 4 }, highest: 4 }).ok).toBe(true);
  });
  it("applies to chi and defense feats too under the general rule", () => {
    expect(martialRequirement({ part: "defense", abilities: {}, highest: 1 }).ok).toBe(false);
    expect(martialRequirement({ part: "chi", abilities: {}, highest: 2 }).ok).toBe(false);
  });
});

describe("martialRequirement — HDYDT per feat", () => {
  const rule = "perFeat";
  it("defense feats: no training needed (p.66)", () => {
    expect(martialRequirement({ rule, part: "defense", abilities: {}, highest: 3 }).ok).toBe(true);
  });
  it("Reading an Opponent: Wits 2 and Brawl, Do, Melee or Martial Arts 2 (p.62)", () => {
    expect(martialRequirement({ rule, part: "reading", abilities: { brawl: 2 }, attributes: { wits: 2 }, highest: 2 }).ok).toBe(true);
    expect(martialRequirement({ rule, part: "reading", abilities: { brawl: 2 }, attributes: { wits: 1 }, highest: 2 }).ok).toBe(false);
  });
  it("chi: Do, Martial Arts or Esoterica — none of them is a warning for the GM, not a block", () => {
    expect(martialRequirement({ rule, part: "chi", abilities: { esoterica: 1 }, highest: 2 }).ok).toBe(true);
    expect(martialRequirement({ rule, part: "chi", abilities: {}, highest: 2 })).toMatchObject({ ok: false, block: false });
  });
  it("the other feats keep the Deep Techniques rule", () => {
    expect(martialRequirement({ rule, part: "deep", abilities: { "martial arts": 2 }, highest: 2 }).ok).toBe(false);
  });
});

describe("martialRequirement — core optional minimum (C 3063–3067)", () => {
  it("one dot of Martial Arts / Do per dot of the highest Sphere, no floor of 3", () => {
    expect(martialRequirement({ rule: "core", abilities: { "martial arts": 2 }, highest: 2 }).ok).toBe(true);
    expect(martialRequirement({ rule: "core", abilities: { "martial arts": 2 }, highest: 3 }).ok).toBe(false);
  });
});

describe("withBitOfSpirit", () => {
  it("adds Spirit 2 and keeps a higher Spirit", () => {
    expect(withBitOfSpirit({ spheres: { life: 3 } }).spheres).toEqual({ life: 3, spirit: 2 });
    expect(withBitOfSpirit({ spheres: { spirit: 4 } }).spheres).toEqual({ spirit: 4 });
  });
  it("doesn't change the cast it was given", () => {
    const c = { spheres: { life: 3 } };
    withBitOfSpirit(c);
    expect(c.spheres).toEqual({ life: 3 });
  });
});
