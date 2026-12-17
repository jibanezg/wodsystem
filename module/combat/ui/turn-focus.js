/**
 * Follow the turn: when the turn changes in an encounter (and when the map loads — login, reload, scene
 * change — during one), each screen pans to the token whose turn it is,
 * and it gets selected for whoever plays it and for the GM (whose action palette follows the selection).
 * Players never pan to a token they can't see.
 * A per-user setting (Follow the turn) switches it off.
 */
import { WodSettings } from "../../settings/wod-settings.js";

export class TurnFocus {
  static registerHooks() {
    Hooks.on("combatStart", (combat) => { TurnFocus.focus(combat); });
    // logging in, reloading, or opening the encounter's scene: straight to whose turn it is
    Hooks.on("canvasReady", () => { if (game.combat?.started) TurnFocus.focus(game.combat); });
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
    // the GM runs the encounter: whoever's turn it is gets selected (the palette follows the selection)
    const select = isGM || !!combatant.isOwner;
    return { pan, select: pan && select };
  }

  static async focus(combat) {
    try {
      const skip = (why) => { console.info(`WoD | follow the turn: skipped — ${why}`); };
      if (!WodSettings.followTurn) return skip("the Follow the turn setting is off");
      if (!combat?.started) return skip("the combat hasn't started");
      if (game.combat && combat.id !== game.combat.id) return skip("not the combat on this scene");
      const combatant = combat.combatant;
      if (!combatant) return skip("no combatant has the turn");
      if (combatant.sceneId && combatant.sceneId !== canvas?.scene?.id) return skip(`${combatant.name} is on another scene`);
      // the token on the map: through the combatant, or by its id on the scene being viewed
      const token = combatant.token?.object ?? canvas?.tokens?.get?.(combatant.tokenId) ?? null;
      if (!token) return skip(`${combatant.name}'s token isn't on the scene you're viewing`);
      const { pan, select } = TurnFocus.plan(combatant, game.user, { tokenVisible: token.visible !== false });
      if (pan) await canvas.animatePan({ x: token.center.x, y: token.center.y, duration: 300 });
      if (select) token.control({ releaseOthers: true });
    } catch (err) {
      console.warn("WoD | follow the turn", err);
    }
  }
}
