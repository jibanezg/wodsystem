/**
 * STORY-11.7 — Gate-builder unit tests.
 *
 * Each builder is a pure (snap) => boolean predicate. Tests read from a
 * hand-built snapshot fixture, not a live actor. Case variants verify the
 * 2026-04-24 case-insensitive specialty matching is actually in effect
 * end-to-end.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  composeGates,
  anyOfGates,
  maStyleGate,
  maEitherStyleGate,
  maWeaponFormsGate,
  drunkenStyleGate,
  melee3Gate,
  fencingOrKenjutsuGate,
  specialtyContentGate,
} from "../../../module/combat/domain/maneuver-gates.js";

// ── Fixtures ────────────────────────────────────────────────────────────────

function snap(overrides = {}) {
  return {
    system: {
      abilities: { ...(overrides.abilities ?? {}) },
      specialties: { ...(overrides.specialties ?? {}) },
    },
  };
}

// ── composeGates / anyOfGates ───────────────────────────────────────────────

describe("composeGates — AND across predicates", () => {
  it("returns true only when every gate passes", () => {
    const gate = composeGates(() => true, () => true);
    expect(gate({}, {})).toBe(true);
  });

  it("short-circuits false on any failing gate", () => {
    const g1 = vi.fn(() => true);
    const g2 = vi.fn(() => false);
    const g3 = vi.fn(() => true);
    const gate = composeGates(g1, g2, g3);
    expect(gate({}, {})).toBe(false);
    expect(g3).not.toHaveBeenCalled();
  });

  it("empty compose returns true (vacuous truth)", () => {
    expect(composeGates()({}, {})).toBe(true);
  });
});

describe("anyOfGates — OR across predicates", () => {
  it("returns true when any gate passes", () => {
    expect(anyOfGates(() => false, () => true, () => false)({}, {})).toBe(true);
  });

  it("returns false when every gate fails", () => {
    expect(anyOfGates(() => false, () => false)({}, {})).toBe(false);
  });

  it("empty anyOf returns false (no path qualifies)", () => {
    expect(anyOfGates()({}, {})).toBe(false);
  });

  it("short-circuits true on first passing gate", () => {
    const g1 = vi.fn(() => true);
    const g2 = vi.fn(() => true);
    expect(anyOfGates(g1, g2)({}, {})).toBe(true);
    expect(g2).not.toHaveBeenCalled();
  });
});

// ── maStyleGate ─────────────────────────────────────────────────────────────

describe("maStyleGate(style)", () => {
  it("Hard Style passes when specialty matches exactly", () => {
    const gate = maStyleGate("Hard Style");
    const s = snap({ abilities: { "martial arts": 1 }, specialties: { "martial arts": ["Hard Style"] } });
    expect(gate(s)).toBe(true);
  });

  it("Hard Style passes case-insensitively", () => {
    const gate = maStyleGate("Hard Style");
    for (const spec of ["hard style", "HARD STYLE", " Hard Style ", "hARD sTYLE"]) {
      const s = snap({ abilities: { "martial arts": 3 }, specialties: { "martial arts": [spec] } });
      expect(gate(s)).toBe(true);
    }
  });

  it("Hard Style fails when character has Soft Style only", () => {
    const gate = maStyleGate("Hard Style");
    const s = snap({ abilities: { "martial arts": 4 }, specialties: { "martial arts": ["Soft Style"] } });
    expect(gate(s)).toBe(false);
  });

  it("is content-only — does NOT impose a dot requirement (that's the registry's job)", () => {
    // The style gate checks only specialty content. Dot gates live on the
    // per-maneuver registry entry and are composed externally via composeGates.
    const gate = maStyleGate("Hard Style");
    const s = snap({ abilities: { "martial arts": 0 }, specialties: { "martial arts": ["Hard Style"] } });
    expect(gate(s)).toBe(true);
  });

  it("fails when no specialty exists", () => {
    const gate = maStyleGate("Hard Style");
    const s = snap({ abilities: { "martial arts": 3 }, specialties: {} });
    expect(gate(s)).toBe(false);
  });

  it("Soft Style passes when specialty matches", () => {
    const gate = maStyleGate("Soft Style");
    const s = snap({ abilities: { "martial arts": 2 }, specialties: { "martial arts": ["Soft Style"] } });
    expect(gate(s)).toBe(true);
  });

  it("handles missing snapshot data", () => {
    const gate = maStyleGate("Hard Style");
    expect(gate({})).toBe(false);
    expect(gate({ system: {} })).toBe(false);
  });
});

// ── maEitherStyleGate ───────────────────────────────────────────────────────

describe("maEitherStyleGate", () => {
  it("passes with Hard Style", () => {
    const s = snap({ abilities: { "martial arts": 1 }, specialties: { "martial arts": ["Hard Style"] } });
    expect(maEitherStyleGate()(s)).toBe(true);
  });

  it("passes with Soft Style", () => {
    const s = snap({ abilities: { "martial arts": 1 }, specialties: { "martial arts": ["Soft Style"] } });
    expect(maEitherStyleGate()(s)).toBe(true);
  });

  it("passes with both styles", () => {
    const s = snap({ abilities: { "martial arts": 3 }, specialties: { "martial arts": ["Hard Style", "Soft Style"] } });
    expect(maEitherStyleGate()(s)).toBe(true);
  });

  it("fails with unrelated specialty", () => {
    const s = snap({ abilities: { "martial arts": 3 }, specialties: { "martial arts": ["Aikido"] } });
    expect(maEitherStyleGate()(s)).toBe(false);
  });

  it("is content-only — no dot requirement imposed by the gate itself", () => {
    const s = snap({ abilities: { "martial arts": 0 }, specialties: { "martial arts": ["Hard Style"] } });
    expect(maEitherStyleGate()(s)).toBe(true);
  });

  it("is case-insensitive", () => {
    const s = snap({ abilities: { "martial arts": 2 }, specialties: { "martial arts": ["soft style"] } });
    expect(maEitherStyleGate()(s)).toBe(true);
  });
});

// ── maWeaponFormsGate ───────────────────────────────────────────────────────

describe("maWeaponFormsGate", () => {
  it("passes when MA >= 2 and specialty contains 'Weapon'", () => {
    const s = snap({ abilities: { "martial arts": 2 }, specialties: { "martial arts": ["Weapon Forms"] } });
    expect(maWeaponFormsGate()(s)).toBe(true);
  });

  it("matches on substring — 'Sword Weapon Forms' qualifies", () => {
    const s = snap({ abilities: { "martial arts": 3 }, specialties: { "martial arts": ["Sword Weapon Forms"] } });
    expect(maWeaponFormsGate()(s)).toBe(true);
  });

  it("case-insensitive", () => {
    const s = snap({ abilities: { "martial arts": 2 }, specialties: { "martial arts": ["weapon forms"] } });
    expect(maWeaponFormsGate()(s)).toBe(true);
  });

  it("fails without Weapon substring", () => {
    const s = snap({ abilities: { "martial arts": 4 }, specialties: { "martial arts": ["Aikido"] } });
    expect(maWeaponFormsGate()(s)).toBe(false);
  });

  it("fails when MA < 2", () => {
    const s = snap({ abilities: { "martial arts": 1 }, specialties: { "martial arts": ["Weapon Forms"] } });
    expect(maWeaponFormsGate()(s)).toBe(false);
  });
});

// ── melee3Gate ──────────────────────────────────────────────────────────────

describe("melee3Gate", () => {
  it("passes when Melee >= 3", () => {
    expect(melee3Gate()(snap({ abilities: { melee: 3 } }))).toBe(true);
    expect(melee3Gate()(snap({ abilities: { melee: 5 } }))).toBe(true);
  });

  it("fails when Melee < 3", () => {
    expect(melee3Gate()(snap({ abilities: { melee: 2 } }))).toBe(false);
    expect(melee3Gate()(snap({ abilities: { melee: 0 } }))).toBe(false);
  });

  it("handles missing data", () => {
    expect(melee3Gate()({})).toBe(false);
    expect(melee3Gate()(snap())).toBe(false);
  });
});

// ── fencingOrKenjutsuGate ──────────────────────────────────────────────────

describe("fencingOrKenjutsuGate", () => {
  it("passes with Fencing 2+", () => {
    expect(fencingOrKenjutsuGate()(snap({ abilities: { fencing: 2 } }))).toBe(true);
  });

  it("passes with Kenjutsu 2+", () => {
    expect(fencingOrKenjutsuGate()(snap({ abilities: { kenjutsu: 3 } }))).toBe(true);
  });

  it("passes with both", () => {
    expect(fencingOrKenjutsuGate()(snap({ abilities: { fencing: 4, kenjutsu: 2 } }))).toBe(true);
  });

  it("fails with neither at threshold", () => {
    expect(fencingOrKenjutsuGate()(snap({ abilities: { fencing: 1, kenjutsu: 1 } }))).toBe(false);
  });

  it("fails with empty", () => {
    expect(fencingOrKenjutsuGate()(snap())).toBe(false);
  });
});

// ── drunkenStyleGate ────────────────────────────────────────────────────────

describe("drunkenStyleGate", () => {
  beforeEach(() => {
    globalThis.game = globalThis.game ?? {};
    globalThis.game.settings = {
      get: vi.fn((module, key) => {
        if (key === "drunkenStyleEnabled") return true;
        return undefined;
      }),
    };
  });

  it("passes with MA 3+ and Drunken Style specialty on MA, setting on", () => {
    const s = snap({ abilities: { "martial arts": 3 }, specialties: { "martial arts": ["Drunken Style"] } });
    expect(drunkenStyleGate()(s)).toBe(true);
  });

  it("passes with Do 3+ and Broken Rhythm School specialty on Do, setting on", () => {
    const s = snap({ abilities: { do: 3 }, specialties: { do: ["Broken Rhythm School"] } });
    expect(drunkenStyleGate()(s)).toBe(true);
  });

  it("passes with either specialty alias on either trait", () => {
    const cases = [
      { trait: "martial arts", abilities: { "martial arts": 3 }, spec: "Drunken Style" },
      { trait: "martial arts", abilities: { "martial arts": 3 }, spec: "Broken Rhythm School" },
      { trait: "do", abilities: { do: 3 }, spec: "Drunken Style" },
      { trait: "do", abilities: { do: 3 }, spec: "Broken Rhythm School" },
    ];
    for (const c of cases) {
      const s = snap({ abilities: c.abilities, specialties: { [c.trait]: [c.spec] } });
      expect(drunkenStyleGate()(s)).toBe(true);
    }
  });

  it("fails when setting is disabled even if specialty + dots qualify", () => {
    globalThis.game.settings.get = vi.fn((module, key) => {
      if (key === "drunkenStyleEnabled") return false;
      return undefined;
    });
    const s = snap({ abilities: { "martial arts": 4 }, specialties: { "martial arts": ["Drunken Style"] } });
    expect(drunkenStyleGate()(s)).toBe(false);
  });

  it("fails when MA < 3 and Do < 3", () => {
    const s = snap({ abilities: { "martial arts": 2, do: 2 }, specialties: { "martial arts": ["Drunken Style"] } });
    expect(drunkenStyleGate()(s)).toBe(false);
  });

  it("fails when dots qualify but no matching specialty", () => {
    const s = snap({ abilities: { "martial arts": 3 }, specialties: { "martial arts": ["Hard Style"] } });
    expect(drunkenStyleGate()(s)).toBe(false);
  });

  it("case-insensitive on specialty match", () => {
    const s = snap({ abilities: { "martial arts": 3 }, specialties: { "martial arts": ["drunken style"] } });
    expect(drunkenStyleGate()(s)).toBe(true);
  });
});

// ── specialtyContentGate (generic) ──────────────────────────────────────────

describe("specialtyContentGate — generic factory", () => {
  it("composes a dot gate + exact specialty match", () => {
    const gate = specialtyContentGate({ trait: "martial arts", minDots: 2, match: "Hard Style", matcher: "exact" });
    const s = snap({ abilities: { "martial arts": 2 }, specialties: { "martial arts": ["Hard Style"] } });
    expect(gate(s)).toBe(true);
  });

  it("composes a dot gate + substring specialty match", () => {
    const gate = specialtyContentGate({ trait: "martial arts", minDots: 2, match: "Weapon", matcher: "substring" });
    const s = snap({ abilities: { "martial arts": 2 }, specialties: { "martial arts": ["Sword Weapon Forms"] } });
    expect(gate(s)).toBe(true);
  });

  it("fails when dots insufficient", () => {
    const gate = specialtyContentGate({ trait: "martial arts", minDots: 2, match: "Hard Style", matcher: "exact" });
    const s = snap({ abilities: { "martial arts": 1 }, specialties: { "martial arts": ["Hard Style"] } });
    expect(gate(s)).toBe(false);
  });

  it("fails when specialty missing", () => {
    const gate = specialtyContentGate({ trait: "martial arts", minDots: 2, match: "Hard Style", matcher: "exact" });
    const s = snap({ abilities: { "martial arts": 3 }, specialties: {} });
    expect(gate(s)).toBe(false);
  });

  it("defaults to substring matcher when unspecified", () => {
    const gate = specialtyContentGate({ trait: "martial arts", minDots: 2, match: "weapon" });
    const s = snap({ abilities: { "martial arts": 2 }, specialties: { "martial arts": ["Weapon Forms"] } });
    expect(gate(s)).toBe(true);
  });
});
