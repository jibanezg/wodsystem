/**
 * Rulings 2026-12-02 (2): Willpower ignores wound penalties in combat too; untrained Firearms +1.
 * Attack rolls go through resolveRound with the real effect pipeline (wound + effects providers).
 */
import { WodCombatManager } from '../../module/combat/wod-combat-manager.js';
import { WodCombatActionRegistry } from '../../module/combat/wod-combat-action-registry.js';
import { registerActions } from '../../module/combat/actions/register-actions.js';
import { CombatSnapshot } from '../../module/combat/combat-snapshot.js';
import { AttackRangedAction } from '../../module/combat/actions/attack-ranged-action.js';
import { WodDicePool as RealDicePool } from '../../module/dice/wod-dice-pool.js';
import { EffectRegistry } from '../../module/effects/effect-registry.js';
import { WoundPenaltyProvider } from '../../module/effects/wound-penalty-provider.js';
import { WodActiveEffectProvider } from '../../module/effects/wod-active-effect-provider.js';

vi.mock('../../module/settings/wod-settings.js', () => ({
  WodSettings: {
    get swiftMode() { return false; },
    get cinematicDamage() { return false; },
    get defenseTimeout() { return 30; },
    get reverseDeclarationOrder() { return false; },
  },
}));

class SevensRoll {
  constructor(formula) { this.n = parseInt(formula, 10); }
  async evaluate() { this.dice = [{ results: Array.from({ length: this.n }, () => ({ result: 7 })) }]; return this; }
  get total() { return this.n * 7; }
}

function makeActor({ id = "a", penalty = 0, firearms = 2, wp = 5 } = {}) {
  const flags = { wodsystem: {} };
  const actor = {
    id, name: id.toUpperCase(), type: "Mortal",
    system: {
      attributes: { strength: 2, dexterity: 3, stamina: 3, wits: 2, perception: 3 },
      abilities: { brawl: 2, melee: 1, firearms, athletics: 1 },
      spheres: {}, arete: 0, combat: {},
      miscellaneous: {
        health: { maximum: 7, levels: [], derived: { currentPenalty: penalty, totalDamage: 0, isIncapacitated: false, isDead: false } },
        willpower: { permanent: 5, temporary: wp },
      },
    },
    items: [], effects: [],
    testUserPermission: () => true,
    getFlag: vi.fn((scope, key) => flags[scope]?.[key] ?? null),
    setFlag: vi.fn(async (scope, key, value) => { flags[scope] ??= {}; flags[scope][key] = value; }),
    unsetFlag: vi.fn(async (scope, key) => { delete flags[scope]?.[key]; }),
  };
  actor.update = vi.fn(async (data) => {
    for (const [k, v] of Object.entries(data)) foundry.utils.setProperty?.(actor, k, v) ?? (actor.system.miscellaneous.willpower.temporary = v);
  });
  return actor;
}
const makeCombatant = (actor, init) => ({ id: `cbt-${actor.id}`, actor, name: actor.name, initiative: init, flags: { wodsystem: {} },
  getFlag: () => null, setFlag: async () => {}, unsetFlag: async () => {} });
function makeCombat(combatants) {
  const cMap = new Map(combatants.map(c => [c.id, c]));
  return { id: "combat-1", round: 2, started: true,
    combatants: { get: (id) => cMap.get(id), find: (fn) => combatants.find(fn), forEach: (fn) => combatants.forEach(fn), some: (fn) => combatants.some(fn) },
    getFlag: () => null, setFlag: async () => {}, unsetFlag: async () => {}, system: {} };
}

let savedDicePool;
beforeEach(() => {
  savedDicePool = global.WodDicePool;
  global.WodDicePool = RealDicePool;
  global.Roll = SevensRoll;
  const registry = new EffectRegistry();
  registry.register(new WoundPenaltyProvider());
  registry.register(new WodActiveEffectProvider());
  const actions = new WodCombatActionRegistry();
  registerActions(actions);
  game.wod = { effects: registry, actions, combat: WodCombatManager,
    coreEffectsManager: { enableCoreEffect: vi.fn(), disableCoreEffect: vi.fn(), isCoreEffectEnabled: () => false } };
});
afterEach(() => { global.WodDicePool = savedDicePool; });

describe("Willpower ignores wound penalties in combat (M20)", () => {
  async function attackWhileHurt(spendWillpower) {
    const hurt = makeActor({ id: "h", penalty: -2 });
    const foe = makeActor({ id: "f" });
    const cH = makeCombatant(hurt, 9);
    const combat = makeCombat([cH, makeCombatant(foe, 1)]);
    game.combat = combat;
    if (spendWillpower) expect((await WodCombatManager.setIgnoreWounds(hurt, true, combat)).ok).toBe(true);
    await WodCombatManager.queueAction(cH, { actionId: "attack-cqc", target: foe });
    const { resolutions } = await WodCombatManager.resolveRound(combat);
    return { hurt, attack: resolutions[0].attackRoll };
  }

  it("without Willpower the wound penalty applies", async () => {
    expect((await attackWhileHurt(false)).attack.finalPool).toBe(3); // Dex 3 + Brawl 2 − 2
  });

  it("1 Willpower: no wound penalty this round, and the point is spent", async () => {
    const { hurt, attack } = await attackWhileHurt(true);
    expect(attack.finalPool).toBe(5);
    expect(hurt.system.miscellaneous.willpower.temporary).toBe(4);
  });

  it("taking it back before resolution refunds the point; it lapses next round", async () => {
    const actor = makeActor({ id: "x", penalty: -1 });
    const combat = makeCombat([makeCombatant(actor, 5)]);
    game.combat = combat;
    await WodCombatManager.setIgnoreWounds(actor, true, combat);
    expect(CombatSnapshot.from(actor).woundsIgnored).toBe(true);
    await WodCombatManager.setIgnoreWounds(actor, false, combat);
    expect(actor.system.miscellaneous.willpower.temporary).toBe(5);
    await WodCombatManager.setIgnoreWounds(actor, true, combat);
    combat.round = 3;
    expect(CombatSnapshot.from(actor).woundsIgnored).toBe(false);
  });

  it("no Willpower left: refused", async () => {
    const actor = makeActor({ id: "y", penalty: -1, wp: 0 });
    const combat = makeCombat([makeCombatant(actor, 5)]);
    game.combat = combat;
    expect((await WodCombatManager.setIgnoreWounds(actor, true, combat)).ok).toBe(false);
  });
});

describe("Untrained Firearms: +1 difficulty (thrown weapons use Athletics, a Talent: no penalty)", () => {
  const gun = { type: "weapon", name: "Pistol", system: { equipped: true, weapon_category: "ranged-gun", difficulty: 6, clip: "-", damage: "4/L" } };
  const knife = { type: "weapon", name: "Throwing knife", system: { equipped: true, weapon_category: "ranged-thrown", difficulty: 6, damage: "1/L" } };
  const ctxFor = (actor, weapon) => { actor.items = [weapon]; return AttackRangedAction.buildAttackContext(CombatSnapshot.from(actor), {}); };

  it("no Firearms dots: 7 instead of 6", () => {
    expect(ctxFor(makeActor({ firearms: 0 }), gun).difficulty).toBe(7);
    expect(ctxFor(makeActor({ firearms: 1 }), gun).difficulty).toBe(6);
  });

  it("thrown weapons: no untrained penalty", () => {
    const a = makeActor({ firearms: 0 });
    a.system.abilities.athletics = 0;
    expect(ctxFor(a, knife).difficulty).toBe(6);
  });
});
