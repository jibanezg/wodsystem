/**
 * Follow the turn: when the turn changes in an encounter, each screen pans to the token whose turn it is,
 * and whoever plays that character gets it selected (players: their own characters; the GM: characters no
 * player owns — the same rule as the action palette). Players never pan to a token they can't see.
 * A per-user setting (Follow the turn) switches it off.
 */
import { WodSettings } from "../../settings/wod-settings.js";

export class TurnFocus {
  static registerHooks() {
    Hooks.on("combatStart", (combat) => { TurnFocus.focus(combat); });
    Hooks.on("updateCombat", (combat, changes) => {
      if (!changes || !("turn" in changes || "round" in changes)) return;
      TurnFocus.focus(combat);
    });
  }

  /**
   * What this user's screen does for the combatant whose turn it is.
   * @param {{ hidden?: boolean, hasPlayerOwner?: boolean, isOwner?: boolean }} combatant
   * @param {{ isGM?: boolean }} user
   * @param {{ tokenVisible?: boolean }} [opts] — can this user see the token on the map
   * @returns {{ pan: boolean, select: boolean }}
   */
  static plan(combatant, user, { tokenVisible = true } = {}) {
    if (!combatant) return { pan: false, select: false };
    const isGM = !!user?.isGM;
    const pan = isGM || (!combatant.hidden && !!tokenVisible);
    const select = isGM ? !combatant.hasPlayerOwner : !!combatant.isOwner;
    return { pan, select: pan && select };
  }

  static async focus(combat) {
    try {
      if (!WodSettings.followTurn) return;
      if (!combat?.started || combat.id !== game.combat?.id) return;
      const combatant = combat.combatant;
      const token = combatant?.token?.object;
      // only on the scene the user is looking at
      if (!token || combatant.sceneId && combatant.sceneId !== canvas?.scene?.id) return;
      const { pan, select } = TurnFocus.plan(combatant, game.user, { tokenVisible: token.visible !== false });
      if (pan) await canvas.animatePan({ x: token.center.x, y: token.center.y, duration: 300 });
      if (select) token.control({ releaseOthers: true });
    } catch (err) {
      console.warn("WoD | follow the turn", err);
    }
  }
}
