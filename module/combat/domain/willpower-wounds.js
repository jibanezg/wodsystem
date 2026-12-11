/**
 * M20: spending a Willpower point lets a character ignore wound penalties for a turn.
 * In combat that turn is the round: the flag records which combat and round it was paid for,
 * so it lapses by itself when the next round starts.
 */
export const IGNORE_WOUNDS_FLAG = "ignoreWounds";

/** Is this actor ignoring wound penalties this round? (live actor or anything carrying its flags) */
export function woundsIgnoredThisRound(actor, combat = globalThis.game?.combat) {
  const flag = actor?.getFlag?.("wodsystem", IGNORE_WOUNDS_FLAG) ?? actor?.flags?.wodsystem?.[IGNORE_WOUNDS_FLAG];
  if (!flag || !combat?.started) return false;
  return flag.combatId === combat.id && flag.round === combat.round;
}
