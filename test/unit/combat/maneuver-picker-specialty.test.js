/**
 * STORY-11.7 — Picker-visibility integration tests.
 *
 * Confirms that specialty-content gates wired into maneuver-registry.js produce
 * the expected picker-visible maneuver set per character archetype. These are
 * integration tests in intent (registry + gates + snapshot) but live under
 * test/unit because they don't use Foundry UI — just registry APIs.
 *
 * 2026-04-24 PO ruling in effect:
 *   Hard Style: snap-kick, dragon-tail-sweep, death-strike, flying-kick,
 *               spinning-kick, thunder-kick, vital-strike
 *   Soft Style: counter-throw, deflecting-block, withering-grasp
 *   No gate:    elbow-knee, hard-strike, soft-strike, joint-lock, nerve-strike,
 *               ma-throw, ma-disarm
 *   Defensive:  snake-step (moved out of the attack picker entirely — any MA style)
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { ManeuverRegistry, registerManeuvers } from "../../../module/combat/domain/maneuver-registry.js";

function snap(overrides = {}) {
  return {
    system: {
      attributes: { dexterity: 3, strength: 3, stamina: 2, ...overrides.attributes },
      abilities: {
        "martial arts": overrides.abilities?.["martial arts"] ?? 0,
        melee: overrides.abilities?.melee ?? 0,
        brawl: overrides.abilities?.brawl ?? 0,
        athletics: overrides.abilities?.athletics ?? 0,
        acrobatics: overrides.abilities?.acrobatics ?? 0,
        fencing: overrides.abilities?.fencing ?? 0,
        kenjutsu: overrides.abilities?.kenjutsu ?? 0,
        do: overrides.abilities?.do ?? 0,
      },
      specialties: overrides.specialties ?? {},
      health: { derived: { currentPenalty: 0 } },
    },
    items: [],
    effects: [],
    capabilities: {},
    flags: { wodsystem: {} },
  };
}

function ids(maneuvers) {
  return maneuvers.map(m => m.id);
}

let registry;
beforeEach(() => {
  registry = new ManeuverRegistry();
  registerManeuvers(registry);
  game.combat = { round: 1 };
  game.settings = game.settings ?? {};
  game.settings.get = vi.fn((module, key) => {
    if (key === "drunkenStyleEnabled") return true;
    return undefined;
  });
});

describe("STORY-11.7 picker visibility — R32 Hard / Soft Style gates (PO corrections 2026-04-24)", () => {
  const HARD_STYLE_MANEUVERS = [
    "snap-kick", "dragon-tail-sweep", "death-strike", "flying-kick",
    "spinning-kick", "thunder-kick", "vital-strike",
  ];
  const SOFT_STYLE_MANEUVERS = [
    "counter-throw", "deflecting-block", "withering-grasp",
  ];
  const ANY_STYLE_MA_MANEUVERS = [
    "elbow-knee", "hard-strike", "soft-strike", "nerve-strike", "ma-throw", "ma-disarm",
  ];

  it("Archetype A — MA 4, Hard Style specialty → Hard Style visible, Soft Style hidden, any-style visible", () => {
    const s = snap({
      abilities: { "martial arts": 4, athletics: 3, acrobatics: 2 },
      specialties: { "martial arts": ["Hard Style"] },
    });
    const available = ids(registry.getAvailable("attack-cqc", s, { currentRound: 1 }));

    for (const id of HARD_STYLE_MANEUVERS) expect(available).toContain(id);
    for (const id of SOFT_STYLE_MANEUVERS) expect(available).not.toContain(id);
    for (const id of ANY_STYLE_MA_MANEUVERS) expect(available).toContain(id);
  });

  it("Archetype B — MA 4, Soft Style specialty → Soft Style visible, Hard Style hidden, any-style visible", () => {
    const s = snap({
      abilities: { "martial arts": 4, athletics: 3, acrobatics: 2 },
      specialties: { "martial arts": ["Soft Style"] },
    });
    const available = ids(registry.getAvailable("attack-cqc", s, { currentRound: 1 }));

    for (const id of SOFT_STYLE_MANEUVERS) expect(available).toContain(id);
    for (const id of HARD_STYLE_MANEUVERS) expect(available).not.toContain(id);
    for (const id of ANY_STYLE_MA_MANEUVERS) expect(available).toContain(id);
  });

  it("Archetype C — MA 4, BOTH specialties → every style maneuver visible", () => {
    const s = snap({
      abilities: { "martial arts": 4, athletics: 3, acrobatics: 2 },
      specialties: { "martial arts": ["Hard Style", "Soft Style"] },
    });
    const available = ids(registry.getAvailable("attack-cqc", s, { currentRound: 1 }));

    for (const id of [...HARD_STYLE_MANEUVERS, ...SOFT_STYLE_MANEUVERS, ...ANY_STYLE_MA_MANEUVERS]) {
      expect(available).toContain(id);
    }
  });

  it("Archetype D — MA 4, specialty 'Aikido' (neither Hard nor Soft Style) → style-gated hidden, any-style visible", () => {
    const s = snap({
      abilities: { "martial arts": 4, athletics: 3 },
      specialties: { "martial arts": ["Aikido"] },
    });
    const available = ids(registry.getAvailable("attack-cqc", s, { currentRound: 1 }));

    for (const id of HARD_STYLE_MANEUVERS) expect(available).not.toContain(id);
    for (const id of SOFT_STYLE_MANEUVERS) expect(available).not.toContain(id);
    for (const id of ANY_STYLE_MA_MANEUVERS) expect(available).toContain(id);
  });

  it("Archetype E — MA 4, no specialty → style-gated hidden, any-style visible", () => {
    const s = snap({ abilities: { "martial arts": 4 }, specialties: {} });
    const available = ids(registry.getAvailable("attack-cqc", s, { currentRound: 1 }));

    for (const id of HARD_STYLE_MANEUVERS) expect(available).not.toContain(id);
    for (const id of SOFT_STYLE_MANEUVERS) expect(available).not.toContain(id);
    for (const id of ANY_STYLE_MA_MANEUVERS) expect(available).toContain(id);
  });

  it("case-insensitive — 'hard style' lowercase qualifies for Hard Style maneuvers", () => {
    const s = snap({
      abilities: { "martial arts": 3 },
      specialties: { "martial arts": ["hard style"] },
    });
    const available = ids(registry.getAvailable("attack-cqc", s, { currentRound: 1 }));
    expect(available).toContain("snap-kick");
    expect(available).toContain("hard-strike");  // any-style, always visible
  });
});

describe("STORY-11.7 picker visibility — Snake Step is a defensive maneuver", () => {
  it("snake-step is NOT in the attack-cqc picker for any archetype", () => {
    const s = snap({
      abilities: { "martial arts": 5, athletics: 4 },
      specialties: { "martial arts": ["Hard Style", "Soft Style"] },
    });
    const available = ids(registry.getAvailable("attack-cqc", s, { currentRound: 1 }));
    expect(available).not.toContain("snake-step");
  });

  it("snake-step IS in the defense picker with any MA style", () => {
    const s = snap({ abilities: { "martial arts": 1, athletics: 2 } });
    const available = ids(registry.getAvailable("defense", s, { currentRound: 1 }));
    expect(available).toContain("snake-step");
  });

  it("snake-step hidden when MA < 1 (no martial arts training)", () => {
    const s = snap({ abilities: { "martial arts": 0, athletics: 4 } });
    const available = ids(registry.getAvailable("defense", s, { currentRound: 1 }));
    expect(available).not.toContain("snake-step");
  });
});

describe("STORY-11.7 picker visibility — R34 alternative-path gates", () => {
  it("Archetype F — Melee 3 only → R34 maneuvers visible (path 1)", () => {
    const s = snap({ abilities: { melee: 3 } });
    const available = ids(registry.getAvailable(
      "attack-melee",
      s,
      { currentRound: 1, weaponDifficulty: 6, declaredActions: 2 }
    ));
    expect(available).toContain("thrust");
    expect(available).toContain("feint");
    expect(available).toContain("slash");
  });

  it("Archetype G — MA 2 + 'Sword Weapon Forms' specialty → R34 maneuvers visible (path 2)", () => {
    const s = snap({
      abilities: { melee: 1, "martial arts": 2 },
      specialties: { "martial arts": ["Sword Weapon Forms"] },
    });
    const available = ids(registry.getAvailable(
      "attack-melee",
      s,
      { currentRound: 1, weaponDifficulty: 6 }
    ));
    expect(available).toContain("thrust");
    expect(available).toContain("slash");
  });

  it("Archetype H — Fencing 2 (secondary ability) → R34 maneuvers visible (path 3)", () => {
    const s = snap({ abilities: { melee: 1, fencing: 2 } });
    const available = ids(registry.getAvailable(
      "attack-melee",
      s,
      { currentRound: 1, weaponDifficulty: 6 }
    ));
    expect(available).toContain("thrust");
    expect(available).toContain("slash");
  });

  it("Archetype I — Kenjutsu 2 (secondary ability) → R34 maneuvers visible (path 3)", () => {
    const s = snap({ abilities: { melee: 1, kenjutsu: 2 } });
    const available = ids(registry.getAvailable(
      "attack-melee",
      s,
      { currentRound: 1, weaponDifficulty: 6 }
    ));
    expect(available).toContain("thrust");
  });

  it("No path qualifies — R34 maneuvers hidden", () => {
    // Melee 1 (below 3), MA 1 (below 2 for Weapon Forms path), no Fencing/Kenjutsu
    const s = snap({ abilities: { melee: 1, "martial arts": 1 } });
    const available = ids(registry.getAvailable(
      "attack-melee",
      s,
      { currentRound: 1, weaponDifficulty: 6 }
    ));
    expect(available).not.toContain("thrust");
    expect(available).not.toContain("feint");
    expect(available).not.toContain("slash");
  });

  it("MA 2 without 'Weapon' in specialty — R34 path 2 does NOT qualify", () => {
    const s = snap({
      abilities: { melee: 1, "martial arts": 2 },
      specialties: { "martial arts": ["Hard Style"] }, // no "Weapon" substring
    });
    const available = ids(registry.getAvailable(
      "attack-melee",
      s,
      { currentRound: 1, weaponDifficulty: 6 }
    ));
    expect(available).not.toContain("thrust");
    expect(available).not.toContain("slash");
  });

  it("Weapon not equipped — R34 maneuvers hidden even with qualifying path", () => {
    const s = snap({ abilities: { melee: 5 } });
    const available = ids(registry.getAvailable(
      "attack-melee",
      s,
      { currentRound: 1 /* no weaponDifficulty */ }
    ));
    expect(available).not.toContain("thrust");
    expect(available).not.toContain("slash");
  });
});
