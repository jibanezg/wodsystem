import { equippedRangedWeapon, refillClip } from "../domain/ranged-weapon.js";
import { weaponOptions } from "../domain/weapon-profiles.js";

/**
 * Refill clip — M20 Reloading: "Reloading a spent clip or speed-loader with fresh bullets
 * requires a Dexterity + Firearms roll (difficulty 6) and an entire turn."
 * Takes the whole turn (no other action or defense). On a success, one empty clip
 * (or speed-loader) of the chosen gun is full again: SPARE +1, EMPTY −1.
 */
export const RefillClipAction = {
  label: "WODSYSTEM.Combat.Action.RefillClip",
  isAbortReaction: false,
  group: "other",
  groupOrder: 41,
  groupLabel: "Other",

  canRefill(snapshot) {
    return weaponOptions(snapshot?.items ?? [], "ranged").some(o => !("error" in refillClip(o.system)));
  },

  buildContext(snapshot, context = {}) {
    const weapon = equippedRangedWeapon(snapshot?.items ?? [], context.weaponKey ?? null);
    const dex = snapshot?.system?.attributes?.dexterity ?? 0;
    const firearms = snapshot?.system?.abilities?.firearms ?? 0;
    return { ...context, actionId: "refill-clip", weaponId: weapon?._id ?? weapon?.id ?? null,
      weaponKey: weapon?.key ?? null, weaponName: weapon?.name ?? null,
      pool: dex + firearms, difficulty: 6, attackType: "none" };
  },

  async execute(combatant, context = {}) {
    const ctx = RefillClipAction.buildContext(combatant.snapshot ?? combatant, context);
    return game.wod.combat.resolveAction(combatant, ctx);
  },
};
