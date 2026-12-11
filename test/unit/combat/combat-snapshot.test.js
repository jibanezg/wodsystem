import { CombatSnapshot } from '../../../module/combat/combat-snapshot.js';

function makeActor(overrides = {}) {
  return new Actor({
    id: overrides.id ?? "actor-1",
    name: overrides.name ?? "Test Actor",
    type: overrides.type ?? "Mortal",
    system: {
      health: { levels: [] },
      attributes: { dexterity: 3, stamina: 2, willpower: 5 },
      abilities: { brawl: 2, melee: 1 },
      spheres: overrides.spheres ?? {},
      combat: {},
      arete: overrides.arete ?? 0,
      primalUtility: overrides.primalUtility ?? 0,
      miscellaneous: { health: { derived: { currentPenalty: 0, isIncapacitated: false } } },
      ...(overrides.system ?? {}),
    },
    items: overrides.items ?? [],
    effects: overrides.effects ?? [],
  });
}

describe('CombatSnapshot', () => {
  describe('from()', () => {
    it('creates a snapshot with all required fields', () => {
      const actor = makeActor();
      const snapshot = CombatSnapshot.from(actor);
      expect(snapshot.id).toBe("actor-1");
      expect(snapshot.name).toBe("Test Actor");
      expect(snapshot.type).toBe("Mortal");
      expect(snapshot.system.attributes.dexterity).toBe(3);
      expect(snapshot.system.abilities.brawl).toBe(2);
      expect(snapshot.items).toEqual([]);
      expect(snapshot.effects).toEqual([]);
      expect(snapshot.capabilities).toBeDefined();
    });

    it('snapshot is frozen', () => {
      const snapshot = CombatSnapshot.from(makeActor());
      expect(Object.isFrozen(snapshot)).toBe(true);
      expect(() => { snapshot.name = "changed"; }).toThrow();
    });

    it('modifying source actor does not affect snapshot', () => {
      const actor = makeActor();
      const snapshot = CombatSnapshot.from(actor);
      actor.system.attributes.dexterity = 99;
      expect(snapshot.system.attributes.dexterity).toBe(3);
    });
  });

  describe('fromPair()', () => {
    it('returns attacker and target snapshots', () => {
      const attacker = makeActor({ id: "a1", name: "Attacker" });
      const target = makeActor({ id: "a2", name: "Target" });
      const pair = CombatSnapshot.fromPair(attacker, target);
      expect(pair.attacker.name).toBe("Attacker");
      expect(pair.target.name).toBe("Target");
      expect(Object.isFrozen(pair.attacker)).toBe(true);
      expect(Object.isFrozen(pair.target)).toBe(true);
    });
  });

  describe('capabilities — Casting', () => {
    it('Mortal with no arete: canCastEffects = false', () => {
      const snapshot = CombatSnapshot.from(makeActor());
      expect(snapshot.capabilities.canCastEffects).toBe(false);
      expect(snapshot.capabilities.aretePool).toBe(0);
    });

    it('Mage with arete 3: canCastEffects = true', () => {
      const snapshot = CombatSnapshot.from(makeActor({ type: "Mage", arete: 3 }));
      expect(snapshot.capabilities.canCastEffects).toBe(true);
      expect(snapshot.capabilities.aretePool).toBe(3);
    });

    it('Technocrat with primalUtility 4: canCastEffects = true', () => {
      const snapshot = CombatSnapshot.from(makeActor({ type: "Technocrat", primalUtility: 4 }));
      expect(snapshot.capabilities.canCastEffects).toBe(true);
      expect(snapshot.capabilities.aretePool).toBe(4);
    });

    it('Technocrat: requiresInstrumentsToCast = true', () => {
      const snapshot = CombatSnapshot.from(makeActor({ type: "Technocrat", primalUtility: 3 }));
      expect(snapshot.capabilities.requiresInstrumentsToCast).toBe(true);
    });

    it('Mage: requiresInstrumentsToCast = false', () => {
      const snapshot = CombatSnapshot.from(makeActor({ type: "Mage", arete: 3 }));
      expect(snapshot.capabilities.requiresInstrumentsToCast).toBe(false);
    });

    it('canCountermagick requires canCastEffects AND at least 1 sphere', () => {
      const noSpheres = CombatSnapshot.from(makeActor({ type: "Mage", arete: 3 }));
      expect(noSpheres.capabilities.canCountermagick).toBe(false);

      const withSpheres = CombatSnapshot.from(makeActor({ type: "Mage", arete: 3, spheres: { forces: 1 } }));
      expect(withSpheres.capabilities.canCountermagick).toBe(true);
    });

    it('canAccumulateParadox true when canCastEffects', () => {
      const snapshot = CombatSnapshot.from(makeActor({ type: "Mage", arete: 2 }));
      expect(snapshot.capabilities.canAccumulateParadox).toBe(true);
    });
  });

  describe('capabilities — Spirit Combat', () => {
    it('Spirit type: canAttackSpirits = true, soaksWithWillpower = true', () => {
      const snapshot = CombatSnapshot.from(makeActor({ type: "Spirit" }));
      expect(snapshot.capabilities.canAttackSpirits).toBe(true);
      expect(snapshot.capabilities.soaksWithWillpower).toBe(true);
    });

    it('Mage with Spirit 3: canHarmEphemeralSpirits = true', () => {
      const snapshot = CombatSnapshot.from(makeActor({ type: "Mage", arete: 3, spheres: { spirit: 3 } }));
      expect(snapshot.capabilities.canHarmEphemeralSpirits).toBe(true);
      expect(snapshot.capabilities.canTouchEphemeralSpirits).toBe(true);
    });

    it('Mage with Spirit 2 but not 3: canTouch but not canHarm', () => {
      const snapshot = CombatSnapshot.from(makeActor({ type: "Mage", arete: 3, spheres: { spirit: 2 } }));
      expect(snapshot.capabilities.canTouchEphemeralSpirits).toBe(true);
      expect(snapshot.capabilities.canHarmEphemeralSpirits).toBe(false);
    });

    it('Technocrat with Dimensional Science 3: canHarmEphemeralSpirits = true', () => {
      const snapshot = CombatSnapshot.from(makeActor({ type: "Technocrat", primalUtility: 3, spheres: { dimensionalScience: 3 } }));
      expect(snapshot.capabilities.canHarmEphemeralSpirits).toBe(true);
    });

    it('Mortal with no spheres: canAttackSpirits = false', () => {
      const snapshot = CombatSnapshot.from(makeActor());
      expect(snapshot.capabilities.canAttackSpirits).toBe(false);
    });

    it('item with grantsEphemeralTouch: canTouchEphemeralSpirits = true', () => {
      const actor = makeActor({ items: [new Item({ system: { grantsEphemeralTouch: true } })] });
      const snapshot = CombatSnapshot.from(actor);
      expect(snapshot.capabilities.canTouchEphemeralSpirits).toBe(true);
    });

    it('materialized spirit: soaksWithWillpower = false', () => {
      const actor = makeActor({ type: "Spirit", effects: [new ActiveEffect({ flags: { wodsystem: { isMaterialized: true } } })] });
      const snapshot = CombatSnapshot.from(actor);
      expect(snapshot.capabilities.isMaterialized).toBe(true);
      expect(snapshot.capabilities.soaksWithWillpower).toBe(false);
    });

    it('canSoakSpiritDamageAtDiff6 with Spirit 1', () => {
      const snapshot = CombatSnapshot.from(makeActor({ type: "Mage", arete: 2, spheres: { spirit: 1 } }));
      expect(snapshot.capabilities.canSoakSpiritDamageAtDiff6).toBe(true);
    });
  });

  describe('capabilities — Magick Dodge', () => {
    it('Mage with Forces 2: canUseMagickDodge = true', () => {
      const snapshot = CombatSnapshot.from(makeActor({ type: "Mage", arete: 3, spheres: { forces: 2 } }));
      expect(snapshot.capabilities.canUseMagickDodge).toBe(true);
    });

    it('Mage with Mind 5 only: canUseMagickDodge = false (Mind not qualifying)', () => {
      const snapshot = CombatSnapshot.from(makeActor({ type: "Mage", arete: 3, spheres: { mind: 5 } }));
      expect(snapshot.capabilities.canUseMagickDodge).toBe(false);
    });

    it('Mortal: canUseMagickDodge = false (no casting)', () => {
      const snapshot = CombatSnapshot.from(makeActor({ spheres: { forces: 5 } }));
      expect(snapshot.capabilities.canUseMagickDodge).toBe(false);
    });
  });

  describe('capabilities — extensibility (ADR-019)', () => {
    it('effect with grantsCasting: canCastEffects = true even without arete', () => {
      const actor = makeActor({ effects: [new ActiveEffect({ flags: { wodsystem: { grantsCasting: true } } })] });
      const snapshot = CombatSnapshot.from(actor);
      expect(snapshot.capabilities.canCastEffects).toBe(true);
    });
  });

  // STORY-10.1: Specialty support in CombatSnapshot (2026-04-24 amended: array shape)
  describe('specialties (STORY-10.1)', () => {
    it('includes specialties from parallel maps as string[]', () => {
      const actor = makeActor({
        system: {
          attributes: {
            physical: { Dexterity: 4, Strength: 3, Stamina: 2 },
          },
          abilities: {
            talents: { Brawl: 4 },
          },
          attributeSpecialties: { Dexterity: "Fast Draw" },
          abilitySpecialties: { Brawl: "Grappling" },
        },
      });
      const snapshot = CombatSnapshot.from(actor);

      expect(snapshot.system.specialties).toBeDefined();
      expect(snapshot.system.specialties.dexterity).toEqual(["Fast Draw"]);
      expect(snapshot.system.specialties.brawl).toEqual(["Grappling"]);
      expect(snapshot.system.specialties.strength).toBeUndefined();
    });

    it('includes specialties from legacy-nested { value, specialty } format as single-item arrays', () => {
      const actor = makeActor({
        system: {
          attributes: {
            physical: {
              Dexterity: { value: 4, specialty: "Fast Draw" },
              Strength: { value: 3, specialty: "" },
              Stamina: { value: 2, specialty: "" },
            },
          },
          abilities: {
            skills: {
              Melee: { value: 5, specialty: "Swords" },
            },
          },
        },
      });
      const snapshot = CombatSnapshot.from(actor);

      expect(snapshot.system.specialties.dexterity).toEqual(["Fast Draw"]);
      expect(snapshot.system.specialties.melee).toEqual(["Swords"]);
      // Flattened values should still be numbers
      expect(snapshot.system.attributes.dexterity).toBe(4);
      expect(snapshot.system.abilities.melee).toBe(5);
    });

    it('includes specialties from canonical { value, specialties: [] } format', () => {
      const actor = makeActor({
        system: {
          attributes: {
            physical: {
              Dexterity: { value: 5, specialties: ["Fast Draw", "Parkour"] },
              Strength: { value: 3, specialties: [] },
            },
          },
          abilities: {
            skills: {
              "Martial Arts": { value: 4, specialties: ["Aikido", "Kung Fu"] },
            },
          },
        },
      });
      const snapshot = CombatSnapshot.from(actor);

      expect(snapshot.system.specialties.dexterity).toEqual(["Fast Draw", "Parkour"]);
      expect(snapshot.system.specialties["martial arts"]).toEqual(["Aikido", "Kung Fu"]);
      expect(snapshot.system.specialties.strength).toBeUndefined();
      expect(snapshot.system.attributes.dexterity).toBe(5);
      expect(snapshot.system.abilities["martial arts"]).toBe(4);
    });

    it('includes specialties from secondary abilities (canonical array shape)', () => {
      const actor = makeActor({
        system: {
          secondaryAbilities: {
            skills: [{ name: "Fencing", value: 4, specialties: ["Foil", "Sabre"] }],
            talents: [],
            knowledges: [],
          },
        },
      });
      const snapshot = CombatSnapshot.from(actor);

      expect(snapshot.system.specialties.fencing).toEqual(["Foil", "Sabre"]);
      expect(snapshot.system.abilities.fencing).toBe(4);
    });

    it('includes specialties from secondary abilities (legacy single-string shape)', () => {
      const actor = makeActor({
        system: {
          secondaryAbilities: {
            skills: [{ name: "Fencing", value: 4, specialty: "Foil" }],
            talents: [],
            knowledges: [],
          },
        },
      });
      const snapshot = CombatSnapshot.from(actor);

      expect(snapshot.system.specialties.fencing).toEqual(["Foil"]);
      expect(snapshot.system.abilities.fencing).toBe(4);
    });

    it('flattens nested category format to plain numeric values', () => {
      const actor = makeActor({
        system: {
          attributes: {
            physical: {
              Strength: { value: 3, specialties: [] },
              Dexterity: { value: 4, specialties: ["Fast Draw"] },
              Stamina: { value: 2, specialties: [] },
            },
            social: {
              Charisma: { value: 2, specialties: [] },
              Manipulation: { value: 1, specialties: [] },
              Appearance: { value: 1, specialties: [] },
            },
            mental: {
              Perception: { value: 3, specialties: [] },
              Intelligence: { value: 2, specialties: [] },
              Wits: { value: 2, specialties: [] },
            },
          },
        },
      });
      const snapshot = CombatSnapshot.from(actor);

      expect(snapshot.system.attributes.strength).toBe(3);
      expect(snapshot.system.attributes.dexterity).toBe(4);
      expect(snapshot.system.attributes.stamina).toBe(2);
      expect(snapshot.system.attributes.charisma).toBe(2);
      expect(snapshot.system.attributes.perception).toBe(3);
    });
  });
});
