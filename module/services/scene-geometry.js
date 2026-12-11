import { toMeters } from "../combat/domain/assimilate.js";

/**
 * Scene geometry shared by the automated creature powers (Assimilate, Deadly Demise,
 * Musk, Mutagen): token centres, distance in metres (scene grid + diagonal rule +
 * elevation), and "is anything solid in between" (anything that blocks movement:
 * walls, closed doors, grates). Needs the scene on the GM's canvas.
 */
export class SceneGeometry {
  /** Every token on the scene with an actor, as plain records for the pure rules. */
  static creaturesOn(scene) {
    const out = [];
    for (const tokenDoc of scene?.tokens ?? []) {
      const actor = tokenDoc.actor;
      if (!actor) continue;
      out.push({ id: tokenDoc.id, tokenDoc, actor, system: actor.system, baseActorId: tokenDoc.actorId ?? actor.id });
    }
    return out;
  }

  static center(tokenDoc) {
    const obj = tokenDoc.object;
    if (obj?.center) return { x: obj.center.x, y: obj.center.y };
    const size = canvas.grid?.size ?? canvas.dimensions?.size ?? 100;
    return {
      x: tokenDoc.x + ((tokenDoc.width ?? 1) * size) / 2,
      y: tokenDoc.y + ((tokenDoc.height ?? 1) * size) / 2,
    };
  }

  /** @returns {{ distanceMeters: (a, b) => number, isBlocked: (a, b) => boolean }} */
  static for(scene) {
    const units = scene.grid?.units ?? canvas.grid?.units ?? "";
    const perSquare = scene.grid?.distance ?? canvas.grid?.distance ?? 1;
    const pxPerSquare = canvas.grid?.size ?? canvas.dimensions?.size ?? 100;

    return {
      distanceMeters: (a, b) => {
        const pa = SceneGeometry.center(a.tokenDoc);
        const pb = SceneGeometry.center(b.tokenDoc);
        let flat;
        try {
          flat = canvas.grid.measurePath([pa, pb]).distance; // follows the scene's diagonal rule
        } catch {
          flat = (Math.hypot(pa.x - pb.x, pa.y - pb.y) / pxPerSquare) * perSquare;
        }
        const dz = (Number(a.tokenDoc.elevation) || 0) - (Number(b.tokenDoc.elevation) || 0);
        return toMeters(Math.hypot(flat, dz), units);
      },
      isBlocked: (a, b) => {
        const pa = SceneGeometry.center(a.tokenDoc);
        const pb = SceneGeometry.center(b.tokenDoc);
        try {
          return !!CONFIG.Canvas.polygonBackends.move.testCollision(pa, pb, { type: "move", mode: "any" });
        } catch (err) {
          console.warn("WoD | wall test unavailable, assuming open span", err);
          return false;
        }
      },
    };
  }

  /** Is this scene on the GM's canvas (walls and distance need it)? */
  static isViewed(scene) {
    return !!scene && scene.id === canvas?.scene?.id;
  }
}
