/**
 * STORY-INT-008 — Snapshot Capability Gate Integration Tests
 *
 * Real imports: CombatSnapshot, ActionValidator, SoakCalculator
 * Verifies that capability flags computed by CombatSnapshot flow correctly
 * into domain class decisions (ADR-019: no actor.type checks in domain).
 * No WodDicePool needed — pure capability/gate tests.
 */
import { CombatSnapshot } from '../../module/combat/combat-snapshot.js';
import { ActionValidator } from '../../module/combat/domain/action-validator.js';
import { SoakCalculator } from '../../module/combat/domain/soak-calculator.js';

vi.mock('../../module/settings/wod-settings.js', () => ({
  WodSettings: {
    get swiftMode() { return false; },
    get cinematicDamage() { return false; },
  },
}));

function makeActor(overrides = {}) {
  return {
    id: overrides.id ?? "actor-1",
    type: overrides.type ?? "Mortal",
    name: overrides.name ?? "Test Actor",
    system: {
      arete: overrides.arete ?? 0,
      primalUtility: overrides.primalUtility ?? 0,
      paradox: 0,
      essence: overrides.essence ?? 0,
      attributes: {
        dexterity: 3, strength: 3, stamina: 3, wits: 2, willpower: 5, ...(overrides.attributes ?? {}),
      },
      abilities: {
        brawl: 2, melee: 2, firearms: 2, athletics: 2, dodge: 2, awareness: 1,
        martialArts: overrides.martialArts ?? 0,
        do: overrides.do ?? 0,
        ...(overrides.abilities ?? {}),
      },
      spheres: overrides.spheres ?? {},
      miscellaneous: { health: { maximum: 7, levels: [], derived: {} } },
    },
    items: overrides.items ?? [],
    effects: overrides.effects ?? [],
  };
}

// Minimal action registry that ActionValidator can use
function makeRegistry(actions = []) {
  const map = new Map(actions.map(a => [a.id, a]));
  return {
    has: (id) => map.has(id),
    get: (id) => map.get(id),
    getAll: () => [...map.values()],
    size: map.size,
  };
}

function makeStandardActions() {
  return makeRegistry([
    { id: "attack-cqc",    label: "CQC Attack",    requires: [], isAbortReaction: false },
    { id: "attack-ranged", label: "Ranged Attack",  requires: ["canUseRanged"], isAbortReaction: false },
    { id: "cast-effect",   label: "Cast Effect",    requires: ["canCastEffects"], isAbortReaction: false },
    { id: "dodge",         label: "Dodge",          requires: [], isAbortReaction: true },
    { id: "do-iron-hand",  label: "Iron Hand (Do)", requires: ["hasDo"], isAbortReaction: false },
  ]);
}

beforeEach(() => {
  vi.clearAllMocks();
});

// ============================================================
// CombatSnapshot capability computation per actor type
// ============================================================

