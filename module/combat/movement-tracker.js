import { CombatSnapshot } from "./combat-snapshot.js";
import { movementRates, movementBand, remainingYards, movementActionPenalty, MOVEMENT_COLORS } from "./domain/movement-rates.js";
import { toMeters } from "./domain/assimilate.js";

/**
 * Combat movement — tracked by dragging the token (there is no Move action).
 *
 *  - Distance moved this round = the token's Foundry movement history. The history is cleared
 *    at the START OF EACH ROUND (WodCombat), not at each combatant's turn, so a character
 *    can't move before their turn and again after it.
 *  - The drag ruler is coloured by pace: green Walk, amber Jog, red Run, grey beyond reach,
 *    and its label names the pace.
 *  - A move that would take the character past their Run distance for the round is refused.
 *
 * Applies to combatants in a started combat whose actor has Dexterity (spirits and other
 * creatures without it aren't limited). Teleport-style moves (displace, blink) and GM moves made
 * through the token config or the API are not counted.
 */

const METERS_PER_YARD = 0.9144;
const LIMITED_METHODS = new Set(["dragging", "keyboard"]);
const RATE_CACHE_MS = 1000;

export class MovementTracker {
  static #rateCache = new Map(); // tokenId → { at, rates }

  /** Scene distance (grid units) → yards. */
  static toYards(distance, scene = globalThis.canvas?.scene) {
    const units = scene?.grid?.units ?? globalThis.canvas?.grid?.units ?? "";
    return toMeters(Number(distance) || 0, units) / METERS_PER_YARD;
  }

  /** Yards → scene distance (grid units), for messages in the table's own units. */
  static fromYards(yards, scene = globalThis.canvas?.scene) {
    const units = scene?.grid?.units ?? globalThis.canvas?.grid?.units ?? "";
    const metersPerUnit = toMeters(1, units) || 1;
    return (Number(yards) * METERS_PER_YARD) / metersPerUnit;
  }

  /**
   * This round's walk / jog / run limits for a token, or null when movement isn't limited.
   * @param {TokenDocument} tokenDoc
   */
  static ratesFor(tokenDoc) {
    const combat = game.combat;
    if (!combat?.started || !tokenDoc?.actor) return null;
    const inCombat = combat.combatants?.some?.(c => c.tokenId === tokenDoc.id
      && (!c.sceneId || c.sceneId === tokenDoc.parent?.id));
    if (!inCombat) return null;

    const cached = MovementTracker.#rateCache.get(tokenDoc.id);
    if (cached && (Date.now() - cached.at) < RATE_CACHE_MS) return cached.rates;

    let rates = null;
    const snapshot = CombatSnapshot.from(tokenDoc.actor);
    const dexterity = snapshot.system?.attributes?.dexterity;
    if (dexterity != null) {
      const health = tokenDoc.actor.system?.miscellaneous?.health ?? tokenDoc.actor.system?.health ?? {};
      // Knocked down / immobilized / grappled characters can't move, and neither can anyone who
      // can't act at all — stunned loses the whole turn, movement included (table ruling).
      // Same condition flags the action validator reads.
      const pinned = (snapshot.effects ?? []).some(e => !e.disabled
        && (e.flags?.wodsystem?.isImmobilized || e.flags?.wodsystem?.isGrappled || e.flags?.wodsystem?.blocksActions));
      rates = movementRates({
        dexterity,
        healthLevels: Array.isArray(health.levels) ? health.levels : Object.values(health.levels ?? {}),
        incapacitated: !!health.derived?.isIncapacitated || pinned,
      });
    }
    MovementTracker.#rateCache.set(tokenDoc.id, { at: Date.now(), rates });
    return rates;
  }

  /**
   * preMoveToken: refuse a move that goes past the Run distance for this round.
   * @returns {false|void}
   */
  static onPreMoveToken(tokenDoc, movement) {
    if (!LIMITED_METHODS.has(movement?.method)) return;
    const lastAction = movement.pending?.waypoints?.at?.(-1)?.action ?? movement.passed?.waypoints?.at?.(-1)?.action;
    if (lastAction && globalThis.CONFIG?.Token?.movement?.actions?.[lastAction]?.teleport) return;

    MovementTracker.#rateCache.delete(tokenDoc.id); // health may have changed since the last drag
    const rates = MovementTracker.ratesFor(tokenDoc);
    if (!rates) return;

    const scene = tokenDoc.parent;
    const usedYards = MovementTracker.toYards(movement.history?.distance ?? 0, scene);
    const thisMove = MovementTracker.toYards((movement.passed?.distance ?? 0) + (movement.pending?.distance ?? 0), scene);
    if (usedYards + thisMove <= rates.run + 0.01) return;

    const units = scene?.grid?.units ?? "";
    const left = MovementTracker.fromYards(remainingYards(usedYards, rates), scene);
    const run = MovementTracker.fromYards(rates.run, scene);
    globalThis.ui?.notifications?.warn?.(game.i18n.format("WODSYSTEM.Combat.Movement.Exhausted", {
      name: tokenDoc.name,
      left: left.toNearest?.(0.1) ?? Math.round(left * 10) / 10,
      run: run.toNearest?.(0.1) ?? Math.round(run * 10) / 10,
      units,
    }));
    return false;
  }

