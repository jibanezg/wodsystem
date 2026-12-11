/**
 * When combat conditions come off (ConditionLifecycle) and the re-application bug.
 *  - Stunned lasts through the character's NEXT turn (expires when that turn ends in a later round),
 *    however the turn is advanced; never in the round it was applied.
 *  - Healing the wounds that caused the stun lifts it.
 *  - Removing a condition must not block it from being applied again.
 */
import {
  ConditionLifecycle, shouldExpireTurnCondition, stunStillStands,
} from '../../../module/combat/condition-lifecycle.js';
import { CombatConditionApplicator } from '../../../module/combat/domain/combat-condition-applicator.js';
import { CoreEffectsManager } from '../../../module/services/core-effects-manager.js';

const stunEffect = (startRound) => ({
  disabled: false,
  duration: { startRound },
  flags: { wodsystem: { conditionId: "stunned", coreEffectId: "stunned", autoRemove: "nextTurn" } },
});

function makeActor({ effects = [], marked = 0, stunInfo = null } = {}) {
  const flags = { wodsystem: { stunInfo } };
  return {
    id: "a1", name: "Victim",
    effects,
    system: { miscellaneous: { health: { levels: Array.from({ length: 7 }, (_, i) => ({ marked: i < marked })) } } },
    getFlag: vi.fn((scope, key) => flags[scope]?.[key] ?? null),
    setFlag: vi.fn(async (scope, key, v) => { flags[scope][key] = v; }),
    unsetFlag: vi.fn(async (scope, key) => { delete flags[scope][key]; }),
    update: vi.fn(async () => {}),
  };
}

let manager;
beforeEach(() => {
  manager = {
    isCoreEffectEnabled: vi.fn(() => false),
    enableCoreEffect: vi.fn(async () => {}),
    disableCoreEffect: vi.fn(async () => {}),
    clearCoreEffectSources: vi.fn(async () => {}),
    dropCoreEffectSource: vi.fn(async () => {}),
  };
  game.wod = { ...(game.wod ?? {}), coreEffectsManager: manager };
  game.users = { activeGM: { isSelf: true } };
});

describe("Stunned expires at the end of the character's NEXT turn", () => {
  it("never in the round it was applied; at their turn end in a later round", () => {
    expect(shouldExpireTurnCondition(stunEffect(2), 2)).toBe(false);
    expect(shouldExpireTurnCondition(stunEffect(2), 3)).toBe(true);
    expect(shouldExpireTurnCondition({ ...stunEffect(2), flags: { wodsystem: { autoRemove: "gmManual" } } }, 9)).toBe(false);
  });

  it("works whatever advances the turn (tracker, palette, GM) — driven by the combat update", async () => {
    const victim = makeActor({ effects: [stunEffect(1)] });
    const combat = {
      id: "c1", started: true, round: 1, turn: 0,
      current: { round: 1, turn: 0, combatantId: "victim" },
      combatants: new Map([["victim", { id: "victim", actor: victim }], ["other", { id: "other", actor: makeActor() }]]),
    };
    // Round 1: stunned during resolution; the victim's turn ends in round 1 → still stunned
    Hooks.callAll?.("combatStart", combat);
    await ConditionLifecycle.onTurnChange(combat, {}); // no turn change: ignored
    combat.turn = 1; combat.current = { round: 1, turn: 1, combatantId: "other" };
    // seed: the last known turn was the victim's in round 1
    await ConditionLifecycle.onTurnChange({ ...combat, current: { round: 1, turn: 0, combatantId: "victim" } }, { turn: 0 });
    await ConditionLifecycle.onTurnChange(combat, { turn: 1 });
    expect(manager.clearCoreEffectSources).not.toHaveBeenCalled();

    // Round 2: the victim's turn comes and goes → stun ends
    combat.round = 2; combat.turn = 0; combat.current = { round: 2, turn: 0, combatantId: "victim" };
    await ConditionLifecycle.onTurnChange(combat, { round: 2, turn: 0 });
    combat.turn = 1; combat.current = { round: 2, turn: 1, combatantId: "other" };
    await ConditionLifecycle.onTurnChange(combat, { turn: 1 });
    expect(manager.clearCoreEffectSources).toHaveBeenCalledWith(victim, "stunned");
  });
});

