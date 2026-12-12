import { AttackMeleeAction } from '../../../module/combat/actions/attack-melee-action.js';
import { AttackCqcAction } from '../../../module/combat/actions/attack-cqc-action.js';
import { AttackRangedAction } from '../../../module/combat/actions/attack-ranged-action.js';
import { DefenseAction } from '../../../module/combat/actions/defense-action.js';
import { CastEffectAction } from '../../../module/combat/actions/cast-effect-action.js';
import { movementRates, movementBand } from '../../../module/combat/domain/movement-rates.js';
import { PassAction } from '../../../module/combat/actions/pass-action.js';
import { WodCombatActionRegistry } from '../../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../../module/combat/actions/register-actions.js';
import { ManeuverRegistry, registerManeuvers } from '../../../module/combat/domain/maneuver-registry.js';

function makeSnapshot(overrides = {}) {
  return {
    system: {
      attributes: {
        dexterity: 3, strength: 2, stamina: 2, willpower: 5, wits: 3,
        rage: 4,
        ...overrides.attributes,
      },
      abilities: {
        melee: 3, brawl: 2, firearms: 2, athletics: 2, medicine: 0,
        ...overrides.abilities,
      },
      arete: overrides.arete ?? 0,
      spheres: overrides.spheres ?? {},
    },
    items: overrides.items ?? [],
    capabilities: {
      aretePool: overrides.arete ?? 0,
      canCountermagick: (overrides.arete ?? 0) > 0,
      ...overrides.capabilities,
    },
  };
}

function meleeWeapon(opts = {}) {
  return {
    name: opts.name ?? "Sword",
    type: "weapon",
    system: {
      equipped: true,
      weapon_category: "melee-blade",
      damage_rating: opts.damage_rating ?? 4,
      damage_type: opts.damage_type ?? "L",
    },
  };
}

