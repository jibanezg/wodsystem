/**
 * STORY-11.8 — Per-weapon fire mode gating.
 *
 * Tests the static `_computeFireModes` helper that derives the Fire Mode dropdown
 * options from the actor's first equipped firearm.
 */
import { describe, it, expect } from "vitest";
import { computeFireModes } from "../../../module/combat/ui/fire-mode-gate.js";

function actor(items = []) {
  return { items };
}

function weapon(overrides = {}) {
  return {
    type: "weapon",
    system: {
      equipped: true,
      weapon_category: "ranged-gun",
      rate: 1,
      clip: 6,
      auto_capable: false,
      ...overrides,
    },
  };
}

describe("STORY-11.8 _computeFireModes — per-weapon gating", () => {
  it("returns empty + hasFirearm=false when no firearm equipped", () => {
    const result = computeFireModes(actor([
      weapon({ weapon_category: "melee-blade" }),
    ]));
    expect(result).toEqual({ hasFirearm: false, fireModes: [] });
  });

  it("returns empty when no actor provided", () => {
    expect(computeFireModes(null)).toEqual({ hasFirearm: false, fireModes: [] });
    expect(computeFireModes(undefined)).toEqual({ hasFirearm: false, fireModes: [] });
  });

  it("single-shot firearm (rate=1, auto_capable=false) → only 'single'", () => {
    const result = computeFireModes(actor([
      weapon({ rate: 1, auto_capable: false }),
    ]));
    expect(result).toEqual({ hasFirearm: true, fireModes: ["single"] });
  });

  it("burst-capable firearm (rate=3, auto_capable=false) → single + burst", () => {
    const result = computeFireModes(actor([
      weapon({ rate: 3, auto_capable: false }),
    ]));
    expect(result).toEqual({ hasFirearm: true, fireModes: ["single", "burst"] });
  });

  it("full-auto firearm (rate=3, auto_capable=true) → all three modes", () => {
    const result = computeFireModes(actor([
      weapon({ rate: 3, auto_capable: true }),
    ]));
    expect(result).toEqual({ hasFirearm: true, fireModes: ["single", "burst", "autofire", "strafe"] });
  });

  it("full-auto with high rate (rate=8) → all three modes (burst still offered)", () => {
    const result = computeFireModes(actor([
      weapon({ rate: 8, auto_capable: true }),
    ]));
    expect(result).toEqual({ hasFirearm: true, fireModes: ["single", "burst", "autofire", "strafe"] });
  });

  it("auto_capable=true but rate<3 → single + autofire (no burst)", () => {
    // Edge case: theoretically a weapon could have auto_capable without being 3-round capable.
    // Rules interpretation: burst gate uses rate, autofire gate uses auto_capable. Independent.
    const result = computeFireModes(actor([
      weapon({ rate: 1, auto_capable: true }),
    ]));
    expect(result).toEqual({ hasFirearm: true, fireModes: ["single", "autofire", "strafe"] });
  });

  it("stringy rate value '3' is parsed as number", () => {
    const result = computeFireModes(actor([
      weapon({ rate: "3", auto_capable: false }),
    ]));
    expect(result).toEqual({ hasFirearm: true, fireModes: ["single", "burst"] });
  });

  it("non-numeric rate '-' falls back to 0 (no burst)", () => {
    const result = computeFireModes(actor([
      weapon({ rate: "-" }),
    ]));
    expect(result).toEqual({ hasFirearm: true, fireModes: ["single"] });
  });

  it("null/undefined rate falls back to 0", () => {
    const result = computeFireModes(actor([
      weapon({ rate: null }),
    ]));
    expect(result).toEqual({ hasFirearm: true, fireModes: ["single"] });
  });

  it("ranged-military category also triggers firearm gate", () => {
    const result = computeFireModes(actor([
      weapon({ weapon_category: "ranged-military", rate: 5, auto_capable: true }),
    ]));
    expect(result).toEqual({ hasFirearm: true, fireModes: ["single", "burst", "autofire", "strafe"] });
  });

  it("ranged-bow / ranged-thrown do NOT trigger firearm gate (no burst/autofire)", () => {
    for (const category of ["ranged-bow", "ranged-thrown"]) {
      const result = computeFireModes(actor([
        weapon({ weapon_category: category, rate: 5, auto_capable: true }),
      ]));
      expect(result).toEqual({ hasFirearm: false, fireModes: [] });
    }
  });

  it("auto_capable=true on melee weapon is ignored (AC6)", () => {
    const result = computeFireModes(actor([
      weapon({ weapon_category: "melee-blade", auto_capable: true, rate: 5 }),
    ]));
    expect(result).toEqual({ hasFirearm: false, fireModes: [] });
  });

  it("empty clip firearm does not qualify", () => {
    const result = computeFireModes(actor([
      weapon({ clip: 0, rate: 3, auto_capable: true }),
    ]));
    expect(result).toEqual({ hasFirearm: false, fireModes: [] });
  });

  it("stringy clip '6' does qualify via Number() coercion", () => {
    const result = computeFireModes(actor([
      weapon({ clip: "6", rate: 3 }),
    ]));
    expect(result).toEqual({ hasFirearm: true, fireModes: ["single", "burst"] });
  });

  it("not-equipped firearm is ignored", () => {
    const result = computeFireModes(actor([
      weapon({ equipped: false, rate: 3, auto_capable: true }),
    ]));
    expect(result).toEqual({ hasFirearm: false, fireModes: [] });
  });

  it("first equipped firearm wins (multiple firearms equipped)", () => {
    // Pistol first (rate=1), then SMG (rate=3 auto). First wins per AC2.
    const result = computeFireModes(actor([
      weapon({ rate: 1, auto_capable: false, clip: 6 }),
      weapon({ rate: 3, auto_capable: true, clip: 30 }),
    ]));
    expect(result).toEqual({ hasFirearm: true, fireModes: ["single"] });
  });
});
