/**
 * PROP-016 — reruleCast (shared by the Round Review and the resolution), the cast window's stored
 * choices, and the catalog loader. Inline catalog (the real one is private, ADR-018).
 */
import { describe, it, expect } from 'vitest';
import { loadEffectCatalog, setEffectCatalog, findEffect, castFromEffect, reruleCast, rulingSources, sanitizeEffectChoices } from '../../../module/combat/domain/effect-catalog.js';

const CATALOG = {
  effects: [
    { id: "extent", name: "Ward Extent", spheres: { prime: 2 }, who: ["self", "targets"], base: { self: 1, others: 2 }, mechanic: "narrative",
      rulings: [{ id: "extent-cost", label: "Ward extent cost", options: [
        { id: "text", source: "HDYDT", label: "HDYDT text", patch: { base: { self: 4, others: 4 } }, cite: "HDYDT p.100" },
        { id: "chart", source: "HDYDT", label: "HDYDT chart", patch: { base: { self: 1, others: 2 } }, cite: "HDYDT p.101" },
      ] }] },
    { id: "senses", name: "Etheric Senses", spheres: { spirit: 1 }, who: ["self"], base: { self: 1 }, mechanic: "narrative", durations: [0, 1, 2], defaultDuration: 1,
      rulings: [{ id: "senses-dur", label: "Duration", options: [
        { source: "HDYDT", patch: { durations: [1, 2] }, cite: "HDYDT p.88" },
        { source: "core", patch: { durations: [0, 1, 2] }, cite: "S 700" },
      ] }] },
  ],
};
const RATINGS = { prime: 2, spirit: 1 };

describe("loadEffectCatalog", () => {
  it("a failed load isn't kept: the next call tries again", async () => {
    const empty = await loadEffectCatalog(async () => { throw new Error("offline"); });
    expect(empty.effects).toEqual([]);
    const loaded = await loadEffectCatalog(async () => ({ ok: true, status: 200, json: async () => CATALOG }));
    expect(loaded.effects.map((e) => e.id)).toContain("extent");
  });
});

describe("reruleCast", () => {
  it("leaves a cast outside the catalog alone", () => {
    setEffectCatalog(CATALOG);
    const cast = { effect: { id: "nope" }, spheres: { forces: 1 } };
    expect(reruleCast(cast, null, {})).toBe(cast);
  });

  it("an undecided HDYDT self-contradiction stays pending, and is not listed as a book used", () => {
    setEffectCatalog(CATALOG);
    const cast = { ...castFromEffect(findEffect("extent"), RATINGS, { onSelf: false }), onSelf: false };
    const r = reruleCast(cast, null, RATINGS);
    expect(r.effect.rulingsPending).toBe(true);
    expect(rulingSources(r.effect)).toEqual([]);
    expect(reruleCast(cast, { "extent-cost": "chart" }, RATINGS).effect.rulingsPending).toBe(false);
  });

  it("a retry keeps the successes it carried", () => {
    setEffectCatalog(CATALOG);
    const cast = { ...castFromEffect(findEffect("extent"), RATINGS, { onSelf: false }), onSelf: false, attempt: { failures: 1 }, needed: 5 };
    expect(reruleCast(cast, { "extent-cost": "chart" }, RATINGS).needed).toBe(5);
  });

  it("the Duration follows the picked book: one it doesn't allow falls back to the Effect's default", () => {
    setEffectCatalog(CATALOG);
    const cast = { ...castFromEffect(findEffect("senses"), RATINGS, { onSelf: true, durationLevel: 0 }), onSelf: true, effectChoices: { durationLevel: 0 } };
    expect(reruleCast(cast, { "senses-dur": "core" }, RATINGS).extraDuration).toBe(0);
    expect(reruleCast(cast, null, RATINGS).extraDuration).toBe(1); // HDYDT: 1–2 only
  });
});

describe("sanitizeEffectChoices", () => {
  it("a missing Duration stays missing (the Effect's default applies); levels are bounded", () => {
    expect(sanitizeEffectChoices({}).durationLevel).toBeNull();
    expect(sanitizeEffectChoices({ durationLevel: -3 }).durationLevel).toBe(0);
    expect(sanitizeEffectChoices({ durationLevel: 100, delayLevel: 100 })).toMatchObject({ durationLevel: 6, delayLevel: 5 });
  });
});

describe("castFromEffect — a bonus for one attack (2026-12-16)", () => {
  const spot = { id: "spot", name: "Spot Weakness", spheres: { entropy: 1 }, who: ["self"], base: { self: 1 }, mechanic: "modifier",
    params: { kind: "help", on: "difficulty", max: 3, uses: "attack" } };
  const plain = { ...spot, id: "plain", params: { kind: "help", on: "difficulty", max: 3 } };
  it("carries `uses: attack` from the catalog to the cast's result", () => {
    expect(castFromEffect(spot, { entropy: 1 }).result).toMatchObject({ kind: "help", max: 3, uses: "attack" });
    expect(castFromEffect(plain, { entropy: 1 }).result.uses).toBeUndefined();
  });
});
