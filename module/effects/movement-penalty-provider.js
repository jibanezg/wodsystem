import { IEffectProvider } from "./i-effect-provider.js";
import { CombatSnapshot } from "../combat/combat-snapshot.js";

/**
 * MovementPenaltyProvider — M20: moving more than half your running distance in a turn costs
 * one die per yard beyond half, on every action that turn (attack, dodge/block/parry, casting,
 * escaping a grapple...). Soak, damage and Willpower rolls aren't actions and aren't affected.
 *
 * Reads the distance from the combat snapshot (CombatSnapshot.movement); for a live actor it
 * takes a snapshot itself. Only during a started combat.
 */
const NOT_ACTIONS = new Set(["soak", "damage", "willpower", "secondary-resistance", "grapple-resist"]);

export class MovementPenaltyProvider extends IEffectProvider {
  getModifiers(subject, rollContext = {}) {
    if (NOT_ACTIONS.has(rollContext?.rollType)) return [];
    if (!globalThis.game?.combat?.started || !subject) return [];
    const movement = subject.movement
      ?? (typeof subject.getFlag === "function" ? CombatSnapshot.from(subject).movement : null);
    const dice = movement?.penaltyDice ?? 0;
    if (dice <= 0) return [];
    return [{
      source: "Movement",
      label: game.i18n.format("WODSYSTEM.Combat.Movement.Penalty", { yards: Math.round(movement.yards) }),
      value: -dice,
      type: "dice",
    }];
  }
}
