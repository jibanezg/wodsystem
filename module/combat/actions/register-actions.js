/**
 * Register all combat actions with real handlers.
 * ADR-008: Combat Action Palette
 * STORY-067: spirit-attack removed — Attack (CQC) is capability-aware.
 * STORY-077: 5 defensive actions consolidated into 1 "defense" action
 *   with defensive maneuvers registered in ManeuverRegistry.
 *   Old IDs (dodge, block, parry, etc.) are now maneuver IDs, not action IDs.
 *
 * Taxonomy:
 *  - attack-melee/cqc/ranged: offense actions (capability-aware)
 *  - defense: unified defensive action (isAbortReaction = true)
 *  - cast-effect: opens WodCastDialog
 *  - move/pass: non-combat utility
 *  - grapple is a MANEUVER within attack-cqc, NOT a top-level action
 *  - dodge/block/parry/etc. are MANEUVERS within defense, NOT top-level actions
 */
import { AttackMeleeAction } from "./attack-melee-action.js";
import { AttackCqcAction } from "./attack-cqc-action.js";
import { AttackRangedAction } from "./attack-ranged-action.js";
import { DefenseAction } from "./defense-action.js";
import { CastEffectAction } from "./cast-effect-action.js";
import { ReloadAction } from "./reload-action.js";
import { RefillClipAction } from "./refill-clip-action.js";
export function registerActions(registry) {
  // Offense (capability-aware — pool adapts to attacker type)
  registry.register("attack-melee", AttackMeleeAction);
  registry.register("attack-cqc", AttackCqcAction);
  registry.register("attack-ranged", AttackRangedAction);

  // Defense (STORY-077: unified — maneuver picker selects dodge/block/parry/etc.)
  registry.register("defense", DefenseAction);

  // Magick
  registry.register("cast-effect", CastEffectAction);

  // Utility
  // Movement is not an action: tokens are dragged and MovementTracker enforces walk/jog/run.
  registry.register("reload", ReloadAction);
  registry.register("refill-clip", RefillClipAction); // a spent clip / speed-loader: Dex + Firearms, whole turn
  // "pass" removed from palette — End Turn auto-queues pass when no action declared
}
