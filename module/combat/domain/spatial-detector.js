/**
 * SpatialDetector — Advisory spatial condition detection (ADR-022).
 * Evaluates token positions to suggest conditions (flanking, cover, etc.) to the GM.
 * GM accepts or denies — never auto-applies.
 *
 * Data-driven: evaluator functions registered per condition type.
 * Generic evaluator registry with types: angle, proximity, proximityCount, elevation, range.
 */
export class SpatialDetector {
  static #evaluators = new Map();

  /**
   * Register a spatial evaluator.
   * @param {string} conditionId — e.g., "flanked", "inCover"
   * @param {Object} def — { label, evaluator: (attacker, target, scene) => boolean, ... }
   */
  static register(conditionId, def) {
    SpatialDetector.#evaluators.set(conditionId, { conditionId, ...def });
  }

  /**
   * Evaluate all registered conditions for an attacker-target pair.
   * @param {Object} attacker — { x, y, elevation, rotation }
   * @param {Object} target — { x, y, elevation, rotation }
   * @param {Object} [scene={}] — { tokens, walls }
   * @returns {SpatialSuggestion[]} — conditions that evaluated true
   */
  static evaluate(attacker, target, scene = {}) {
    const suggestions = [];
    for (const [, def] of SpatialDetector.#evaluators) {
      try {
        if (def.evaluator(attacker, target, scene)) {
          // PROP-013: why it matched, for the Roll Record
          let detail = null;
          try {
            const angle = SpatialDetector.computeAngle(attacker, target);
            detail = `target facing ${Math.round(target.rotation ?? 0)}°, attacker ${Math.round(angle)}° off it, elevation ${attacker.elevation ?? 0} vs ${target.elevation ?? 0}`;
          } catch { /* no positions */ }
          suggestions.push({
            conditionId: def.conditionId,
            label: def.label,
            direction: def.direction ?? "opponent",
            modifier: def.modifier ?? null,
            detail,
          });
        }
      } catch (err) {
      }
    }
    return suggestions;
  }

  /**
   * Get all registered evaluator IDs.
   * @returns {string[]}
   */
  static getRegisteredConditions() {
    return [...SpatialDetector.#evaluators.keys()];
  }

  /** Clear all evaluators (for testing). */
  static clear() {
    SpatialDetector.#evaluators.clear();
  }
}

/**
 * Register standard spatial evaluators (ADR-022).
 */
export function registerSpatialEvaluators() {
  // Flanked — attacker behind target (90-135° from facing)
  SpatialDetector.register("flanked", {
    label: "Flanked",
    direction: "opponent",
    modifier: { key: "system.modifiers.difficulty", value: -1 },
    evaluator: (attacker, target) => {
      const angle = SpatialDetector.computeAngle(attacker, target);
      return angle >= 90 && angle < 135;
    },
  });

  // Rear Exposed — attacker directly behind target (135-180°)
  SpatialDetector.register("rearExposed", {
    label: "Rear Exposed",
    direction: "opponent",
    modifier: { key: "system.modifiers.difficulty", value: -2 },
    evaluator: (attacker, target) => {
      const angle = SpatialDetector.computeAngle(attacker, target);
      return angle >= 135;
    },
  });

  // High Ground — attacker has elevation advantage
  SpatialDetector.register("highGround", {
    label: "High Ground",
    direction: "opponent",
    modifier: { key: "system.modifiers.difficulty", value: -1 },
    evaluator: (attacker, target) => {
      const diff = (attacker.elevation ?? 0) - (target.elevation ?? 0);
      return diff >= 10; // 10+ feet elevation advantage
    },
  });

  // Multiple Opponents — 2+ hostile tokens within melee range of target
  SpatialDetector.register("multipleOpponents", {
    label: "Multiple Opponents",
    direction: "self", // target gets +1 diff per extra opponent
    modifier: { key: "system.modifiers.difficulty", value: 1 },
    evaluator: (attacker, target, scene) => {
      if (!scene.hostileTokens) return false;
      const MELEE_RANGE = 5; // 5 feet
      const nearby = scene.hostileTokens.filter(t => {
        if (t.id === attacker.id) return false;
        const dist = SpatialDetector.computeDistance(t, target);
        return dist <= MELEE_RANGE;
      });
      return nearby.length >= 1; // attacker + 1 other = 2 total
    },
  });
}

/**
 * Compute angle between attacker and target's facing direction.
 * @param {Object} attacker — { x, y }
 * @param {Object} target — { x, y, rotation } (token centers; Foundry rotation, 0 = facing south)
 * @returns {number} — angle in degrees (0 = directly in front, 180 = directly behind)
 */
SpatialDetector.computeAngle = function (attacker, target) {
  const dx = attacker.x - target.x;
  const dy = attacker.y - target.y;
  const angleToAttacker = Math.atan2(dy, dx) * (180 / Math.PI);
  // Foundry: a token at rotation 0 faces DOWN (south — where a limited vision cone points);
  // rotation turns it clockwise. Screen angles here: 0° = east, 90° = south (y grows down).
  const facingAngle = (target.rotation ?? 0) + 90;
  let relative = Math.abs(angleToAttacker - facingAngle) % 360;
  if (relative > 180) relative = 360 - relative;
  return relative;
};

/**
 * Compute distance between two tokens.
 * @param {Object} a — { x, y }
 * @param {Object} b — { x, y }
 * @returns {number} — distance in scene units
 */
SpatialDetector.computeDistance = function (a, b) {
  const dx = (a.x ?? 0) - (b.x ?? 0);
  const dy = (a.y ?? 0) - (b.y ?? 0);
  return Math.sqrt(dx * dx + dy * dy);
};

/**
 * A token's center and facing for evaluate(): Foundry stores the top-left corner, and tokens
 * of different sizes would otherwise skew the angle.
 * @param {Object} token — TokenDocument (or plain { x, y, width, height, elevation, rotation })
 * @param {number} [gridSize] — pixels per grid square
 */
SpatialDetector.tokenPoint = function (token, gridSize) {
  const center = token?.object?.center;
  const size = gridSize ?? token?.parent?.grid?.size ?? globalThis.canvas?.grid?.size ?? 100;
  return {
    x: center?.x ?? ((token?.x ?? 0) + ((token?.width ?? 1) * size) / 2),
    y: center?.y ?? ((token?.y ?? 0) + ((token?.height ?? 1) * size) / 2),
    elevation: token?.elevation ?? 0,
    rotation: token?.rotation ?? 0,
  };
};