describe('CombatSnapshot — capability computation by actor type', () => {
  it('CAP1: Mortal — canCastEffects=false, soakRulesDefined=true', () => {
    const mortal = makeActor({ type: "Mortal" });
    const snap = CombatSnapshot.from(mortal);
    expect(snap.capabilities.canCastEffects).toBe(false);
    expect(snap.capabilities.canAccumulateParadox).toBe(false);
    expect(snap.capabilities.soakRulesDefined).toBe(true);
    expect(snap.capabilities.soaksWithWillpower).toBe(false);
  });

  it('CAP2: Mage (arete 3) — canCastEffects=true, canAccumulateParadox=true', () => {
    const mage = makeActor({ type: "Mage", arete: 3 });
    const snap = CombatSnapshot.from(mage);
    expect(snap.capabilities.canCastEffects).toBe(true);
    expect(snap.capabilities.canAccumulateParadox).toBe(true);
    expect(snap.capabilities.soakRulesDefined).toBe(true);
  });

  it('CAP3: Technocrat (primalUtility) — canCastEffects=true', () => {
    const tech = makeActor({ type: "Technocrat", primalUtility: 2 });
    const snap = CombatSnapshot.from(tech);
    expect(snap.capabilities.canCastEffects).toBe(true);
  });

  it('CAP4: Spirit (non-materialized) — soaksWithWillpower=true, soakRulesDefined=true', () => {
    const spirit = makeActor({ type: "Spirit", essence: 20 });
    const snap = CombatSnapshot.from(spirit);
    expect(snap.capabilities.soaksWithWillpower).toBe(true);
    expect(snap.capabilities.soakRulesDefined).toBe(true);
  });

  it('CAP5: Mortal with Life 1 sphere — NO aggravated soak (mortal rules apply)', () => {
    const mortal = makeActor({ type: "Mortal", spheres: { life: 1 } });
    const snap = CombatSnapshot.from(mortal);
    // SoakCalculator uses snapshot capabilities; Mortal cannot soak Agg without armorSoaksAgg
    const soakCtx = SoakCalculator.build(snap, "A", { armorSoaksAgg: false });
    expect(soakCtx.canSoak).toBe(false);
  });

  it('CAP6: Mage with Life 1 — snapshot captured correctly, sphere accessible', () => {
    const mage = makeActor({ type: "Mage", arete: 2, spheres: { life: 1, forces: 2 } });
    const snap = CombatSnapshot.from(mage);
    expect(snap.system.spheres.life).toBe(1);
    expect(snap.system.spheres.forces).toBe(2);
  });

  it('CAP7: actor with grantsCasting item — canCastEffects=true even with 0 arete', () => {
    const actor = makeActor({
      type: "Mortal",
      items: [{ id: "it1", type: "gear", system: { grantsCasting: true }, toObject() { return { id: "it1", type: "gear", system: { grantsCasting: true } }; } }],
    });
    const snap = CombatSnapshot.from(actor);
    expect(snap.capabilities.canCastEffects).toBe(true);
  });

  it('CAP8: actor with soaksWithWillpower effect — soaksWithWillpower=true regardless of type', () => {
    const mortal = makeActor({
      type: "Mortal",
      effects: [{ flags: { wodsystem: { soaksWithWillpower: true } }, disabled: false }],
    });
    const snap = CombatSnapshot.from(mortal);
    expect(snap.capabilities.soaksWithWillpower).toBe(true);
  });
});

// ============================================================
// ActionValidator — capability gates on valid action list
// ============================================================

describe('ActionValidator — capability-gated action filtering', () => {
  it('CAP9: Mortal actor — cast-effect not in valid actions', () => {
    const mortal = makeActor({ type: "Mortal" });
    const snap = CombatSnapshot.from(mortal);
    const valid = ActionValidator.getValidActions(snap, makeStandardActions());
    expect(valid).not.toContain("cast-effect");
    expect(valid).toContain("attack-cqc");
  });

  it('CAP10: Mage (arete>0) — cast-effect in valid actions', () => {
    const mage = makeActor({ type: "Mage", arete: 3 });
    const snap = CombatSnapshot.from(mage);
    const valid = ActionValidator.getValidActions(snap, makeStandardActions());
    expect(valid).toContain("cast-effect");
  });

  it('CAP12: dodge is an abort reaction — always listed regardless of capability', () => {
    const mortal = makeActor({ type: "Mortal" });
    const snap = CombatSnapshot.from(mortal);
    const valid = ActionValidator.getValidActions(snap, makeStandardActions());
    // Dodge is isAbortReaction = true; ActionValidator includes abort reactions always
    expect(valid).toContain("dodge");
  });

  it('CAP13: blinded actor — blocksDefense conditions suppress defense actions', () => {
    const actor = makeActor({
      effects: [{
        flags: { wodsystem: { blocksDefense: true, conditionId: "blinded" } },
        disabled: false, changes: [],
      }],
    });
    const snap = CombatSnapshot.from(actor);
    const valid = ActionValidator.getValidActions(snap, makeStandardActions());
    // defense is blocked by blinded condition (STORY-077: unified)
    expect(valid).not.toContain("defense");
  });

  it('CAP14: stunned actor — blocksActions suppresses all non-abort actions', () => {
    const actor = makeActor({
      effects: [{
        flags: { wodsystem: { blocksActions: true, conditionId: "stunned" } },
        disabled: false, changes: [],
      }],
    });
    const snap = CombatSnapshot.from(actor);
    const valid = ActionValidator.getValidActions(snap, makeStandardActions());
    // Stunned blocks actions — only abort reactions survive
    const nonAbort = valid.filter(id => !["dodge"].includes(id));
    expect(nonAbort).toHaveLength(0);
  });
});

