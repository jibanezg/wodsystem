import {
  assimilateConfig, needsAssimilate, pickPeer, restoredHealth, consumedHealth,
} from "../combat/domain/assimilate.js";
import { SceneGeometry } from "./scene-geometry.js";

const escapeHtml = (text) => String(text ?? "").replace(/[&<>"']/g, (c) => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
));

/**
 * AssimilateService — runs the Assimilate rule (see combat/domain/assimilate.js) on the
 * scene the GM is viewing. Reflexive and automatic: no action, no roll, no prompt.
 *
 * Re-checks whenever something that matters changes: health (damage), token position or
 * elevation, a door opening/closing, a token entering the scene.
 * Single writer: only the active GM's client measures and writes (ADR multi-client rule).
 */
export class AssimilateService {
  static #pending = new Map();   // sceneId -> timeout
  static #running = false;
  static #warnedScenes = new Set();

  static register() {
    Hooks.on("updateActor", (actor, changes) => {
      if (!changes?.system?.miscellaneous?.health) return;
      AssimilateService.#schedule(actor.token?.parent ?? canvas?.scene);
    });
    Hooks.on("updateToken", (tokenDoc, changes) => {
      // Position/elevation, or health on an unlinked token (stored in the token's actor delta)
      const moved = "x" in changes || "y" in changes || "elevation" in changes;
      const healthChanged = !!changes?.delta?.system?.miscellaneous?.health;
      if (!moved && !healthChanged) return;
      AssimilateService.#schedule(tokenDoc.parent);
    });
    Hooks.on("createToken", (tokenDoc) => AssimilateService.#schedule(tokenDoc.parent));
    Hooks.on("updateWall", (wallDoc, changes) => {
      if (!("ds" in changes) && !("move" in changes)) return;
      AssimilateService.#schedule(wallDoc.parent);
    });
    Hooks.on("canvasReady", () => AssimilateService.#schedule(canvas?.scene));
  }

  static #isWriter() {
    return !!game.users?.activeGM?.isSelf;
  }

  static #schedule(scene) {
    if (!scene || !AssimilateService.#isWriter()) return;
    if (AssimilateService.#pending.has(scene.id)) return;
    const handle = setTimeout(() => {
      AssimilateService.#pending.delete(scene.id);
      AssimilateService.run(scene).catch(err => console.error("WoD | Assimilate failed", err));
    }, 60);
    AssimilateService.#pending.set(scene.id, handle);
  }

  /**
   * Resolve every pending Assimilate on a scene, one at a time (each one changes the board).
   * @param {Scene} scene
   */
  static async run(scene) {
    if (AssimilateService.#running) { AssimilateService.#schedule(scene); return; }
    AssimilateService.#running = true;
    try {
      for (let guard = 0; guard < 50; guard++) {
        const creatures = SceneGeometry.creaturesOn(scene);
        const feeders = creatures.filter(c => needsAssimilate(c.system));
        if (feeders.length === 0) return;

        if (!SceneGeometry.isViewed(scene)) {
          // Walls and grid measurement need the scene on the GM's canvas.
          if (!AssimilateService.#warnedScenes.has(scene.id)) {
            AssimilateService.#warnedScenes.add(scene.id);
            ui.notifications?.warn(game.i18n.format("WODSYSTEM.Assimilate.ViewSceneWarning", { scene: scene.name }));
          }
          return;
        }

        const geometry = SceneGeometry.for(scene);
        let resolved = false;
        for (const feeder of feeders) {
          const match = pickPeer(feeder, creatures, geometry);
          if (!match) continue;
          await AssimilateService.#assimilate(feeder, match.peer, match.distance);
          resolved = true;
          break; // board changed — rescan
        }
        if (!resolved) return;
      }
    } finally {
      AssimilateService.#running = false;
    }
  }

  static async #assimilate(feeder, peer, distance) {
    const restored = restoredHealth(feeder.system);
    const consumed = consumedHealth(peer.system);

    await feeder.actor.update({
      "system.miscellaneous.health.levels": restored.levels,
      "system.miscellaneous.health.derived": restored.derived,
    });
    await peer.actor.update({
      "system.miscellaneous.health.levels": consumed.levels,
      "system.miscellaneous.health.derived": consumed.derived,
    });

    // The peer is gone: defeated in the tracker, dead overlay on the token
    try {
      const combatant = game.combat?.combatants?.find(c => (c.tokenId ?? c.token?.id) === peer.id);
      if (combatant && !combatant.defeated) await combatant.update({ defeated: true });
      const deadId = CONFIG.specialStatusEffects?.DEFEATED ?? "dead";
      if (typeof peer.actor.toggleStatusEffect === "function") {
        await peer.actor.toggleStatusEffect(deadId, { active: true, overlay: true });
      }
    } catch (err) {
      console.warn("WoD | Assimilate: could not mark the consumed peer defeated", err);
    }

    const content = `<div class="wod-assimilate-card"><strong>${game.i18n.localize("WODSYSTEM.Assimilate.Title")}</strong><br>`
      + game.i18n.format("WODSYSTEM.Assimilate.ChatText", {
        feeder: escapeHtml(feeder.tokenDoc.name),
        peer: escapeHtml(peer.tokenDoc.name),
        distance: distance.toFixed(1),
      })
      + `</div>`;
    await ChatMessage.create({
      content,
      speaker: ChatMessage.getSpeaker({ token: feeder.tokenDoc }),
      whisper: game.users.filter(u => u.isGM).map(u => u.id),
    });

    Hooks.callAll("wodsystem.assimilate", { feeder: feeder.tokenDoc, peer: peer.tokenDoc, distance });
  }

  /** For the sheet: is this creature set up to Assimilate? */
  static isEnabled(actor) {
    return !!assimilateConfig(actor?.system);
  }
}
