/**
 * GM Disguise in the Combat Tracker Dock module (STORY-14.4). The dock hands its portrait class to
 * game systems through the `combat-tracker-dock-init` hook (`CONFIG.combatTrackerDock.CombatantPortrait`);
 * this subclass makes a disguised ally's portrait behave exactly like a monster's for the players
 * it fools: monster picture and name, hostile border, no permission (so no health / resources, no
 * description, and hidden before its first turn when the dock hides monsters that way).
 */

function viewOfCombatant(combatant) {
  const token = combatant?.token;
  const view = globalThis.game?.wod?.disguise?.viewOf;
  return token && view ? view(token) : null;
}

export function makeDisguisePortrait(Base) {
  return class WodDisguisePortrait extends Base {
    get wodView() {
      return viewOfCombatant(this.combatant);
    }

    get img() {
      const v = this.wodView;
      return v?.disguised ? v.img : super.img;
    }

    /** The dock's own rule for monster names ("???" when names are hidden), with the monster's name. */
    get name() {
      const v = this.wodView;
      if (!v?.disguised) return super.name;
      return super.name === "???" ? "???" : v.name;
    }

    get hasPermission() {
      return this.wodView?.disguised ? false : super.hasPermission;
    }

    get firstTurnHidden() {
      return this.wodView?.disguised ? !this._hasTakenTurn : super.firstTurnHidden;
    }

    getDescription() {
      return this.wodView?.disguised ? null : super.getDescription();
    }

    getBorderColor(tokenDocument) {
      if (!this.wodView?.disguised || !tokenDocument) return super.getBorderColor(tokenDocument);
      const hostile = globalThis.CONST?.TOKEN_DISPOSITIONS?.HOSTILE ?? -1;
      return super.getBorderColor({ isOwner: false, disposition: hostile, actor: null });
    }
  };
}

/** Wrap the dock's portrait class once (idempotent). */
export function patchDock(config = globalThis.CONFIG?.combatTrackerDock) {
  const Base = config?.CombatantPortrait;
  if (!Base || Base.wodDisguise) return false;
  const Patched = makeDisguisePortrait(Base);
  Patched.wodDisguise = true;
  config.CombatantPortrait = Patched;
  return true;
}

/**
 * Install: on the dock's init hook, now if the dock is already set up (the system's init awaits
 * before registering, so the dock may have gone first), and at ready. The dock builds its
 * portraits after ready, so any of the three is in time.
 */
export function registerDockHooks() {
  Hooks.on("combat-tracker-dock-init", (config) => patchDock(config));
  Hooks.once("ready", () => patchDock());
  patchDock();
}

/** Redraw the dock's portraits after a switch / look change. */
export function refreshDock() {
  globalThis.ui?.combatDock?.updateCombatants?.();
}