// ============================================================
// SoakCalculator — capability-driven soak paths
// ============================================================

describe('SoakCalculator — capability-based soak path selection', () => {
  it('CAP15: soaksWithWillpower=true → soak pool = Willpower', () => {
    const spirit = makeActor({ type: "Spirit", attributes: { stamina: 3, willpower: 4 } });
    const snap = CombatSnapshot.from(spirit);
    const soakCtx = SoakCalculator.build(snap, "B", {});
    expect(soakCtx.canSoak).toBe(true);
    expect(soakCtx.pool).toBe(4); // Willpower 4
  });

  it('CAP16: soakRulesDefined=false → canSoak=false with pending message', () => {
    // Every playable type has soak rules now (Demon/Earthbound added 2026-12-02); an unknown type doesn't
    const odd = makeActor({ type: "Unknown" });
    const soakCtx = SoakCalculator.build(CombatSnapshot.from(odd), "B", {});
    expect(soakCtx.canSoak).toBe(false);
  });

  it('CAP16b: Demons soak bashing with Stamina, not lethal without armor (outside apocalyptic form)', () => {
    for (const type of ["Demon", "Demon-NPC"]) {
      const snap = CombatSnapshot.from(makeActor({ type }));
      expect(SoakCalculator.build(snap, "B", {}).canSoak).toBe(true);
      expect(SoakCalculator.build(snap, "L", {}).canSoak).toBe(false);
    }
  });

  it('CAP16c: the Earthbound always soak lethal with Stamina (no mortal guise), not aggravated', () => {
    for (const type of ["Earthbound", "Earthbound-NPC"]) {
      const snap = CombatSnapshot.from(makeActor({ type, attributes: { stamina: 4 } }));
      expect(SoakCalculator.build(snap, "B", {}).canSoak).toBe(true);
      const lethal = SoakCalculator.build(snap, "L", {});
      expect(lethal.canSoak).toBe(true);
      expect(lethal.pool).toBe(4);
      expect(SoakCalculator.build(snap, "A", {}).canSoak).toBe(false);
    }
  });

  it('CAP17: Mortal with armor can soak Lethal', () => {
    const mortal = makeActor({
      type: "Mortal",
      items: [{
        id: "a1", type: "armor",
        system: { equipped: true, soak_rating: 2, dex_penalty: 0 },
        toObject() { return { id: "a1", type: "armor", system: { equipped: true, soak_rating: 2, dex_penalty: 0 } }; },
      }],
      attributes: { stamina: 3 },
    });
    const snap = CombatSnapshot.from(mortal);
    const soakCtx = SoakCalculator.build(snap, "L", {});
    expect(soakCtx.canSoak).toBe(true);
    expect(soakCtx.pool).toBe(5); // Stamina 3 + armor 2
  });

  it('CAP18: Mortal without armor cannot soak Lethal', () => {
    const mortal = makeActor({ type: "Mortal", attributes: { stamina: 3 } });
    const snap = CombatSnapshot.from(mortal);
    const soakCtx = SoakCalculator.build(snap, "L", {});
    expect(soakCtx.canSoak).toBe(false);
  });

  it('CAP19: Aggravated — no soak without armorSoaksAgg flag', () => {
    const mortal = makeActor({ type: "Mortal" });
    const snap = CombatSnapshot.from(mortal);
    const soakCtx = SoakCalculator.build(snap, "A", { armorSoaksAgg: false });
    expect(soakCtx.canSoak).toBe(false);
  });

  it('CAP20: psychic attack — soak with Willpower regardless of damage type', () => {
    const mortal = makeActor({ type: "Mortal", attributes: { stamina: 2, willpower: 4 } });
    const snap = CombatSnapshot.from(mortal);
    const soakCtx = SoakCalculator.build(snap, "A", { isPsychicAttack: true });
    expect(soakCtx.canSoak).toBe(true);
    expect(soakCtx.pool).toBe(4); // Willpower
  });
});