function rangedWeapon(opts = {}) {
  return {
    name: opts.name ?? "Pistol",
    type: "weapon",
    system: {
      equipped: true,
      weapon_category: "ranged-gun",
      damage_rating: opts.damage_rating ?? 5,
      damage_type: opts.damage_type ?? "L",
      blast_area: opts.blast_area ?? 0,
      blast_power: opts.blast_power ?? 0,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  game.wod.combat = { resolveAction: vi.fn(async () => ({ resolved: true })) };
});

describe('Action Handlers', () => {

  // --- Registry ---

  describe('registerActions()', () => {
    it('registers 7 actions (pass removed — End Turn auto-queues; move replaced by token dragging; reload + refill clip added)', () => {
      const registry = new WodCombatActionRegistry();
      registerActions(registry);
      expect(registry.size).toBe(7);

      const all = registry.getAll();
      expect(all).toHaveLength(7);
      for (const entry of all) {
        expect(entry.id).toBeDefined();
        expect(typeof registry.get(entry.id).execute).toBe("function");
      }

      // Verify defense is unified
      expect(registry.has("defense")).toBe(true);
      expect(registry.has("dodge")).toBe(false);
      expect(registry.has("block")).toBe(false);
      expect(registry.has("parry")).toBe(false);
    });
  });

  // --- Attack Melee ---

  describe('AttackMeleeAction', () => {
    it('builds pool = Dex + Melee', () => {
      const ctx = AttackMeleeAction.buildAttackContext(makeSnapshot());
      expect(ctx.pool).toBe(6); // Dex 3 + Melee 3
      expect(ctx.difficulty).toBe(6);
      expect(ctx.attackType).toBe("melee");
    });

    it('includes weapon bonus and damage type', () => {
      const ctx = AttackMeleeAction.buildAttackContext(makeSnapshot({
        items: [meleeWeapon({ damage_rating: 5, damage_type: "L" })],
      }));
      expect(ctx.weaponBonus).toBe(7); // M20: melee damage = Strength (2) + weapon (5)
      expect(ctx.damageType).toBe("L");
    });

    it('execute delegates to game.wod.combat.resolveAction', async () => {
      const combatant = { snapshot: makeSnapshot({ items: [meleeWeapon()] }) };
      await AttackMeleeAction.execute(combatant);
      expect(game.wod.combat.resolveAction).toHaveBeenCalledWith(
        combatant, expect.objectContaining({ actionId: "attack-melee" })
      );
    });
  });

  // --- Attack CQC ---

  describe('AttackCqcAction', () => {
    it('builds pool = Dex + Brawl', () => {
      const ctx = AttackCqcAction.buildAttackContext(makeSnapshot());
      expect(ctx.pool).toBe(5); // Dex 3 + Brawl 2
      expect(ctx.damageBase).toBe(2); // Strength
      expect(ctx.damageType).toBe("B");
    });

    it('preserves grapple actionType from context', () => {
      const ctx = AttackCqcAction.buildAttackContext(makeSnapshot(), { actionType: "grapple" });
      expect(ctx.actionType).toBe("grapple");
    });
  });

  // --- Attack Ranged ---

  describe('AttackRangedAction', () => {
    it('builds pool = Dex + Firearms', () => {
      const ctx = AttackRangedAction.buildAttackContext(makeSnapshot({ items: [rangedWeapon()] }));
      expect(ctx.pool).toBe(5); // Dex 3 + Firearms 2
      expect(ctx.attackType).toBe("ranged");
    });

    it('autofire: +10 pool, +2 difficulty', () => {
      const ctx = AttackRangedAction.buildAttackContext(
        makeSnapshot({ items: [rangedWeapon()] }),
        { fireMode: "autofire" }
      );
      expect(ctx.pool).toBe(15); // 5 + 10
      expect(ctx.difficulty).toBe(8); // 6 + 2
    });

    it('burst: +3 pool, +1 difficulty', () => {
      const ctx = AttackRangedAction.buildAttackContext(
        makeSnapshot({ items: [rangedWeapon()] }),
        { fireMode: "burst" }
      );
      expect(ctx.pool).toBe(8); // 5 + 3
      expect(ctx.difficulty).toBe(7); // 6 + 1
    });

    it('aiming bonus adds to pool', () => {
      const ctx = AttackRangedAction.buildAttackContext(
        makeSnapshot({ items: [rangedWeapon()] }),
        { aimingBonus: 2 }
      );
      expect(ctx.pool).toBe(7); // 5 + 2
    });

    it('cover modifier increases difficulty', () => {
      const ctx = AttackRangedAction.buildAttackContext(
        makeSnapshot({ items: [rangedWeapon()] }),
        { coverModifier: 2 }
      );
      expect(ctx.difficulty).toBe(8); // 6 + 2
    });

    it('detects AoE weapon', () => {
      const ctx = AttackRangedAction.buildAttackContext(makeSnapshot({
        items: [rangedWeapon({ blast_area: 3, blast_power: 8 })],
      }));
      expect(ctx.isAoE).toBe(true);
      expect(ctx.blastArea).toBe(3);
      expect(ctx.blastPower).toBe(8);
    });

    it('non-AoE weapon', () => {
      const ctx = AttackRangedAction.buildAttackContext(makeSnapshot({ items: [rangedWeapon()] }));
      expect(ctx.isAoE).toBe(false);
    });
  });

  // --- Defense (STORY-077: Unified) ---

  describe('DefenseAction', () => {
    it('isAbortReaction = true', () => {
      expect(DefenseAction.isAbortReaction).toBe(true);
    });

    it('buildDefenseContext falls back to dodge when no registry', () => {
      const ctx = DefenseAction.buildDefenseContext(makeSnapshot());
      expect(ctx.actionId).toBe("defense");
      expect(ctx.defenseType).toBe("dodge");
      expect(ctx.pool).toBe(5); // Dex 3 + Athletics 2
    });

    it('buildDefenseContext uses maneuverId from context when registry available', () => {
      const maneuverRegistry = new ManeuverRegistry();
      registerManeuvers(maneuverRegistry);
      game.wod.maneuvers = maneuverRegistry;

      const ctx = DefenseAction.buildDefenseContext(makeSnapshot(), { maneuverId: "block" });
      expect(ctx.defenseType).toBe("block");
      expect(ctx.pool).toBe(5); // Dex 3 + Brawl 2

      delete game.wod.maneuvers;
    });

    it('buildDefenseContext uses maneuverId, ignores actionId for maneuver lookup', () => {
      const maneuverRegistry = new ManeuverRegistry();
      registerManeuvers(maneuverRegistry);
      game.wod.maneuvers = maneuverRegistry;

      // actionId is "defense" (the action), maneuverId is "parry" (the maneuver)
      const ctx = DefenseAction.buildDefenseContext(makeSnapshot(), { actionId: "defense", maneuverId: "parry" });
      expect(ctx.defenseType).toBe("parry");
      expect(ctx.pool).toBe(6); // Dex 3 + Melee 3
      expect(ctx.maneuverId).toBe("parry");

      delete game.wod.maneuvers;
    });

    it('buildDefenseContext defaults to dodge when maneuverId absent', () => {
      const maneuverRegistry = new ManeuverRegistry();
      registerManeuvers(maneuverRegistry);
      game.wod.maneuvers = maneuverRegistry;

      // No maneuverId — should default to dodge, NOT use actionId
      const ctx = DefenseAction.buildDefenseContext(makeSnapshot(), { actionId: "defense" });
      expect(ctx.defenseType).toBe("dodge");
      expect(ctx.pool).toBe(5); // Dex 3 + Athletics 2

      delete game.wod.maneuvers;
    });

    it('buildDefenseContext propagates appliesEffect for cover maneuvers', () => {
      const maneuverRegistry = new ManeuverRegistry();
      registerManeuvers(maneuverRegistry);
      game.wod.maneuvers = maneuverRegistry;

      const ctx = DefenseAction.buildDefenseContext(makeSnapshot(), { maneuverId: "cover-partial" });
      expect(ctx.appliesEffect).toBe("coverPartial");
      expect(ctx.defenseType).toBe("cover");

      delete game.wod.maneuvers;
    });

    it('execute applies cover effect via coreEffectsManager', async () => {
      const maneuverRegistry = new ManeuverRegistry();
      registerManeuvers(maneuverRegistry);
      game.wod.maneuvers = maneuverRegistry;
      game.wod.coreEffectsManager = { enableCoreEffect: vi.fn(async () => {}) };

      const actor = { id: "a1", name: "Test" };
      const combatant = { actor, snapshot: makeSnapshot() };
      const result = await DefenseAction.execute(combatant, { maneuverId: "cover-lying-flat" });

      expect(result.applied).toBe(true);
      expect(result.effectId).toBe("coverLyingFlat");
      expect(result.defenseType).toBe("cover");
      expect(game.wod.coreEffectsManager.enableCoreEffect).toHaveBeenCalledWith(
        actor, "coverLyingFlat", "combat"
      );

      delete game.wod.maneuvers;
      delete game.wod.coreEffectsManager;
    });
  });

  // --- Defensive Maneuvers in ManeuverRegistry ---

  describe('Defensive Maneuvers (ManeuverRegistry)', () => {
    let maneuverRegistry;

    beforeEach(() => {
      maneuverRegistry = new ManeuverRegistry();
      registerManeuvers(maneuverRegistry);
    });

    it('registers 8 defensive maneuvers', () => {
      const available = maneuverRegistry.getAvailable("defense", makeSnapshot({ arete: 3 }));
      // dodge, block, desperate-defense, countermagick + 3 cover = 7
      // parry requires weapon so excluded without weapon
      expect(available.length).toBeGreaterThanOrEqual(7);
    });

    it('dodge: Dex + Athletics, diff 6', () => {
      const config = maneuverRegistry.compute("dodge", makeSnapshot());
      expect(config.pool).toBe(5); // 3 + 2
      expect(config.difficulty).toBe(6);
      expect(config.defenseType).toBe("dodge");
    });

    it('block: Dex + Brawl, diff 6', () => {
      const config = maneuverRegistry.compute("block", makeSnapshot());
      expect(config.pool).toBe(5); // 3 + 2
      expect(config.difficulty).toBe(6);
      expect(config.defenseType).toBe("block");
    });

    it('parry: Dex + Melee, diff 6, gated by weapon', () => {
      const config = maneuverRegistry.compute("parry", makeSnapshot());
      expect(config.pool).toBe(6); // 3 + 3
      expect(config.difficulty).toBe(6);
      expect(config.defenseType).toBe("parry");

      // Gate check: without weapon, parry not available
      const noWeapon = maneuverRegistry.getAvailable("defense", makeSnapshot());
      expect(noWeapon.some(d => d.id === "parry")).toBe(false);

      // With weapon, parry available
      const withWeapon = maneuverRegistry.getAvailable("defense", makeSnapshot({
        items: [{ type: "weapon", system: { weapon_category: "melee-blade", equipped: true } }],
      }));
      expect(withWeapon.some(d => d.id === "parry")).toBe(true);
    });

    it('desperate-defense: Dex + max(Athletics, Brawl)', () => {
      const config = maneuverRegistry.compute("desperate-defense", makeSnapshot({
        abilities: { athletics: 4, brawl: 2 },
      }));
      expect(config.pool).toBe(7); // 3 + max(4, 2)
      expect(config.isDesperateDefense).toBe(true);
    });

    it('countermagick: Arete, diff 7, gated by canCountermagick', () => {
      const config = maneuverRegistry.compute("countermagick", makeSnapshot({ arete: 4 }));
      expect(config.pool).toBe(4);
      expect(config.difficulty).toBe(7);

      // Gate: without arete, not available
      const noMagick = maneuverRegistry.getAvailable("defense", makeSnapshot({ arete: 0 }));
      expect(noMagick.some(d => d.id === "countermagick")).toBe(false);

      // With arete, available
      const withMagick = maneuverRegistry.getAvailable("defense", makeSnapshot({ arete: 3 }));
      expect(withMagick.some(d => d.id === "countermagick")).toBe(true);
    });

    it('cover maneuvers have appliesEffect', () => {
      const lyingFlat = maneuverRegistry.get("cover-lying-flat");
      const partial = maneuverRegistry.get("cover-partial");
      const headOnly = maneuverRegistry.get("cover-head-only");
      expect(lyingFlat.appliesEffect).toBe("coverLyingFlat");
      expect(partial.appliesEffect).toBe("coverPartial");
      expect(headOnly.appliesEffect).toBe("coverHeadOnly");
    });

    it('all defensive maneuvers have actionIds: ["defense"]', () => {
      const defManeuvers = ["dodge", "block", "parry", "desperate-defense", "countermagick",
        "cover-lying-flat", "cover-partial", "cover-head-only"];
      for (const id of defManeuvers) {
        const def = maneuverRegistry.get(id);
        expect(def).toBeDefined();
        expect(def.actionIds).toContain("defense");
        expect(def.group).toBe("defensive");
      }
    });
  });

  // --- Cast Effect ---

  describe('CastEffectAction', () => {
    it('builds pool = aretePool', () => {
      const ctx = CastEffectAction.buildContext(makeSnapshot({ arete: 3 }));
      expect(ctx.pool).toBe(3);
      expect(ctx.attackType).toBe("magick");
    });

    it('sets requiresGmInput: true (ADR-017)', () => {
      const ctx = CastEffectAction.buildContext(makeSnapshot({ arete: 3 }));
      expect(ctx.requiresGmInput).toBe(true);
      expect(ctx.requiresClassification).toBe(true);
      expect(ctx.interceptReason).toBeDefined();
    });
  });

  // --- Move ---

  // Movement is no longer an action (tokens are dragged) — the rates live in movement-rates.js
  describe('Movement rates (R02)', () => {
    it('computes walk/jog/run distances', () => {
      const r = movementRates({ dexterity: 3 });
      expect(r.walk).toBe(7);
      expect(r.jog).toBe(15); // 12 + 3
      expect(r.run).toBe(29); // 20 + 3*3
    });

    it('Injured or worse moves at half rate; incapacitated or pinned does not move', () => {
      const injured = movementRates({ dexterity: 3, healthLevels: [{ marked: true }, { marked: true }, { marked: true }] });
      expect([injured.walk, injured.jog, injured.run]).toEqual([3.5, 7.5, 14.5]);
      expect(movementRates({ dexterity: 3, healthLevels: [{ marked: true }, { marked: true }] }).run).toBe(29); // Hurt: full
      expect(movementRates({ dexterity: 3, incapacitated: true }).run).toBe(0);
    });

    it('paces by cumulative distance this round', () => {
      const r = movementRates({ dexterity: 3 });
      expect(movementBand(7, r)).toBe("walk");
      expect(movementBand(10, r)).toBe("jog");
      expect(movementBand(29, r)).toBe("run");
      expect(movementBand(30, r)).toBe("over");
    });
  });

  // --- Pass ---

  describe('PassAction', () => {
    it('builds minimal context', () => {
      const ctx = PassAction.buildContext(makeSnapshot());
      expect(ctx.actionId).toBe("pass");
    });

    it('execute delegates to resolveAction', async () => {
      const combatant = { snapshot: makeSnapshot() };
      await PassAction.execute(combatant);
      expect(game.wod.combat.resolveAction).toHaveBeenCalled();
    });
  });
});