  /** Movement recorded this round, one entry per drag (oldest first). */
  static recordedMoves(tokenDoc) {
    const history = tokenDoc?._source?._movementHistory ?? tokenDoc?.movementHistory ?? [];
    return [...new Set(history.map(w => w.movementId).filter(Boolean))];
  }

  /**
   * Roll back movement with Foundry's own undo (the token jumps back, the yards are refunded).
   * @param {TokenDocument} tokenDoc
   * @param {"last"|"all"} which — the last drag, or everything since the round started
   */
  static async undoMovement(tokenDoc, which = "last") {
    const moves = MovementTracker.recordedMoves(tokenDoc);
    if (moves.length === 0 || typeof tokenDoc?.revertRecordedMovement !== "function") {
      globalThis.ui?.notifications?.info?.(game.i18n.localize("WODSYSTEM.Combat.Movement.NothingToUndo"));
      return false;
    }
    // revertRecordedMovement(id) undoes that move and everything after it
    return tokenDoc.revertRecordedMovement(which === "all" ? moves[0] : moves.at(-1));
  }

  /** Call once at init. */
  static register() {
    Hooks.on("preMoveToken", (tokenDoc, movement) => MovementTracker.onPreMoveToken(tokenDoc, movement));

    // Token HUD (right-click a token in combat): undo the last move / go back to where the round started
    Hooks.on("renderTokenHUD", (hud, html) => {
      const root = html instanceof HTMLElement ? html : html?.[0];
      const tokenDoc = hud.document ?? hud.object?.document;
      if (!root || !tokenDoc || !game.combat?.started) return;
      if (MovementTracker.recordedMoves(tokenDoc).length === 0) return;
      const column = root.querySelector(".col.left") ?? root.querySelector(".left");
      if (!column || column.querySelector(".wod-hud-undo-move")) return;
      const add = (cls, icon, key, which) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `control-icon ${cls}`;
        btn.dataset.tooltip = game.i18n.localize(key);
        btn.innerHTML = `<i class="${icon}"></i>`;
        btn.addEventListener("click", async (event) => {
          event.preventDefault();
          event.stopPropagation();
          await MovementTracker.undoMovement(tokenDoc, which);
          hud.render?.();
        });
        column.appendChild(btn);
      };
      add("wod-hud-undo-move", "fa-solid fa-rotate-left", "WODSYSTEM.Combat.Movement.UndoLast", "last");
      add("wod-hud-undo-all-moves", "fa-solid fa-backward-fast", "WODSYSTEM.Combat.Movement.UndoAll", "all");
    });
    const BaseRuler = foundry?.canvas?.placeables?.tokens?.TokenRuler;
    if (BaseRuler && CONFIG.Token) CONFIG.Token.rulerClass = makeWodTokenRuler(BaseRuler);
  }
}

/**
 * Token ruler coloured by pace. Built lazily because the base class only exists in Foundry.
 */
function makeWodTokenRuler(BaseRuler) {
  return class WodTokenRuler extends BaseRuler {
    #band(waypoint) {
      if (!waypoint?.measurement || waypoint.actionConfig?.teleport) return null;
      const rates = MovementTracker.ratesFor(this.token?.document);
      if (!rates) return null;
      return movementBand(MovementTracker.toYards(waypoint.measurement.distance), rates);
    }

    /** @override */
    _getSegmentStyle(waypoint) {
      const style = super._getSegmentStyle(waypoint);
      const band = this.#band(waypoint);
      return band ? { ...style, color: MOVEMENT_COLORS[band] } : style;
    }

    /** @override */
    _getGridHighlightStyle(waypoint, offset) {
      const style = super._getGridHighlightStyle(waypoint, offset);
      const band = this.#band(waypoint);
      if (!band || style?.alpha === 0) return style;
      return { ...style, color: MOVEMENT_COLORS[band] };
    }

    /** @override — label shows the pace: "9 m · Jog" */
    _getWaypointLabelContext(waypoint, state) {
      const context = super._getWaypointLabelContext(waypoint, state);
      const band = this.#band(waypoint);
      if (!context || !band) return context;
      let pace = game.i18n.localize(`WODSYSTEM.Combat.Movement.${band.charAt(0).toUpperCase()}${band.slice(1)}`);
      // Preview the M20 action penalty: past half the running distance, −1 die per yard
      const rates = MovementTracker.ratesFor(this.token?.document);
      const dice = rates ? movementActionPenalty(MovementTracker.toYards(waypoint.measurement.distance), rates) : 0;
      if (dice > 0) pace += ` (−${dice} ${game.i18n.localize("WODSYSTEM.Combat.Movement.Dice")})`;
      if (context.cost) context.cost.units = `${context.cost.units ?? ""} · ${pace}`;
      else context.units = `${context.units ?? ""} · ${pace}`;
      return context;
    }
  };
}
