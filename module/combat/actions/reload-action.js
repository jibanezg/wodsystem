import { equippedRangedWeapon } from "../domain/ranged-weapon.js";
import { weaponOptions } from "../domain/weapon-profiles.js";
import { canReloadNow } from "../../items/ammunition.js";

/**
 * Reload — M20: a clip (or a primed speed-loader) goes in as one action. Refills the
 * equipped weapon's AMMO to its CLP capacity, spending a spare clip when SPARE is tracked.
 * No roll under normal circumstances (Firearms 1+).
 */
export const ReloadAction = {
  label: "WODSYSTEM.Combat.Action.Reload",
  isAbortReaction: false,
  group: "other",
  groupOrder: 40,
  groupLabel: "Other",

  /** Valid when some equipped ranged weapon / profile uses a clip, isn't full, and has a spare. */
  canReload(snapshot) {
    return weaponOptions(snapshot?.items ?? [], "ranged").some(o => canReloadNow(o.system, snapshot?.items ?? []));
  },

  /** Reloads the weapon / profile chosen on the palette (context.weaponKey). */
  buildContext(snapshot, context = {}) {
    const weapon = equippedRangedWeapon(snapshot?.items ?? [], context.weaponKey ?? null);
    return { ...context, actionId: "reload", weaponId: weapon?._id ?? weapon?.id ?? null,
      weaponKey: weapon?.key ?? null, weaponName: weapon?.name ?? null };
  },

  async execute(combatant, context = {}) {
    const ctx = ReloadAction.buildContext(combatant.snapshot ?? combatant, context);
    return game.wod.combat.resolveAction(combatant, ctx);
  },
};