describe("Healing the wounds that caused the stun lifts it", () => {
  it("the stun stands only while the blow's damage still reaches Stamina", () => {
    const info = { damageBefore: 1, threshold: 3 };
    expect(stunStillStands(info, 4)).toBe(true);
    expect(stunStillStands(info, 3)).toBe(false);
    expect(stunStillStands(null, 2)).toBe(true);  // no record (old stun / maneuver): stands while hurt
    expect(stunStillStands(null, 0)).toBe(false); // ...but not once every wound is cleared
  });

  it("removes the stun when health levels are cleared on the sheet", async () => {
    const healed = makeActor({ effects: [stunEffect(1)], marked: 2, stunInfo: { damageBefore: 1, threshold: 3 } });
    expect(await ConditionLifecycle.checkStunAfterHealthChange(healed)).toBe(true);
    expect(manager.clearCoreEffectSources).toHaveBeenCalledWith(healed, "stunned");

    const stillHurt = makeActor({ effects: [stunEffect(1)], marked: 4, stunInfo: { damageBefore: 1, threshold: 3 } });
    expect(await ConditionLifecycle.checkStunAfterHealthChange(stillHurt)).toBe(false);
  });

  it("a stunning blow records what caused it", async () => {
    const actor = makeActor();
    await CombatConditionApplicator.applyFromResult(actor, null, {
      wasStunned: true, damageApplied: 3, stunThreshold: 3, newHealthState: { derived: { totalDamage: 4 } },
    });
    expect(actor.setFlag).toHaveBeenCalledWith("wodsystem", "stunInfo", { damageBefore: 1, threshold: 3 });
  });
});

describe("A removed condition can be applied again", () => {
  it("removal clears all sources (no lingering top-priority disable)", async () => {
    await CombatConditionApplicator.remove(makeActor(), "stunned");
    expect(manager.clearCoreEffectSources).toHaveBeenCalled();
    expect(manager.disableCoreEffect).not.toHaveBeenCalledWith(expect.anything(), "stunned", "removal", 999);
  });

  it("applying drops a stale 'removal' disable left by older versions", async () => {
    const actor = makeActor();
    await CombatConditionApplicator.apply(actor, "stunned", { sourceId: "damage" });
    expect(manager.dropCoreEffectSource).toHaveBeenCalledWith(actor, "stunned", "removal");
    expect(manager.enableCoreEffect).toHaveBeenCalledWith(actor, "stunned", "damage", null);
  });

  it("CoreEffectsManager deletes the sources with Foundry's '-=' (setFlag merges and never deleted)", async () => {
    const actor = makeActor();
    actor.getFlag = vi.fn(() => ({ stunned: { removal: { mode: "disable", priority: 999 } } }));
    const fake = { _removeCoreEffect: vi.fn(async () => {}), _getCoreEffectSources: (a) => a.getFlag() };
    await CoreEffectsManager.prototype.clearCoreEffectSources.call(fake, actor, "stunned");
    expect(actor.update).toHaveBeenCalledWith({ "flags.wodsystem.coreEffectSources.-=stunned": null });
    expect(fake._removeCoreEffect).toHaveBeenCalledWith(actor, "stunned");
    await CoreEffectsManager.prototype.dropCoreEffectSource.call(fake, actor, "stunned", "removal");
    expect(actor.update).toHaveBeenCalledWith({ "flags.wodsystem.coreEffectSources.stunned.-=removal": null });
  });
});

describe("Clear wounds on the sheet lifts a stun", () => {
  it("a stun with no record of its blow is lifted once no damage is left", async () => {
    const actor = makeActor({ effects: [stunEffect(2)], marked: 0, stunInfo: null });
    expect(await ConditionLifecycle.checkStunAfterHealthChange(actor)).toBe(true);
    expect(manager.clearCoreEffectSources).toHaveBeenCalledWith(actor, "stunned");
  });
});
