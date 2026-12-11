import { CombatSnapshot } from "./combat-snapshot.js";
import { findCombatantForActor, findTokenForActor } from "./combatant-lookup.js";
import { CombatResolver } from "./domain/combat-resolver.js";
import { SpellResolver } from "./domain/spell-resolver.js";
import { SpiritCombatResolver } from "./domain/spirit-combat-resolver.js";
import { ActionValidator } from "./domain/action-validator.js";
import { MultipleActionCalculator } from "./domain/multiple-action-calculator.js";
import { CombatNarrator } from "./narrator/combat-narrator.js";
import { CombatConditionApplicator } from "./domain/combat-condition-applicator.js";
import { DamageApplicator } from "./domain/damage-applicator.js";
import { ManeuverEffectProcessor } from "./domain/maneuver-effect-processor.js";
import { CombatMemory } from "./domain/combat-memory.js";
import { WodDefenseDialog } from "./ui/wod-defense-dialog.js";
import { WodDefenseTargetDialog } from "./ui/wod-defense-target-dialog.js";
import { WOD_HOOKS, WodHooks } from "../hooks/wod-hooks.js";
import { WodSettings } from "../settings/wod-settings.js";
import { detectSpecialtyFromPool } from "./domain/specialty-detector.js";
import {
  equippedRangedWeapon, roundsForShot, loadedRounds, reload, parseRangeYards, rangeBand,
  rangeBandDelta, metersToYards, isFirearm, dodgeDifficulty, defenseWorksAgainst, tokensTouch, dodgeNeedsCover,
} from "./domain/ranged-weapon.js";
import { clipUpdate, selectWeapon } from "./domain/weapon-profiles.js";
import { isTwoHanded } from "../items/shield.js";
import { fireModeReasons } from "./ui/fire-mode-gate.js";
import { CombatLogger } from "./combat-logger.js";
import { CombatTrace } from "./combat-trace.js";
import { SpatialDetector } from "./domain/spatial-detector.js";
import { SceneGeometry } from "../services/scene-geometry.js";
import { drunkenStyleGate } from "./domain/maneuver-gates.js";
import { IGNORE_WOUNDS_FLAG, woundsIgnoredThisRound } from "./domain/willpower-wounds.js";
import { getSpendableWillpower } from "../dice/roll-adjustments.js";
import { buildAdjustments, exchangeTotals } from "./domain/combat-roll-adjustments.js";

/**
 * WodCombatManager — Orchestrator for all combat operations.
 * Routes actions to correct resolver, validates preconditions, handles GM intercept.
 *
 * ADR-009: Combat Domain Architecture — routing and orchestration only, no game logic.
 * ADR-017: GM Pre-Roll Intercept gate in resolveAction().
 * ADR-019: Capability-based routing (not actor.type).
 */
export class WodCombatManager {
  /**
   * Resolve an action for a combatant.
   * Main entry point — all action handlers route here.
   *
   * @param {Object} combatant — WodCombatant or { actor, snapshot }
   * @param {Object} context — { actionId, pool, difficulty, ... }
   * @returns {Promise<Object|null>} — resolution result, or null if cancelled
   */
  static async resolveAction(combatant, context = {}) {
    try {
      const actor = combatant.actor ?? combatant;
      const actionId = context.actionId;

      CombatTrace.log("resolution", "action-declared", {
        actorName: actor.name, actorId: actor.id, actionId,
        maneuverId: context.maneuverId ?? null,
        targetName: (context.target ?? context.targetActor)?.name ?? null,
      });

      // 1. Validate action is available (always — single source of truth)
      if (actionId && !["move", "pass"].includes(actionId)) {
        const registry = game.wod?.actions;
        if (registry) {
          const validActions = ActionValidator.getValidActions(
            CombatSnapshot.from(actor), registry
          );
          const actionDef = registry.has(actionId) ? registry.get(actionId) : null;
          const isAbort = actionDef?.isAbortReaction ?? false;

          // Turn lock check (abort reactions bypass) — skip for round context (no turn lock in batch)
          if (!context.fromRound && !isAbort && combatant.flags?.wodsystem?.turnLocked) {
            return { error: "Turn is locked — only abort reactions allowed" };
          }

          if (!isAbort && !validActions.includes(actionId)) {
            return { error: `Action "${actionId}" is not valid for this combatant` };
          }
        }
      }

      // 2. GM Intercept gate (ADR-017) — skip for round context (round review already happened)
      if (!context.fromRound) {
        const gmIntercept = game.combat?.system?.gmIntercept ?? false;
        if (context.requiresGmInput || gmIntercept) {
          // Stub: WodPreRollDialog.prompt() (STORY-052)
        }
      }

      // 3. Route to correct resolver
      const combat = game.combat;
      const snapshot = CombatSnapshot.from(actor);
      let result = null;

      if (actionId === "pass") {
        result = { actionId: "pass", resolved: true };
      } else if (actionId === "move") {
        result = { actionId: "move", resolved: true, ...context };
      } else if (actionId === "reload") {
        result = await WodCombatManager.#resolveReload(actor, snapshot, context.weaponKey ?? null);
      } else if (actionId === "cast-effect") {
        // Spell path → SpellResolver
        result = await WodCombatManager.#resolveSpell(actor, snapshot, context);
      } else if (WodCombatManager.#isSpiritCombat(snapshot, context)) {
        // Spirit combat path
        const target = context.target ?? context.targetActor;
        if (target) {
          result = await SpiritCombatResolver.resolve(actor, target, context);
        } else {
          result = { error: "Spirit attack requires a target" };
        }
      } else {
        // Default combat path → CombatResolver
        const target = context.target ?? context.targetActor;
        const registry = game.wod?.actions;
        const actionHandler = registry?.has(actionId) ? registry.get(actionId) : null;
        const isDefense = actionHandler?.isAbortReaction ?? false;

        if (isDefense) {
          // STORY-095: Cover defense applies effect instead of declaring defense
          if (context.appliesEffect) {
            if (game.wod?.coreEffectsManager) {
              await game.wod.coreEffectsManager.enableCoreEffect(actor, context.appliesEffect, "combat");
            }
            CombatTrace.log("effect", "cover-applied", { actorName: actor.name, effectId: context.appliesEffect });
            result = { actionId, resolved: true, defenseType: "cover", applied: true, effectId: context.appliesEffect };
          } else {
            // Abort reaction: pre-declare defense for the next incoming attack
            if (combatant.setFlag) {
              await combatant.setFlag("wodsystem", "pendingDefense", context.maneuverId ?? actionId);
            }
            ui.notifications?.info?.(`${actor.name} prepares to ${context.maneuverId ?? actionId}.`);
            result = { actionId, resolved: true, defenseType: context.maneuverId ?? actionId, declared: true };
          }
        } else if (target) {
          // Build attack context from the action handler (uses actor's real stats)
          const attackCtx = (actionHandler?.buildAttackContext ?? actionHandler?.buildContext)?.(snapshot, context) ?? context;
          const mergedContext = { ...context, ...attackCtx };
          // Declared values are authoritative for maneuvers and round declarations (same
          // precedence queueAction uses). Without this the handler's default Dex+Ability /
          // diff 6 / damage type overwrote maneuver pools, split-action pools, Kick diff 7, etc.
          if (context.maneuverId || context.fromRound) {
            if (context.pool !== undefined) mergedContext.pool = context.pool;
            if (context.difficulty !== undefined) mergedContext.difficulty = context.difficulty;
            if (context.damageType) mergedContext.damageType = context.damageType;
          }
          // M20 untrained: a weapon maneuver with no Melee dots is +1 difficulty (a plain Strike
          // already has it from the handler)
          if (actionId === "attack-melee" && attackCtx.untrainedMelee && context.maneuverId) {
            mergedContext.difficulty = (mergedContext.difficulty ?? 6) + 1;
          }

          // Inject defense strategy (ADR-009: CombatResolver stays pure domain)
          mergedContext._defenseStrategy = async (defTarget, targetSnapshot, ctx) => {
            return WodCombatManager.#resolveDefense(defTarget, targetSnapshot, ctx, combat, registry);
          };

          // STORY-085: Consume consumable effects BEFORE resolution (bonus applied to pool)
          await WodCombatManager.#consumeConsumableEffects(actor, target, actionId, mergedContext);

          // STORY-083: Pre-damage Tier 3 modifiers
          const maneuverId = mergedContext.maneuverId;
          if (maneuverId) {
            // Compute maneuver config from registry (preferred) or build from context (fallback)
            const mConfig = game.wod?.maneuvers?.compute(maneuverId, snapshot, mergedContext) ?? {
              maneuverId, appliesEffect: mergedContext.appliesEffect, appliesEffectToSelf: mergedContext.appliesEffectToSelf,
              damageUsesTargetStat: mergedContext.damageUsesTargetStat, armorInteraction: mergedContext.armorInteraction,
              addsSuccessesToDamage: mergedContext.addsSuccessesToDamage, secondaryRoll: mergedContext.secondaryRoll,
              selfEffect: mergedContext.selfEffect, ongoingEffect: mergedContext.ongoingEffect,
              secondPhase: mergedContext.secondPhase, cooldownTurns: mergedContext.cooldownTurns,
              isPreparation: mergedContext.isPreparation, twoAction: mergedContext.twoAction,
            };
            if (mConfig) {
              // P2 fix: damageUsesTargetStat → write to weaponRating (what CombatResolver reads)
              if (mConfig.damageUsesTargetStat) {
                const targetSnap = CombatSnapshot.from(target);
                const dmgMod = ManeuverEffectProcessor.modifyDamagePool(mConfig, mergedContext.weaponRating ?? 0, 0, targetSnap);
                mergedContext.weaponRating = dmgMod.damagePool;
              }
              // P3 fix: armorInteraction → inject into context for SoakCalculator
              if (mConfig.armorInteraction) {
                mergedContext._armorInteraction = mConfig.armorInteraction;
              }
              // P1 fix: write _maneuverConfig to BOTH context and mergedContext
              context._maneuverConfig = mConfig;
              mergedContext._maneuverConfig = mConfig;
            }
          }

          // 8-INT-010 P1+P2 fix: Check maneuverUseless BEFORE resolve (damage not yet applied)
          if (mergedContext._armorInteraction?.uselessAbove != null) {
            const targetSnap = CombatSnapshot.from(target);
            const targetArmor = targetSnap.items?.reduce((max, i) => {
              if (i.type === "weapon" || !i.system?.equipped) return max;
              return Math.max(max, i.system?.armor_rating ?? i.system?.soak_bonus ?? i.system?.soak_rating ?? (Number(i.system?.rating) || 0));
            }, 0) ?? 0;
            const soakCtx = ManeuverEffectProcessor.modifySoakContext(
              context._maneuverConfig, { armorDice: 0, armorRating: targetArmor }
            );
            if (soakCtx.maneuverUseless) {
              result = { netSuccesses: 0, netDamage: 0, damageApplied: 0, maneuverUseless: true, actionId: mergedContext.actionId };
            }
          }

          // STORY-085: Preparation maneuvers (aim) auto-succeed without CombatResolver
          if (!result && context._maneuverConfig?.isPreparation) {
            // Handle aim accumulation
            const mConfig = context._maneuverConfig;
            if (mConfig.appliesEffectToSelf && game.wod?.coreEffectsManager) {
              await game.wod.coreEffectsManager.enableCoreEffect(actor, mConfig.appliesEffectToSelf, "combat");
            }
            // Accumulate aim bonus in CombatMemory
            if (mConfig.maneuverId === "aim") {
              const memory = CombatMemory.get(actor);
              const currentBonus = memory.accumulators?.aiming?.bonus ?? 0;
              const maxBonus = snapshot.system?.attributes?.perception ?? 3;
              const newBonus = Math.min(currentBonus + 1, maxBonus);
              await CombatMemory.set(actor, "accumulators", {
                ...(memory.accumulators ?? {}),
                aiming: { bonus: newBonus, targetId: target?.id ?? null },
              });
            }
            result = { netSuccesses: 1, preparation: true, maneuverId: mConfig.maneuverId, actionId: mergedContext.actionId };
          }

          // Ammunition (R13 + Reloading): the shot needs rounds loaded; they're spent once fired.
          let shot = null;
          const strafeAlreadyFired = !!mergedContext.strafe?.shared?.roll;
          if (!result && actionId === "attack-ranged" && !strafeAlreadyFired) {
            shot = WodCombatManager.#shotAmmo(snapshot, mergedContext.fireMode, mergedContext.weaponKey ?? null);
            if (shot.error) result = { error: shot.error };
          }

          if (!result) {
            result = await CombatResolver.resolve(actor, target, actionHandler, mergedContext);
            if (shot?.rounds > 0) await WodCombatManager.#spendAmmo(actor, shot);
          }
        } else {
          result = { error: "Attack action requires a target" };
        }
      }

      // Trace: resolution result
      if (result && !result.error) {
        CombatTrace.log("resolution", "resolved", {
          actorName: actor.name, actionId,
          netSuccesses: result.netSuccesses ?? 0,
          netDamage: result.netDamage ?? result.damageApplied ?? 0,
          damageType: result.damageType ?? null,
          preparation: result.preparation ?? false,
          maneuverUseless: result.maneuverUseless ?? false,
        });
      } else if (result?.error) {
        CombatTrace.log("error", "resolution-error", { actorName: actor.name, actionId, error: result.error });
      }

      // 4. Narrate result
      if (result && !result.error) {
        await WodCombatManager.#narrate(result, actor, context);
      }

      // 5. Auto-apply conditions from damage result
      if (result?.healthUpdate && actor) {
        const target = context.target ?? context.targetActor;
        if (target) {
          await CombatConditionApplicator.applyFromResult(target, null, result.healthUpdate);
          CombatTrace.log("state", "conditions-from-damage", {
            targetName: target.name, wasStunned: result.healthUpdate.wasStunned ?? false,
            isUnconscious: result.healthUpdate.isUnconscious ?? false,
          });
        }
      }

      // STORY 9-5: Extract vetoedFields once for all post-resolution steps
      const vetoedFields = context.vetoedFields ?? new Set();

      // 5b. Apply maneuver effects on successful resolution
      // Reads appliesEffect from context (stored in declaration via STORY-092)
      // Falls back to ManeuverRegistry.compute() if context doesn't have it
      // STORY 9-5: Check vetoedFields before applying
      // A location reliquary (only mass damage harms it) can't be knocked down, grappled,
      // disarmed... — a hit on it applies no maneuver effects (5b, and 5c's secondary roll).
      if (result?.targetImmune) {
        CombatTrace.log("effect", "maneuver-effects-blocked-immune-target", {
          actorName: actor.name, maneuverId: context.maneuverId ?? null,
          targetName: (context.target ?? context.targetActor)?.name ?? null,
        });
      }
      if (result && !result.error && result.netSuccesses > 0 && !result.targetImmune && game.wod?.coreEffectsManager) {
        const target = context.target ?? context.targetActor;
        let effectToApply = vetoedFields.has("appliesEffect") ? null : (context.appliesEffect ?? null);
        let effectToSelf = vetoedFields.has("appliesEffectToSelf") ? null : (context.appliesEffectToSelf ?? null);

        if (vetoedFields.has("appliesEffect") && context.appliesEffect) {
          CombatTrace.log("veto", "vetoed-appliesEffect", { actorName: actor.name, effectId: context.appliesEffect });
        }
        if (vetoedFields.has("appliesEffectToSelf") && context.appliesEffectToSelf) {
          CombatTrace.log("veto", "vetoed-appliesEffectToSelf", { actorName: actor.name, effectId: context.appliesEffectToSelf });
        }

        // Try context first (from declaration), fallback to registry recompute
        // STORY 9-5: Do NOT fallback if effects were explicitly vetoed — veto sets them to null intentionally
        let appliesEffect = effectToApply;
        let appliesEffectToSelf = effectToSelf;
        const effectVetoed = vetoedFields.has("appliesEffect") || vetoedFields.has("appliesEffectToSelf");
        if (!appliesEffect && !appliesEffectToSelf && !effectVetoed && context.maneuverId && game.wod?.maneuvers) {
          const maneuverConfig = game.wod.maneuvers.compute(context.maneuverId, CombatSnapshot.from(actor), context);
          appliesEffect = maneuverConfig?.appliesEffect ?? null;
          appliesEffectToSelf = maneuverConfig?.appliesEffectToSelf ?? null;
        }

        CombatTrace.log("effect", "step5b-effect-assignment", {
          actorName: actor.name, actorId: actor.id,
          targetName: target?.name ?? "NONE", targetId: target?.id ?? "NONE",
          appliesEffect, appliesEffectToSelf,
          fromContext: { effectToApply, effectToSelf },
          maneuverId: context.maneuverId ?? null,
          netSuccesses: result.netSuccesses,
        });

        // Counter-grapple / reversal detection: if this maneuver has contestedAgainst and
        // the target already has the self-effect (target is "grappling"), this is a counter attempt.
        // Requires stored successes + threshold to reverse. Sequential M20 resolution.
        let reversalBlocked = false;
        const contestedAgainst = context.contestedAgainst ?? null;
        if (contestedAgainst && appliesEffect && appliesEffectToSelf && target) {
          const targetEffects = target.effects ?? [];
          const targetHasSelfEffect = targetEffects.some(e =>
            !e.disabled && e.getFlag?.("wodsystem", "coreEffectId") === appliesEffectToSelf
          );
          if (targetHasSelfEffect) {
            // This is a counter attempt — check threshold against stored successes
            const threshold = contestedAgainst.threshold ?? 2;
            const targetMemory = CombatMemory.get(target);
            const stored = targetMemory.grappleSuccesses;
            const requiredSuccesses = stored ? (stored.successes + threshold) : threshold;

            CombatTrace.log("effect", "counter-grapple-check", {
              actorName: actor.name, targetName: target.name,
              actorSuccesses: result.netSuccesses, storedSuccesses: stored?.successes ?? null,
              threshold, requiredSuccesses,
            });

            if (result.netSuccesses >= requiredSuccesses) {
              // Reversal succeeds — clear existing effects and swap
              CombatTrace.log("effect", "reversal-succeeded", {
                actorName: actor.name, targetName: target.name,
                excess: result.netSuccesses - (stored?.successes ?? 0),
              });
              await game.wod.coreEffectsManager.disableCoreEffect(target, appliesEffectToSelf, "combat");
              await game.wod.coreEffectsManager.disableCoreEffect(actor, appliesEffect, "combat");
              // Clear linked target memory from the original grappler
              const selfTemplate = game.wod?.statusEffectManager?.getEffectTemplate?.(appliesEffectToSelf);
              if (selfTemplate?.linkedEffect) {
                await CombatMemory.set(target, `linkedTarget:${appliesEffectToSelf}`, null);
              }
              // Clear stored successes from the original grappler
              await CombatMemory.set(target, "grappleSuccesses", null);
            } else {
              // Reversal fails — block effect application, grapple maintained
              CombatTrace.log("effect", "reversal-failed", {
                actorName: actor.name, targetName: target.name,
                actorSuccesses: result.netSuccesses, required: requiredSuccesses,
              });
              reversalBlocked = true;
            }
          }
        }

        if (!reversalBlocked && appliesEffect && target) {
          await game.wod.coreEffectsManager.enableCoreEffect(target, appliesEffect, "combat");
          CombatTrace.log("effect", "effect-applied", { targetName: target.name, effectId: appliesEffect, source: "maneuver" });
        }
        if (!reversalBlocked && appliesEffectToSelf) {
          await game.wod.coreEffectsManager.enableCoreEffect(actor, appliesEffectToSelf, "combat");
          CombatTrace.log("effect", "effect-applied-self", { actorName: actor.name, effectId: appliesEffectToSelf, source: "maneuver" });

          // Store grapple successes for counter-grapple threshold (persists across rounds).
          // Stored for any maneuver that applies a "grappling" self-effect (grapple, hold, clinch)
          // so counter-grapple can compare against the latest roll.
          if (appliesEffectToSelf === "grappling") {
            await CombatMemory.set(actor, "grappleSuccesses", {
              actorId: actor.id, successes: result.netSuccesses, round: game.combat?.round ?? 0,
            });
            CombatTrace.log("state", "grapple-successes-stored", {
              actorName: actor.name, successes: result.netSuccesses, round: game.combat?.round ?? 0,
            });
          }

          // Store linked target in CombatMemory for linked cleanup (data-driven)
          if (target) {
            const selfTemplate = game.wod?.statusEffectManager?.getEffectTemplate?.(appliesEffectToSelf);
            if (selfTemplate?.linkedEffect) {
              const memKey = `linkedTarget:${appliesEffectToSelf}`;
              await CombatMemory.set(actor, memKey, target.id);
              CombatTrace.log("state", "linked-target-stored", {
                actorName: actor.name, targetName: target.name, targetId: target.id,
                sourceEffect: appliesEffectToSelf, linkedEffectId: selfTemplate.linkedEffect.effectId, memKey,
              });
            }
          }
        }
      }

      // 5c. STORY-083: Post-damage ManeuverEffectProcessor (secondaryRoll, selfEffect)
      // STORY 9-5: Skip if both secondaryRoll and selfEffect are vetoed
      if (result && !result.error && (result.netSuccesses ?? 0) > 0 && context._maneuverConfig) {
        const target = context.target ?? context.targetActor;

        // Build a config copy with vetoed fields nulled out
        let effectiveConfig = context._maneuverConfig;
        if (vetoedFields.has("secondaryRoll") || vetoedFields.has("selfEffect")) {
          effectiveConfig = { ...context._maneuverConfig };
          if (vetoedFields.has("secondaryRoll")) {
            effectiveConfig.secondaryRoll = null;
            CombatTrace.log("veto", "vetoed-secondaryRoll", { actorName: actor.name, maneuverId: context.maneuverId });
          }
          if (vetoedFields.has("selfEffect")) {
            effectiveConfig.selfEffect = null;
            CombatTrace.log("veto", "vetoed-selfEffect", { actorName: actor.name, maneuverId: context.maneuverId });
          }
        }
        // Immune target (location reliquary): no resistance roll / condition on it; the
        // attacker's own drawback (selfEffect) still happens — they did make the attack.
        if (result.targetImmune && effectiveConfig.secondaryRoll) {
          effectiveConfig = effectiveConfig === context._maneuverConfig ? { ...context._maneuverConfig } : effectiveConfig;
          effectiveConfig.secondaryRoll = null;
          effectiveConfig.ongoingEffect = null;
        }
        // NOTE: ongoingEffect veto is pre-wired here for when ManeuverEffectProcessor
        // gains ongoing effect support. Currently process() only handles secondaryRoll/selfEffect.
        if (vetoedFields.has("ongoingEffect")) {
          effectiveConfig = effectiveConfig === context._maneuverConfig ? { ...context._maneuverConfig } : effectiveConfig;
          effectiveConfig.ongoingEffect = null;
          CombatTrace.log("veto", "vetoed-ongoingEffect", { actorName: actor.name, maneuverId: context.maneuverId });
        }

        try {
          const maneuverEffects = await ManeuverEffectProcessor.process(
            effectiveConfig, result, actor, target, context
          );
          if (maneuverEffects) {
            result.maneuverEffects = maneuverEffects;
            CombatTrace.log("effect", "maneuver-effects-processed", {
              actorName: actor.name,
              secondaryRoll: maneuverEffects.secondaryRollResult ? { failed: maneuverEffects.secondaryRollResult.failed, condition: maneuverEffects.secondaryRollResult.conditionApplied } : null,
              selfEffect: maneuverEffects.selfEffectApplied ? { condition: maneuverEffects.selfEffectApplied.conditionApplied } : null,
            });
          }
        } catch (err) {
          CombatTrace.log("error", "maneuver-effect-error", { actorName: actor.name, error: err.message });
          console.error("WodCombatManager | ManeuverEffectProcessor error:", err);
        }
      }

      // 5e. STORY-087: Multi-phase resolution (Feint, Great Blow)
      // Phase 2 only triggers if phase 1 succeeded (netSuccesses > 0)
      // STORY 9-5: Skip if secondPhase is vetoed
      if (result && !result.error && (result.netSuccesses ?? 0) > 0
          && context._maneuverConfig?.secondPhase && context._maneuverConfig?.twoAction
          && !vetoedFields.has("secondPhase")) {
        const target = context.target ?? context.targetActor;
        try {
          const phase2Ctx = ManeuverEffectProcessor.buildSecondPhaseContext(
            context._maneuverConfig.secondPhase, result, actor, context
          );
          if (phase2Ctx && target) {
            // Route phase 2 through CombatResolver for full damage pipeline
            const registry = game.wod?.actions;
            const actionHandler = registry?.has(actionId) ? registry.get(actionId) : null;
            const phase2Context = {
              ...context,
              pool: phase2Ctx.pool,
              difficulty: phase2Ctx.difficulty,
              // The GM's Round Review / pause adjustment was for phase 1's roll; the resolver
              // applies overrides last, so carrying them over replaced phase 2's own pool/diff.
              poolOverride: undefined,
              difficultyOverride: undefined,
              isPhase2: true,
              phase1Result: result,
              _defenseStrategy: async (defTarget, targetSnapshot, ctx) => {
                return WodCombatManager.#resolveDefense(defTarget, targetSnapshot, ctx, combat, registry);
              },
            };
            const phase2Result = await CombatResolver.resolve(actor, target, actionHandler, phase2Context);
            result.phase2 = {
              ...phase2Ctx,
              result: phase2Result,
              hit: (phase2Result?.netSuccesses ?? 0) > 0,
              miss: (phase2Result?.netSuccesses ?? 0) <= 0,
            };
            // Apply damage conditions from phase 2
            if (phase2Result?.healthUpdate && target) {
              await CombatConditionApplicator.applyFromResult(target, null, phase2Result.healthUpdate);
            }
          }
        } catch (err) {
          console.error("WodCombatManager | Multi-phase resolution error:", err);
        }
      }

      // STORY 9-5: Log secondPhase veto
      if (result && !result.error && (result.netSuccesses ?? 0) > 0
          && context._maneuverConfig?.secondPhase && context._maneuverConfig?.twoAction
          && vetoedFields.has("secondPhase")) {
        CombatTrace.log("veto", "vetoed-secondPhase", { actorName: actor.name, maneuverId: context.maneuverId });
      }

      // 5d. STORY-084: Record combat memory (cooldowns, last action)
      if (result && !result.error && actor.setFlag) {
        try {
          const maneuverId = context.maneuverId;
          const currentRound = game.combat?.round ?? 0;
          // Record last action
          await CombatMemory.set(actor, "lastAction", { actionId, maneuverId: maneuverId ?? null, round: currentRound });
          // Record cooldown if maneuver has cooldownTurns
          // STORY 11-5: cooldownKey allows shared cooldown across related maneuvers (e.g., kiaijutsu modes)
          if (maneuverId && context._maneuverConfig?.cooldownTurns) {
            const cooldowns = CombatMemory.get(actor).cooldowns ?? {};
            const cdKey = context._maneuverConfig.cooldownKey ?? maneuverId;
            cooldowns[cdKey] = currentRound;
            cooldowns[maneuverId] = currentRound; // Also record under own ID for individual tracking
            await CombatMemory.set(actor, "cooldowns", cooldowns);
          }
          // Generic persistWhile invalidation: remove effects whose persistWhile doesn't include this action
          await WodCombatManager.#invalidatePersistWhileEffects(actor, actionId, maneuverId);
          // STORY-085: Reading Opponent — store net successes as bonus in CombatMemory
          if (maneuverId === "reading-opponent" && (result.netSuccesses ?? 0) > 0) {
            const target = context.target ?? context.targetActor;
            const memory = CombatMemory.get(actor);
            await CombatMemory.set(actor, "accumulators", {
              ...(memory.accumulators ?? {}),
              readingOpponent: { bonus: result.netSuccesses, targetId: target?.id ?? null },
            });
          }
        } catch (err) {
          console.error("WodCombatManager | CombatMemory recording error:", err);
        }
      }

      // 6. Emit hook
      await WodHooks.callSequential(WOD_HOOKS.ACTION_RESOLVED, {
        combatant, actionId, context, result,
      });

      return result;
    } catch (err) {
      // Error handling — report to GM chat, do not crash
      console.error("WodCombatManager.resolveAction error:", err);
      ui.notifications.error(`Combat error: ${err.message}`);
      return { error: err.message };
    }
  }

  /**
   * Get valid actions for a combatant.
   * @param {Object} combatant
   * @returns {string[]}
   */
  static getValidActions(combatant) {
    const actor = combatant.actor ?? combatant;
    const registry = game.wod?.actions;
    if (!registry) return [];
    return ActionValidator.getValidActions(CombatSnapshot.from(actor), registry);
  }

  /**
   * Start a combatant's turn.
   * @param {Object} combatant
   */
  static async startTurn(combatant) {
    await WodHooks.callSequential(WOD_HOOKS.TURN_STARTED, { combatant });
  }

  /**
   * End a combatant's turn.
   * Clears turn-scoped conditions (Stunned), advances initiative.
   * @param {Object} combatant
   */
  static async endTurn(combatant) {
    // Turn-scoped conditions (Stunned...) expire in ConditionLifecycle when the turn advances,
    // however it is advanced - and never in the same round they were applied.
    await WodHooks.callSequential(WOD_HOOKS.TURN_ENDED, { combatant });
  }

  /**
   * Abort current action to a reaction (costs Willpower).
   * @param {Object} combatant
   * @param {string} reactionId — e.g., "dodge"
   * @param {Object} [context={}]
   * @returns {Promise<Object|null>}
   */
  static async abortAction(combatant, reactionId, context = {}) {
    const registry = game.wod?.actions;
    if (!registry) return null;

    if (!ActionValidator.isAbortReactionValid(reactionId, registry)) {
      return { error: `"${reactionId}" is not a valid abort reaction` };
    }

    return WodCombatManager.resolveAction(combatant, {
      ...context,
      actionId: reactionId,
      isAbortReaction: true,
    });
  }

  // =========================================================================
  // Queue-based round resolution (STORY-060)
  // =========================================================================

  /**
   * Queue an offensive action declaration for end-of-round resolution.
   * Called by the action palette instead of resolveAction().
   *
   * @param {Object} combatant — WodCombatant
   * @param {Object} context — { actionId, target, position, numOpponents, fireMode, ... }
   * @returns {Promise<ActionDeclaration>} — the stored declaration
   */
  static async queueAction(combatant, context = {}) {
    const combat = game.combat;
    if (!combat) throw new Error("No active combat");

    const actor = combatant.actor ?? combatant;
    const actionId = context.actionId;
    const registry = game.wod?.actions;

    // Validate action is available (skip for pass/move — always valid)
    if (registry && actionId && !["pass", "move"].includes(actionId)) {
      const snapshot = CombatSnapshot.from(actor);
      const validActions = ActionValidator.getValidActions(snapshot, registry);
      if (!validActions.includes(actionId)) {
        return { error: `Action "${actionId}" is not valid for this combatant` };
      }
    }

    // Build attack context from action handler (computes real pool)
    const snapshot = CombatSnapshot.from(actor);
    const actionHandler = registry?.has(actionId) ? registry.get(actionId) : null;
    const attackCtx = (actionHandler?.buildAttackContext ?? actionHandler?.buildContext)?.(snapshot, context) ?? {};

    // Resolve target
    const target = context.target ?? context.targetActor ?? null;
    // Token-aware: unlinked tokens of the same NPC share one actor id
    const targetCombatant = target ? findCombatantForActor(combat, target) : null;

    const declaration = {
      id: foundry.utils.randomID?.() ?? `decl-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      combatantId: combatant.id,
      actorId: actor.id,
      actionId,
      targetCombatantId: targetCombatant?.id ?? null,
      targetActorId: target?.id ?? null,

      // Computed attack parameters
      // When a maneuver is selected, maneuver's values override action handler defaults
      pool: context.maneuverId ? (context.pool ?? attackCtx.pool ?? 0) : (attackCtx.pool ?? context.pool ?? 0),
      difficulty: context.maneuverId ? (context.difficulty ?? attackCtx.difficulty ?? 6) : (attackCtx.difficulty ?? context.difficulty ?? 6),
      weaponRating: context.maneuverId ? (context.weaponRating ?? 0) : (attackCtx.damageBase ?? attackCtx.weaponRating ?? context.weaponRating ?? 0),
      damageType: context.maneuverId ? (context.damageType ?? attackCtx.damageType ?? "B") : (attackCtx.damageType ?? context.damageType ?? "B"),
      attackType: attackCtx.attackType ?? context.attackType ?? "melee",
      attackerName: actor.name ?? "Unknown",

      // Context modifiers
      position: context.position ?? "normal",
      numOpponents: context.numOpponents ?? 1,
      fireMode: context.fireMode ?? "single",
      // The weapon / weapon profile chosen on the palette ("itemId" or "itemId:profileId")
      weaponKey: context.weaponKey ?? attackCtx.weaponKey ?? null,
      weaponName: attackCtx.weaponName ?? null,
      // Dice / difficulty changes to this exchange's rolls (magic etc.). A player's are requests
      // the GM approves in the Round Review; the GM's apply as entered. This action only.
      rollAdjustments: buildAdjustments(context.rollAdjustments, { byGm: game.user?.isGM === true, kind: "attack" }),

      // Split action tracking
      actionIndex: context.actionIndex ?? 0,
      declaredActionCount: context.declaredActionCount ?? 1,
      allocatedPool: context.allocatedPool ?? null,

      // Maneuver identity (Epic 9 — STORY-092)
      maneuverId: context.maneuverId ?? null,
      maneuverLabel: context.maneuverLabel ?? null,
      specialEffects: context.specialEffects ?? [],

      // Tier 3 fields (Epic 8 — stored for post-resolution processing)
      appliesEffect: context.appliesEffect ?? null,
      appliesEffectToSelf: context.appliesEffectToSelf ?? null,
      damageTypeChoice: context.damageTypeChoice ?? null,
      secondaryRoll: context.secondaryRoll ?? null,
      selfEffect: context.selfEffect ?? null,
      ongoingEffect: context.ongoingEffect ?? null,
      armorInteraction: context.armorInteraction ?? null,
      damageUsesTargetStat: context.damageUsesTargetStat ?? null,
      addsSuccessesToDamage: context.addsSuccessesToDamage ?? false,
      secondPhase: context.secondPhase ?? null,
      cooldownTurns: context.cooldownTurns ?? null,
      dodgeDoesNotReduceDamageBonus: context.dodgeDoesNotReduceDamageBonus ?? false, // STORY-11.2 (was dropped → exception never fired)
      isPreparation: context.isPreparation ?? false,
      twoAction: context.twoAction ?? false,
      contestedAgainst: context.contestedAgainst ?? null,
      defenseType: context.defenseType ?? null,
      isDesperateDefense: context.isDesperateDefense ?? false,

      // Metadata
      initiative: combatant.initiative ?? 0,
      declaredInRound: combat.round ?? 0,
      fullPool: context.fullPool ?? false,
    };

    CombatLogger.queue("queueAction", {
      actor: actor.name, combatantId: combatant.id, actionId, pool: declaration.pool,
      difficulty: declaration.difficulty, targetId: declaration.targetActorId, initiative: declaration.initiative,
    });

    // M20: a mundane shield occupies a hand — no two-handed weapons while it's equipped
    if (actionId === "attack-melee" || actionId === "attack-ranged") {
      const shield = snapshot.capabilities?.shield;
      const kind = actionId === "attack-melee" ? "melee" : "ranged";
      const weapon = selectWeapon(snapshot.items ?? [], kind, declaration.weaponKey ?? null);
      if (shield?.occupiesHand && weapon && isTwoHanded(weapon.system)) {
        return { error: `${weapon.label} needs both hands, and ${shield.name} is in one of them. Unequip the shield or pick another weapon.` };
      }
    }

    // Burst / full auto / strafing need a gun that can do it right now (RAT 3+, AUTO, rounds
    // loaded) — same rules the maneuver picker greys rows out with.
    if (actionId === "attack-ranged" && declaration.fireMode && declaration.fireMode !== "single") {
      const { isGun, weaponName, reasons } = fireModeReasons(actor, declaration.weaponKey ?? null);
      const why = !isGun ? `${weaponName ?? "This weapon"} isn't a gun` : reasons[declaration.fireMode];
      if (why || !(declaration.fireMode in reasons)) {
        return { error: `Can't fire ${declaration.fireMode}: ${why ?? "unknown fire mode"}` };
      }
    }

    // M20 strafing: one full-auto burst hosed across several targets (the first is the main target)
    if (declaration.fireMode === "strafe") {
      const seen = new Set();
      declaration.strafeTargets = [target, ...(context.strafeTargets ?? [])]
        .filter(Boolean)
        .map(t => ({ actor: t, combatant: findCombatantForActor(combat, t) }))
        .filter(({ combatant: c }) => c && !seen.has(c.id) && seen.add(c.id))
        .map(({ actor: t, combatant: c }) => ({ combatantId: c.id, actorId: t.id, name: c.name ?? t.name }));
      if (declaration.strafeTargets.length < 2) {
        return { error: game.i18n?.localize?.("WODSYSTEM.Combat.Strafe.NeedTargets") ?? "Strafing needs two or more targets." };
      }
    }

    // Full-turn actions (reloading a revolver without a speed-loader): nothing else that turn
    const alreadyDeclared = actor.getFlag?.("wodsystem", "combatDeclarations") ?? [];
    const fullTurnMsg = game.i18n?.localize?.("WODSYSTEM.Combat.Action.FullTurnReload") ?? "Reloading without a speed-loader takes the whole turn.";
    if (alreadyDeclared.some(d => d.fullTurn)) return { error: fullTurnMsg };
    if (actionId === "reload") {
      const weapon = equippedRangedWeapon(snapshot.items ?? [], context.weaponKey ?? null);
      const outcome = weapon ? reload(weapon.system) : { error: "none" };
      if (outcome.error) {
        const reason = { full: `${weapon?.name} is already full`, "no-spares": `No spare clips left for ${weapon?.name}`,
          "no-clip": `${weapon?.name} doesn't use a clip` }[outcome.error] ?? "Nothing to reload";
        return { error: reason };
      }
      declaration.weaponKey = weapon.key ?? null;
      declaration.weaponName = weapon.name ?? null;
      if (outcome.fullTurn) {
        if (alreadyDeclared.length > 0 || actor.getFlag?.("wodsystem", "defenseIntent")) return { error: fullTurnMsg };
        declaration.fullTurn = true;
      }
    }

    // Store on actor flags — players CAN write to their own actor (no sockets needed)
    const existing = actor.getFlag?.("wodsystem", "combatDeclarations") ?? [];
    existing.push(declaration);
    await actor.setFlag("wodsystem", "combatDeclarations", existing);
    await WodCombatManager.applySplit(combat, actor);

    // Emit hook
    await WodHooks.callSequential(WOD_HOOKS.ATTACK_DECLARED, { combatant, declaration });

    // Check if all combatants have declared
    WodCombatManager.#checkAllDeclared(combat);

    return declaration;
  }

  /**
   * Queue a defense intent declaration.
   * Records WHAT defense type and pool — NOT who to defend against (that's at resolution time).
   *
   * @param {Object} combatant — WodCombatant (the defender)
   * @param {string} defenseActionId — "dodge", "block", "parry", "desperate-defense"
   * @param {Object} [options={}]
   * @returns {Promise<DefenseDeclaration>}
   */
  static async queueDefense(combatant, defenseActionId, options = {}) {
    const combat = game.combat;
    if (!combat) throw new Error("No active combat");

    const actor = combatant.actor ?? combatant;
    const registry = game.wod?.actions;

    // Validate defense is available
    if (registry) {
      const snapshot = CombatSnapshot.from(actor);
      const validActions = ActionValidator.getValidActions(snapshot, registry);
      // STORY-077: Validate "defense" action (maneuver IDs accepted for backward compat)
      if (!validActions.includes("defense") && !validActions.includes(defenseActionId)) {
        return { error: `Defense is not valid for this combatant (${defenseActionId})` };
      }
    }

    // Compute defense pool from snapshot. Base pool only: the wound penalty is applied once,
    // when the defense is rolled (WoundPenaltyProvider) - subtracting it here doubled it.
    const snapshot = CombatSnapshot.from(actor);
    // A defense declared now is one of the character's actions: if they declared others,
    // applySplit() divides the lowest pool between them (R09).
    const pool = WodCombatManager.defensePoolFor(snapshot, defenseActionId);
    const difficulty = defenseActionId === "countermagick" ? 7 : 6;

    const declaration = {
      id: foundry.utils.randomID?.() ?? `def-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      combatantId: combatant.id,
      actorId: actor.id,
      defenseActionId,
      maneuverId: defenseActionId, // STORY-092: defense maneuver identity
      pool: options.appliesEffect ? 0 : pool, // Cover: no roll
      difficulty: options.appliesEffect ? 0 : difficulty,
      isDesperateDefense: defenseActionId === "desperate-defense",
      appliesEffect: options.appliesEffect ?? null, // STORY-095: Cover effect
      declaredInRound: combat.round ?? 0,
      // Dice / difficulty changes for this defender's exchanges (own defense and soak, or the
      // incoming attack and damage). Player requests wait for GM approval in the Round Review.
      rollAdjustments: buildAdjustments(options.rollAdjustments, { byGm: game.user?.isGM === true, kind: "defense" }),
    };

    CombatLogger.queue("queueDefense", {
      actor: actor.name, combatantId: combatant.id, defenseActionId, pool, difficulty,
      isDesperateDefense: declaration.isDesperateDefense,
    });

    // A full-turn reload leaves no room for a defense
    if ((actor.getFlag?.("wodsystem", "combatDeclarations") ?? []).some(d => d.fullTurn)) {
      return { error: game.i18n?.localize?.("WODSYSTEM.Combat.Action.FullTurnReload") ?? "Reloading without a speed-loader takes the whole turn." };
    }

    // Store on actor flags — players CAN write to their own actor
    await actor.setFlag("wodsystem", "defenseIntent", declaration);
    await WodCombatManager.applySplit(combat, actor);

    // Emit hook
    await WodHooks.callSequential(WOD_HOOKS.DEFENSE_DECLARED, { combatant, declaration });

    return declaration;
  }

  /**
   * Distance between two combatants' tokens in yards (scene grid, diagonal rule, elevation).
   * Needs the scene on the GM's canvas; null when it can't be measured (range rules then skip).
   * Public + static so tests can stand in for the canvas.
   */
  static measureYards(combat, attacker, target) {
    try {
      const scene = combat?.scene ?? game.scenes?.active ?? null;
      if (!SceneGeometry.isViewed(scene)) return null;
      const a = attacker.token ?? findTokenForActor(scene, attacker.actor);
      const b = target.token ?? findTokenForActor(scene, target.actor);
      if (!a || !b) return null;
      const meters = SceneGeometry.for(scene).distanceMeters({ tokenDoc: a }, { tokenDoc: b });
      return Number.isFinite(meters) ? metersToYards(meters) : null;
    } catch (err) {
      console.warn("WoD | range measurement unavailable", err);
      return null;
    }
  }

  /**
   * Ask the GM whether a character dodging gunfire has cover within reach (table ruling:
   * dodging bullets means diving behind something). Public so tests and other UIs can replace it.
   * @returns {Promise<boolean>}
   */
  static askCoverInReach({ defenderName, attackerName } = {}) {
    if (typeof Dialog === "undefined" || typeof Dialog.confirm !== "function") return Promise.resolve(true);
    const esc = (v) => foundry.utils.escapeHTML?.(String(v ?? "")) ?? String(v ?? "");
    return Dialog.confirm({
      title: game.i18n.localize("WODSYSTEM.Combat.DodgeCover.Title"),
      content: `<p>${game.i18n.format("WODSYSTEM.Combat.DodgeCover.Question", { defender: esc(defenderName), attacker: esc(attackerName) })}</p>`
        + `<p class="hint">${game.i18n.localize("WODSYSTEM.Combat.DodgeCover.Hint")}</p>`,
      yes: () => true,
      no: () => false,
      defaultYes: true,
    }).then(r => r === true).catch(() => true);
  }

  /** Do the two combatants' tokens touch on the grid (side or corner)? Public for tests. */
  static tokensAdjacent(combat, attacker, target) {
    try {
      const scene = combat?.scene ?? game.scenes?.active ?? null;
      const a = attacker.token ?? findTokenForActor(scene, attacker.actor);
      const b = target.token ?? findTokenForActor(scene, target.actor);
      const gridSize = scene?.grid?.size ?? globalThis.canvas?.grid?.size;
      if (!a || !b || !gridSize) return false;
      const rect = (t) => ({ x: t.x, y: t.y, w: (t.width ?? 1) * gridSize, h: (t.height ?? 1) * gridSize, elevation: t.elevation });
      return tokensTouch(rect(a), rect(b), gridSize, scene?.grid?.distance ?? 1);
    } catch {
      return false;
    }
  }

  /**
   * Rounds the equipped ranged weapon fires for this fire mode, or why it can't fire.
   * @returns {{ rounds: number, weaponId?: string, loaded?: number } | { error: string }}
   */
  static #shotAmmo(snapshot, fireMode, weaponKey = null) {
    const weapon = equippedRangedWeapon(snapshot.items ?? [], weaponKey);
    if (!weapon) return { rounds: 0 };
    const shot = roundsForShot(weapon.system, fireMode ?? "single");
    if (shot.error) {
      const name = weapon.name ?? "Weapon";
      const reason = {
        empty: `${name} is empty — reload first`,
        burst: `${name} needs 3 rounds for a burst`,
        autofire: `${name} needs at least half a clip for full-auto`,
      }[shot.error] ?? `${name} can't fire`;
      return { error: reason };
    }
    return { rounds: shot.rounds, weaponId: weapon._id ?? weapon.id, profileId: weapon.profileId ?? null, loaded: loadedRounds(weapon.system) };
  }

  static async #spendAmmo(actor, shot) {
    const item = actor.items?.get?.(shot.weaponId);
    if (!item?.update) return;
    const ammo = Math.max(0, shot.loaded - shot.rounds);
    // A weapon profile has its own clip
    await item.update(clipUpdate(item.system, shot.profileId, { ammo }));
    CombatTrace.log("resolution", "ammo-spent", { actorName: actor.name, weapon: item.name, spent: shot.rounds, left: ammo });
  }

  /** Reload action: one clip (or speed-loader) in, as one action. */
  static async #resolveReload(actor, snapshot, weaponKey = null) {
    const weapon = equippedRangedWeapon(snapshot.items ?? [], weaponKey);
    if (!weapon) return { error: "No ranged weapon equipped" };
    const outcome = reload(weapon.system);
    if (outcome.error) {
      const reason = {
        "no-clip": `${weapon.name} doesn't use a clip`,
        full: `${weapon.name} is already full`,
        "no-spares": `No spare clips left for ${weapon.name}`,
      }[outcome.error] ?? "Can't reload";
      return { error: reason };
    }
    const item = actor.items?.get?.(weapon._id ?? weapon.id);
    const changes = { ammo: outcome.ammo };
    if (outcome.spare_clips !== undefined) changes.spare_clips = outcome.spare_clips;
    if (item?.update) await item.update(clipUpdate(item.system, weapon.profileId ?? null, changes));
    CombatTrace.log("resolution", "reload", { actorName: actor.name, weapon: weapon.name, ...outcome });
    return { actionId: "reload", resolved: true, weaponName: weapon.name, ammo: outcome.ammo, spareClips: outcome.spare_clips ?? null };
  }

  /**
   * Base (unpenalised) defense pool for a defensive action.
   * @param {Object} snapshot - CombatSnapshot
   * @param {string} defenseActionId - dodge | block | parry | desperate-defense | countermagick
   * @returns {number}
   */
  static defensePoolFor(snapshot, defenseActionId) {
    const dex = snapshot.system?.attributes?.dexterity ?? 0;
    const athletics = snapshot.system?.abilities?.athletics ?? 0;
    const brawl = snapshot.system?.abilities?.brawl ?? 0;
    const melee = snapshot.system?.abilities?.melee ?? 0;
    const arete = snapshot.capabilities?.aretePool ?? snapshot.system?.arete ?? 0;
    const poolMap = {
      "dodge": dex + athletics,
      "block": dex + brawl,
      "parry": dex + melee,
      "shield-block": snapshot.capabilities?.shield ? dex + melee : 0,
      "desperate-defense": dex + Math.max(athletics, brawl),
      "countermagick": arete,
    };
    return Math.max(0, poolMap[defenseActionId] ?? 0);
  }

  /**
   * R28 Abort: the defensive actions a character can switch to against this attack.
   * Dodge always; Block and Parry only against hand-to-hand; Parry needs a melee weapon.
   * @returns {Array<{id:string, label:string, pool:number, difficulty:number}>}
   */
  static abortDefenseOptions(snapshot, attackType) {
    const options = [{ id: "dodge", label: "Dodge" }];
    if (attackType !== "ranged") {
      options.push({ id: "block", label: "Block" });
      const hasMeleeWeapon = snapshot.items?.some(i =>
        i.type === "weapon" && i.system?.equipped && (i.system?.weapon_category?.startsWith("melee-") ?? false));
      if (hasMeleeWeapon) options.push({ id: "parry", label: "Parry" });
    }
    // M20: a shield blocks hand-to-hand attacks and projectiles alike
    if (snapshot.capabilities?.shield) options.push({ id: "shield-block", label: "Shield Block" });
    return options.map(o => ({
      ...o,
      pool: WodCombatManager.defensePoolFor(snapshot, o.id),
      difficulty: o.id === "dodge" ? dodgeDifficulty(attackType) : 6,
    }));
  }

  /**
   * R28: pay the cost of aborting - 1 Willpower point, or a Willpower roll (diff 6).
   * @returns {Promise<boolean>} true when the abort succeeded
   */
  static async #payAbortCost(actor, choice) {
    const wp = actor.system?.miscellaneous?.willpower?.temporary
      ?? actor.system?.miscellaneous?.willpower?.permanent ?? 0;
    if (choice.spendWillpower) {
      if (wp <= 0) return false;
      await actor.update({ "system.miscellaneous.willpower.temporary": wp - 1 });
      return true;
    }
    if (choice.rollWillpower) {
      const wpRoll = await WodDicePool.roll({ pool: wp, difficulty: 6, rollType: "willpower", actor });
      return (wpRoll?.successes ?? 0) > 0;
    }
    return false;
  }

  /**
   * R28: an attack is about to land on someone who declared an action but has not acted yet.
   * Offer to abort that action into a defense. The GM answers for the defender (no sockets).
   * @returns {Promise<{intent:Object, preResolvedDefense:Object}|{failed:true}|null>}
   *   null = declined (keeps their action); failed = cost not paid / roll failed (keeps their action)
   */
  static async #offerAbortToDefense(targetActor, targetCombatantId, declaration, pendingAction, registry) {
    const snapshot = CombatSnapshot.from(targetActor);
    const options = WodCombatManager.abortDefenseOptions(snapshot, declaration.attackType ?? "melee");
    if (options.length === 0) return null;
    const wp = targetActor.system?.miscellaneous?.willpower?.temporary
      ?? targetActor.system?.miscellaneous?.willpower?.permanent ?? 0;

    const choice = await WodDefenseTargetDialog.prompt({
      defenderName: targetActor.name ?? "Defender",
      attackerName: declaration.attackerName ?? "Attacker",
      attackType: declaration.attackType ?? "melee",
      defenseActionId: options[0].id,
      defensePool: options[0].pool,
      defenseDifficulty: options[0].difficulty,
      defenseOptions: options,
      abortedActionLabel: pendingAction?.maneuverLabel ?? pendingAction?.actionId ?? null,
      requiresAbort: true,
      defenderWillpower: wp,
      timeout: WodSettings.defenseTimeout ?? 30,
    });
    if (!choice?.defend) return null;

    const paid = await WodCombatManager.#payAbortCost(targetActor, choice);
    CombatTrace.log("resolution", "abort-to-defense", {
      actorName: targetActor.name, defense: choice.defenseActionId ?? options[0].id,
      cost: choice.spendWillpower ? "willpower-point" : "willpower-roll", succeeded: paid,
    });
    if (!paid) return { failed: true };

    const chosen = options.find(o => o.id === choice.defenseActionId) ?? options[0];
    const poolAbilities = WodCombatManager.#defensePoolAbilities(chosen.id, chosen.id, registry, snapshot);
    const spec = detectSpecialtyFromPool(snapshot, poolAbilities);
    const intent = {
      combatantId: targetCombatantId, actorId: targetActor.id,
      defenseActionId: chosen.id, maneuverId: chosen.id,
      pool: chosen.pool, difficulty: chosen.difficulty, fromAbort: true,
    };
    return {
      intent,
      preResolvedDefense: {
        actionId: chosen.id, pool: chosen.pool, difficulty: chosen.difficulty,
        specialty: spec.specialty, specialtySource: spec.specialty ? spec : undefined,
      },
    };
  }

  /**
   * Get the action queue for a combat by reading all combatants' actor flags.
   * @param {Combat} combat
   * @returns {ActionDeclaration[]}
   */
  static getActionQueue(combat) {
    const queue = [];
    combat?.combatants?.forEach?.(c => {
      const decls = c.actor?.getFlag?.("wodsystem", "combatDeclarations") ?? [];
      queue.push(...decls);
    });
    return queue;
  }

  /**
   * Get defense intent declarations by reading all combatants' actor flags.
   * @param {Combat} combat
   * @returns {DefenseDeclaration[]}
   */
  static getDefenseIntents(combat) {
    const intents = [];
    combat?.combatants?.forEach?.(c => {
      const intent = c.actor?.getFlag?.("wodsystem", "defenseIntent");
      if (intent) intents.push(intent);
    });
    return intents;
  }

  /**
   * Remove a queued action declaration by ID from the actor's flags.
   * @param {Combat} combat
   * @param {string} declarationId
   */
  static async removeQueuedAction(combat, declarationId) {
    // Find which actor has this declaration and remove it
    const combatants = [];
    combat?.combatants?.forEach?.(c => combatants.push(c));
    for (const c of combatants) {
      const decls = c.actor?.getFlag?.("wodsystem", "combatDeclarations") ?? [];
      const filtered = decls.filter(d => d.id !== declarationId);
      if (filtered.length !== decls.length && c.actor) {
        await c.actor.setFlag("wodsystem", "combatDeclarations", filtered);
        await WodCombatManager.applySplit(combat, c.actor);
        break;
      }
    }
  }

  /**
   * Remove a defense intent by combatant's actor.
   * @param {Combat} combat
   * @param {string} combatantId
   */
  static async removeDefenseIntent(combat, combatantId) {
    const combatant = combat?.combatants?.get?.(combatantId) ?? combat?.combatants?.find?.(c => c.id === combatantId);
    if (combatant?.actor) {
      await combatant.actor.unsetFlag("wodsystem", "defenseIntent");
      await WodCombatManager.applySplit(combat, combatant.actor);
    }
  }

  // =========================================================================
  // Multiple actions — R09 split pool
  // =========================================================================

  /**
   * The actions a character has declared this round that share one dice pool, in order:
   * queued actions, then a declared defense. Desperate Defense and Cover aren't split
   * (Desperate Defense is the whole turn; Cover rolls nothing).
   */
  static #splitSlots(actor) {
    const decls = actor?.getFlag?.("wodsystem", "combatDeclarations") ?? [];
    const slots = decls
      .filter(d => d.actionId !== "pass" && d.actionId !== "move")
      .map(d => ({ kind: "action", id: d.id, label: d.maneuverLabel ?? d.actionId, native: d.nativePool ?? d.pool ?? 0 }));
    const defense = actor?.getFlag?.("wodsystem", "defenseIntent");
    if (defense && !defense.isDesperateDefense && !defense.appliesEffect) {
      slots.push({ kind: "defense", id: defense.id, label: defense.defenseActionId, native: defense.nativePool ?? defense.pool ?? 0 });
    }
    return slots;
  }

  /**
   * Current split for a character (read-only — for the palette).
   * @returns {{ basePool:number, allocation:number[], isSplit:boolean, customValid:boolean, slots:Object[], fullPool:boolean }}
   */
  static computeSplit(combat, actor) {
    const slots = WodCombatManager.#splitSlots(actor);
    let combatant = null;
    try { combatant = findCombatantForActor(combat, actor); } catch { /* partial combat (tests, mid-teardown) */ }
    const fullPool = !!(actor?.getFlag?.("wodsystem", "fullPoolMultipleActions")
      || combatant?.getFlag?.("wodsystem", "fullPoolMultipleActions")
      || combatant?.flags?.wodsystem?.fullPoolMultipleActions);
    const custom = actor?.getFlag?.("wodsystem", "splitAllocation") ?? null;
    const split = MultipleActionCalculator.splitPools(slots.map(s => s.native), custom, { fullPool });
    return { ...split, slots, fullPool };
  }

  /**
   * Recompute the split and store each action's dice on its declaration (allocatedPool),
   * so Round Review and resolution use them. A single action keeps its full pool.
   */
  static async applySplit(combat, actor) {
    if (!actor?.getFlag || !actor?.setFlag) return null;
    const split = WodCombatManager.computeSplit(combat, actor);
    const byId = new Map(split.slots.map((s, i) => [s.id, split.isSplit ? split.allocation[i] : null]));

    const decls = actor.getFlag("wodsystem", "combatDeclarations") ?? [];
    let changed = false;
    const updated = decls.map(d => {
      if (!byId.has(d.id)) return d;
      const nativePool = d.nativePool ?? d.pool ?? 0;
      const allocatedPool = byId.get(d.id);
      if (d.nativePool === nativePool && d.allocatedPool === allocatedPool) return d;
      changed = true;
      return { ...d, nativePool, allocatedPool };
    });
    if (changed) await actor.setFlag("wodsystem", "combatDeclarations", updated);

    const defense = actor.getFlag("wodsystem", "defenseIntent");
    if (defense && byId.has(defense.id)) {
      const nativePool = defense.nativePool ?? defense.pool ?? 0;
      const allocatedPool = byId.get(defense.id);
      if (defense.nativePool !== nativePool || defense.allocatedPool !== allocatedPool) {
        await actor.setFlag("wodsystem", "defenseIntent", { ...defense, nativePool, allocatedPool });
      }
    }
    return split;
  }

  /**
   * Spend (or take back) the Willpower point that ignores wound penalties for this round.
   * Taking it back refunds the point — only possible before the round resolves.
   * @returns {Promise<{ok: boolean, error?: string}>}
   */
  static async setIgnoreWounds(actor, on, combat = game.combat) {
    if (!actor || !combat?.started) return { ok: false, error: "No combat running" };
    const active = woundsIgnoredThisRound(actor, combat);
    if (!!on === active) return { ok: true };
    const wp = getSpendableWillpower(actor);
    if (on) {
      if (!wp || wp.current <= 0) return { ok: false, error: game.i18n?.localize?.("WODSYSTEM.RollDialog.NoWillpowerLeft") ?? "No Willpower left" };
      await actor.update({ [wp.path]: wp.current - 1 });
      await actor.setFlag("wodsystem", IGNORE_WOUNDS_FLAG, { combatId: combat.id, round: combat.round });
    } else {
      if (wp) await actor.update({ [wp.path]: Math.min(wp.permanent || Infinity, wp.current + 1) });
      await actor.unsetFlag("wodsystem", IGNORE_WOUNDS_FLAG);
    }
    CombatTrace.log("resolution", "ignore-wounds", { actorName: actor.name, on: !!on, round: combat.round });
    return { ok: true };
  }

  /**
   * The player's own division of the split dice (palette spinners). Stored per round;
   * ignored (even split used) unless it adds up to the base pool.
   * @returns {Promise<Object>} the resulting split
   */
  static async setSplitAllocation(combat, actor, allocation) {
    await actor.setFlag("wodsystem", "splitAllocation", allocation.map(v => Math.max(0, parseInt(v, 10) || 0)));
    return WodCombatManager.applySplit(combat, actor);
  }

  /**
   * Clear all queued actions and defense intents for the round.
   * GM clears all combatants' actor flags after resolution.
   * @param {Combat} combat
   */
  static async clearRoundQueue(combat) {
    const updates = [];
    combat?.combatants?.forEach?.(c => {
      if (c.actor) updates.push(c.actor);
    });
    for (const actor of updates) {
      try {
        await actor.setFlag("wodsystem", "combatDeclarations", []);
        await actor.unsetFlag("wodsystem", "defenseIntent");
        await actor.unsetFlag("wodsystem", "splitAllocation");
        await actor.unsetFlag("wodsystem", "fullPoolMultipleActions"); // Time 3: per turn
        await actor.unsetFlag("wodsystem", "drunkenStance");           // declared each round
      } catch { /* actor might not be accessible */ }
    }
  }

  // =========================================================================
  // Round Resolution Engine (STORY-062)
  // =========================================================================

  /**
   * Resolve all queued declarations for the current round.
   * Sequential, synchronous: each resolution can change game state,
   * and later resolutions see updated state via fresh snapshots.
   *
   * @param {Combat} combat
   * @param {Object} [options={}] — { adjustments: Map<declarationId, {pool, difficulty}>, pauseOn: Set<declarationId>, vetos: Map<declarationId, Set<string>>,
   *   onPause: async (info) => {pool, difficulty} | null — prompt for paused declarations (null = skip) }
   * @returns {Promise<RoundResult>}
   */
  /** Re-entrancy guard — prevents double resolution from overlapping UI triggers. */
  static _isResolving = false;

  static async resolveRound(combat, options = {}) {
    if (WodCombatManager._isResolving) {
      CombatTrace.log("resolution", "round-skipped-reentrant", { round: combat.round });
      return { round: combat.round ?? 0, resolutions: [], tickResults: [], skipped: true };
    }
    WodCombatManager._isResolving = true;
    try {

    const registry = game.wod?.actions;
    const queue = WodCombatManager.getActionQueue(combat);
    const defenseIntents = WodCombatManager.getDefenseIntents(combat);
    const adjustments = options.adjustments ?? new Map();
    const vetos = options.vetos ?? new Map();
    // Round Review decisions on roll adjustments: key (declaration id, or "defense:<combatantId>")
    // → the final entry list (player requests approved / denied, GM additions). Keys the GM
    // didn't touch keep their stored entries — pending player requests then don't apply.
    const rollAdjustmentDecisions = options.rollAdjustments ?? new Map();
    // Declarations the GM marked "Mass damage" in the Round Review (a location reliquary can
    // only be harmed by mass damage; explosives / area weapons count on their own)
    const massDamage = options.massDamage ?? new Set();
    const adjustmentsFor = (key, stored) => rollAdjustmentDecisions.get(key) ?? stored ?? [];

    CombatLogger.round("START", { round: combat.round, queueLength: queue.length, defenseIntents: defenseIntents.length });
    CombatTrace.log("resolution", "round-start", { round: combat.round, declarations: queue.length, defenses: defenseIntents.length });

    // Sort by REAL initiative descending (highest acts first — R01)
    // If reverseDeclarationOrder was ON, combatants have stored originalInitiative
    const sorted = [...queue].sort((a, b) => {
      const initA = a.initiative ?? 0;
      const initB = b.initiative ?? 0;
      return initB - initA;
    });

    // M20 strafing: one declaration, one attack roll, its successes split between the targets.
    // Each target becomes its own entry (own defense, range, soak); they share the roll.
    const strafeShared = new Map(); // declaration id → { roll }
    const expanded = sorted.flatMap(d => {
      if (d.fireMode !== "strafe" || !(d.strafeTargets?.length > 1)) return [d];
      strafeShared.set(d.id, { roll: null });
      return d.strafeTargets.map((t, i) => ({
        ...d, targetCombatantId: t.combatantId, targetActorId: t.actorId,
        strafeIndex: i, strafeCount: d.strafeTargets.length,
      }));
    });
    sorted.splice(0, sorted.length, ...expanded);

    const resolutions = [];
    const desperateDefenseCount = new Map(); // combatantId → number of attacks defended
    // R28 Abort: combatants who gave up their declared action to defend, and the defense
    // they switched to (it covers the rest of this round's attacks against them).
    const abortedCombatants = new Set();
    const abortDefenses = new Map(); // combatantId → defense intent

    for (const [declIndex, declaration] of sorted.entries()) {
      const combatant = combat.combatants?.get(declaration.combatantId);
      const actor = combatant?.actor;
      if (!actor) {
        resolutions.push(WodCombatManager.#skipResolution(declaration, "Combatant not found"));
        continue;
      }
      if (abortedCombatants.has(declaration.combatantId)) {
        resolutions.push(WodCombatManager.#skipResolution(declaration, "Aborted to defend"));
        continue;
      }

      // A strafe that botched hits no one else
      const strafe = strafeShared.get(declaration.id) ?? null;
      if (strafe?.roll?.botch && (declaration.strafeIndex ?? 0) > 0) {
        resolutions.push(WodCombatManager.#skipResolution(declaration, "Strafe botched"));
        continue;
      }

      // --- REVALIDATE ATTACKER with fresh snapshot ---
      const freshSnapshot = CombatSnapshot.from(actor);
      const healthDerived = freshSnapshot.system?.miscellaneous?.health?.derived
        ?? freshSnapshot.system?.health?.derived ?? {};

      if (healthDerived.isIncapacitated || healthDerived.isDead) {
        resolutions.push(WodCombatManager.#skipResolution(declaration, "Incapacitated"));
        continue;
      }
      // Action validity check removed — resolveAction() handles it (no duplication)

      // --- HANDLE pass/move ---
      if (declaration.actionId === "pass" || declaration.actionId === "move") {
        resolutions.push({
          declarationId: declaration.id, combatantId: declaration.combatantId,
          targetCombatantId: declaration.targetCombatantId, actionId: declaration.actionId,
          skipped: false, skipReason: null, attackRoll: null, defenseType: null,
          defenseRoll: null, defenseAborted: false, netSuccesses: 0, damageRoll: null,
          soakRoll: null, netDamage: 0, damageType: null, healthUpdate: null,
          isSwiftMode: false,
        });
        continue;
      }

      // --- MATCH DEFENSE ---
      const targetCombatant = combat.combatants?.get(declaration.targetCombatantId);
      const targetActor = targetCombatant?.actor;
      let preResolvedDefense = null;
      let defenseType = null;
      let defenseAborted = false;

      // --- RANGE (M20): measured now, from the tokens, so movement earlier this round counts ---
      let rangeInfo = null;
      if (declaration.actionId === "attack-ranged" && targetCombatant) {
        const weapon = equippedRangedWeapon(freshSnapshot.items ?? [], declaration.weaponKey ?? null);
        const distanceYards = WodCombatManager.measureYards(combat, combatant, targetCombatant);
        // Touching tokens (side or corner) are always point-blank
        const band = WodCombatManager.tokensAdjacent(combat, combatant, targetCombatant)
          ? "point-blank"
          : rangeBand(distanceYards, parseRangeYards(weapon?.system?.range));
        rangeInfo = { band, distanceYards, firearm: isFirearm(weapon?.system) };
        CombatTrace.log("resolution", "range-band", { actorName: actor.name, band, distanceYards, weapon: weapon?.name ?? null });
        if (band === "out-of-range") {
          resolutions.push(WodCombatManager.#skipResolution(declaration, `Out of range (${Math.round(distanceYards)} yd, max ${2 * parseRangeYards(weapon?.system?.range)} yd)`));
          continue;
        }
      }

      if (targetActor) {
        const targetId = declaration.targetCombatantId;
        const defenseIntent = defenseIntents.find(d => d.combatantId === targetId)
          ?? abortDefenses.get(targetId);

        // R28 Abort: the target declared an action but has not acted yet (lower initiative:
        // they declared knowing this attack comes first). They may give that action up to defend.
        // A defense declared as their action needs no abort; once they have acted, no abort.
        const pendingAction = !defenseIntent && !abortedCombatants.has(targetId)
          ? sorted.slice(declIndex + 1).find(d => d.combatantId === targetId && d.actionId !== "pass")
          : null;
        if (pendingAction) {
          const abort = await WodCombatManager.#offerAbortToDefense(targetActor, targetId, declaration, pendingAction, registry);
          if (abort?.intent) {
            abortedCombatants.add(targetId);
            abortDefenses.set(targetId, abort.intent);
            preResolvedDefense = abort.preResolvedDefense;
            defenseType = abort.intent.defenseActionId;
          } else if (abort?.failed) {
            defenseAborted = true; // could not pay: keeps their action, no defense
          }
        }

        if (defenseIntent) {
          // Fresh snapshot of defender to check if defense is still valid
          const targetSnapshot = CombatSnapshot.from(targetActor);
          const targetValid = registry ? ActionValidator.getValidActions(targetSnapshot, registry) : [];
          // P1-1 fix: Check both maneuver ID and "defense" action (maneuver IDs aren't in validActions)
          // Block and Parry can't stop gunfire or arrows: no prompt, no roll — only a dodge works
          const defenseStillValid = (targetValid.includes("defense") || targetValid.includes(defenseIntent.defenseActionId))
            && defenseWorksAgainst(defenseIntent.defenseActionId, declaration.attackType ?? "melee");

          if (defenseStillValid) {
            // P1-2 fix: Cover defense — apply effect directly, no roll needed
            if (defenseIntent.appliesEffect) {
              if (game.wod?.coreEffectsManager) {
                await game.wod.coreEffectsManager.enableCoreEffect(targetActor, defenseIntent.appliesEffect, "combat");
              }
              CombatTrace.log("effect", "cover-applied-round", { actorName: targetActor.name, effectId: defenseIntent.appliesEffect });
              defenseType = "cover";
              // Cover doesn't provide a defense roll — preResolvedDefense stays null
            } else if (defenseIntent.isDesperateDefense) {
              // Desperate Defense: auto-applies, degrades per attack (R04)
              const count = desperateDefenseCount.get(declaration.targetCombatantId) ?? 0;
              const degradedPool = Math.max(0, defenseIntent.pool - count);
              desperateDefenseCount.set(declaration.targetCombatantId, count + 1);

              // STORY 10-2: Compute defense specialty from defender's snapshot
              const defPoolAbilities = WodCombatManager.#defensePoolAbilities(defenseIntent.defenseActionId, defenseIntent.maneuverId, registry, targetSnapshot);
              const defSpecialty = detectSpecialtyFromPool(targetSnapshot, defPoolAbilities);

              preResolvedDefense = {
                actionId: defenseIntent.defenseActionId,
                pool: degradedPool,
                difficulty: defenseIntent.difficulty,
                specialty: defSpecialty.specialty,
                specialtySource: defSpecialty.specialty ? defSpecialty : undefined,
              };
              defenseType = defenseIntent.defenseActionId;
            } else {
              // Declared defense (it IS their action, or the defense they aborted to earlier
              // this round): free, no Willpower. Prompt only to confirm defending this attack.
              const dialogResult = await WodDefenseTargetDialog.prompt({
                defenderName: targetActor.name ?? "Defender",
                attackerName: declaration.attackerName ?? "Attacker",
                attackType: declaration.attackType ?? "melee",
                defenseActionId: defenseIntent.defenseActionId,
                defensePool: defenseIntent.allocatedPool ?? defenseIntent.pool,
                defenseDifficulty: defenseIntent.difficulty,
                requiresAbort: false,
                timeout: WodSettings.defenseTimeout ?? 30,
              });

              if (dialogResult.defend) {
                {
                  // STORY 10-2: Compute defense specialty
                  const defPoolAbilities2 = WodCombatManager.#defensePoolAbilities(defenseIntent.defenseActionId, defenseIntent.maneuverId, registry, targetSnapshot);
                  const defSpecialty2 = detectSpecialtyFromPool(targetSnapshot, defPoolAbilities2);

                  preResolvedDefense = {
                    actionId: defenseIntent.defenseActionId,
                    pool: dialogResult.pool ?? defenseIntent.allocatedPool ?? defenseIntent.pool,
                    difficulty: dialogResult.difficulty ?? defenseIntent.difficulty,
                    specialty: defSpecialty2.specialty,
                    specialtySource: defSpecialty2.specialty ? defSpecialty2 : undefined,
                  };
                  defenseType = defenseIntent.defenseActionId;
                }
              }
            }
          }
        }
      }

      // --- DEFENSE vs THIS ATTACK (M20) ---
      if (preResolvedDefense) {
        const attackType = declaration.attackType ?? "melee";
        if (!defenseWorksAgainst(preResolvedDefense.actionId, attackType)) {
          // Bullets and arrows can't be blocked or parried — only dodged
          CombatTrace.log("resolution", "defense-not-applicable", { defense: preResolvedDefense.actionId, attackType });
          preResolvedDefense = null;
          defenseType = null;
        } else if (dodgeNeedsCover(preResolvedDefense.actionId, attackType, rangeInfo?.firearm)
            && !(await WodCombatManager.askCoverInReach({
              defenderName: targetActor?.name, attackerName: declaration.attackerName ?? actor.name,
            }))) {
          // Dodging gunfire is diving for cover: none in reach, no dodge
          CombatTrace.log("resolution", "dodge-no-cover", { defender: targetActor?.name });
          preResolvedDefense = null;
          defenseType = null;
        } else if (preResolvedDefense.actionId === "dodge") {
          // Hand-to-hand is easy (5); gunfire 10 − 1 per 2 yards, never below 6
          preResolvedDefense.difficulty = dodgeDifficulty(attackType, {
            firearm: rangeInfo?.firearm, band: rangeInfo?.band, distanceYards: rangeInfo?.distanceYards,
          });
        }
      }

      // --- DRUNKEN STYLE (R33): only in a round the fighter wins initiative ---
      let drunkenAttackDelta = 0;
      if (declaration.actionId?.startsWith("attack-") && targetCombatant
          && actor.getFlag?.("wodsystem", "drunkenStance")
          && (declaration.initiative ?? combatant.initiative ?? 0) > (targetCombatant.initiative ?? 0)
          && drunkenStyleGate()(freshSnapshot)) {
        drunkenAttackDelta = 2;                                            // own attacks +2
        if (preResolvedDefense) preResolvedDefense.difficulty = (preResolvedDefense.difficulty ?? 6) + 3; // defending vs it +3
        CombatTrace.log("resolution", "drunken-style", { actorName: actor.name, target: targetActor?.name, defended: !!preResolvedDefense });
      }

      // --- RESOLVE ATTACK ---
      // R10 Multiple Opponents is applied ONLY by the Surrounded effect (adjacent enemy
      // tokens, +2/+3/+4 on the surrounded character's attack and defense rolls). The old
      // count of declared attackers here penalised the same situation a second time.
      const numOpponents = 1;

      // ADR-022: Evaluate spatial conditions (flanking, rear, high ground) for attacker-target pair
      let spatialModifiers = [];
      if (targetCombatant && combatant) {
        try {
          const scene = game.scenes?.active;
          const attackerToken = combatant.token ?? findTokenForActor(scene, actor);
          const targetToken = targetCombatant.token ?? findTokenForActor(scene, targetActor);
          if (attackerToken && targetToken) {
            const suggestions = SpatialDetector.evaluate(
              SpatialDetector.tokenPoint(attackerToken),
              SpatialDetector.tokenPoint(targetToken),
            );
            spatialModifiers = suggestions;
            if (suggestions.length > 0) {
              CombatTrace.log("spatial", "attack-spatial-conditions", {
                actorName: actor.name, targetName: targetActor?.name,
                conditions: suggestions.map(s => s.label),
              });
            }
          }
        } catch { /* spatial evaluation is advisory, don't block resolution */ }
      }

      CombatTrace.log("resolution", "round-action-start", {
        actorName: declaration.attackerName, actionId: declaration.actionId,
        maneuverId: declaration.maneuverId ?? null,
        targetName: targetActor?.name ?? null,
        pool: declaration.pool, difficulty: declaration.difficulty,
        numOpponents, spatialConditions: spatialModifiers.map(s => s.label),
        defenseType, defenseAborted,
      });

      try {
        // STORY-093: Delegate to resolveAction() — single resolution path
        // resolveRound() is orchestrator only; resolveAction() handles ALL resolution + post-resolution
        // A strafe rolls once: GM adjustments and pauses apply to that roll only
        const adj = strafe?.roll ? null : adjustments.get(declaration.id);
        const enrichedContext = {
          // Core action parameters
          actionId: declaration.actionId,
          target: targetActor,
          targetActor,
          attackType: declaration.attackType,
          attackerName: declaration.attackerName,
          pool: declaration.allocatedPool ?? declaration.pool,
          // Range band from token distance: point-blank −2, long range +2 (M20)
          difficulty: (declaration.difficulty ?? 6) + rangeBandDelta(rangeInfo?.band) + drunkenAttackDelta,
          weaponRating: declaration.weaponRating,
          damageType: declaration.damageType,
          position: declaration.position,
          numOpponents,
          spatialModifiers, // ADR-022: flanked, rearExposed, highGround
          fireMode: declaration.fireMode,
          weaponKey: declaration.weaponKey ?? null,
          massDamage: massDamage.has?.(declaration.id) === true,
          // Approved dice / difficulty changes for each roll of this exchange
          rollAdjust: exchangeTotals(
            adjustmentsFor(declaration.id, declaration.rollAdjustments),
            adjustmentsFor(`defense:${declaration.targetCombatantId}`,
              defenseIntents.find(d => d.combatantId === declaration.targetCombatantId)?.rollAdjustments),
          ),
          // Strafing: this target's place in the spray; the attack roll is shared
          strafe: strafe ? { index: declaration.strafeIndex ?? 0, count: declaration.strafeCount ?? 1, shared: strafe } : null,

          // Round orchestration context
          fromRound: true,  // tells resolveAction to skip redundant validation
          preResolvedDefense,
          skipDefenseDialog: true, // Round resolution: defense already matched or absent
          poolOverride: adj?.pool,
          difficultyOverride: adj?.difficulty,

          // Maneuver identity + Tier 3 (from expanded declaration — STORY-092)
          maneuverId: declaration.maneuverId ?? null,
          maneuverLabel: declaration.maneuverLabel ?? null,
          specialEffects: declaration.specialEffects ?? [],
          appliesEffect: declaration.appliesEffect ?? null,
          appliesEffectToSelf: declaration.appliesEffectToSelf ?? null,
          damageTypeChoice: declaration.damageTypeChoice ?? null,
          secondaryRoll: declaration.secondaryRoll ?? null,
          selfEffect: declaration.selfEffect ?? null,
          ongoingEffect: declaration.ongoingEffect ?? null,
          armorInteraction: declaration.armorInteraction ?? null,
          damageUsesTargetStat: declaration.damageUsesTargetStat ?? null,
          addsSuccessesToDamage: declaration.addsSuccessesToDamage ?? false,
          dodgeDoesNotReduceDamageBonus: declaration.dodgeDoesNotReduceDamageBonus ?? false,
          secondPhase: declaration.secondPhase ?? null,
          cooldownTurns: declaration.cooldownTurns ?? null,
          isPreparation: declaration.isPreparation ?? false,
          twoAction: declaration.twoAction ?? false,
          contestedAgainst: declaration.contestedAgainst ?? null,
          defenseType: declaration.defenseType ?? null,
          isDesperateDefense: declaration.isDesperateDefense ?? false,
          // Split action tracking
          actionIndex: declaration.actionIndex ?? 0,
          declaredActionCount: declaration.declaredActionCount ?? 1,
          fullPool: declaration.fullPool ?? false,

          // STORY 9-5: GM veto — vetoed Tier 3 fields to skip during post-resolution
          vetoedFields: vetos.get(declaration.id) ?? new Set(),
        };

        // ADR-017: GM ticked "Pause" for this declaration in Round Review — stop here, with the
        // state left by earlier resolutions, and let the GM adjust or skip before it rolls.
        if (options.pauseOn?.has?.(declaration.id) && !strafe?.roll && typeof options.onPause === "function") {
          // The window shows the pool / difficulty WITH the approved attack adjustment (magic
          // etc.), so the GM sees what will roll. The resolver adds that adjustment itself, so
          // it is taken back out of whatever the GM enters.
          const attackAdj = enrichedContext.rollAdjust?.attack ?? { dice: 0, difficulty: 0, reasons: [] };
          const paused = await options.onPause({
            declaration,
            attackerName: declaration.attackerName ?? actor.name,
            targetName: targetActor?.name ?? null,
            label: declaration.maneuverLabel ?? declaration.actionId,
            pool: Math.max(0, (enrichedContext.poolOverride ?? enrichedContext.pool ?? 0) + attackAdj.dice),
            difficulty: Math.max(3, Math.min(10, (enrichedContext.difficultyOverride ?? enrichedContext.difficulty ?? 6) + attackAdj.difficulty)),
            adjustment: (attackAdj.dice || attackAdj.difficulty) ? attackAdj : null,
            damageType: declaration.damageType ?? null,
          });
          CombatTrace.log("resolution", "gm-pause", { declarationId: declaration.id, skipped: paused === null });
          if (paused === null) {
            resolutions.push(WodCombatManager.#skipResolution(declaration, "Skipped by GM"));
            continue;
          }
          enrichedContext.poolOverride = paused.pool - attackAdj.dice;
          enrichedContext.difficultyOverride = paused.difficulty - attackAdj.difficulty;
        }

        const result = await WodCombatManager.resolveAction(combatant, enrichedContext);

        if (result?.error) {
          resolutions.push(WodCombatManager.#skipResolution(declaration, result.error));
        } else {
          resolutions.push({
            declarationId: declaration.id,
            combatantId: declaration.combatantId,
            targetCombatantId: declaration.targetCombatantId,
            actionId: declaration.actionId,
            maneuverId: declaration.maneuverId ?? null,
            maneuverLabel: declaration.maneuverLabel ?? null,
            attackerName: declaration.attackerName ?? null,
            skipped: false,
            skipReason: null,
            attackRoll: result?.attackRoll ?? null,
            modifiers: result?.modifiers ?? [], // what changed the attack (movement, wounds, effects...)
            defenseType,
            defenseRoll: result?.defenseRoll ?? null,
            defenseAborted,
            netSuccesses: result?.netSuccesses ?? 0,
            damageRoll: result?.damageRoll ?? null,
            soakRoll: result?.soakRoll ?? null,
            soakNote: result?.soakNote ?? null, // reliquary: immune / automatic soak
            shieldNote: result?.shieldNote ?? null, // M20 shield: +difficulty to hit / damage stopped
            netDamage: result?.netDamage ?? 0,
            damageType: result?.damageType ?? declaration.damageType,
            healthUpdate: result?.healthUpdate ?? null,
            isSwiftMode: result?.isSwiftMode ?? false,
            maneuverEffects: result?.maneuverEffects ?? null,
            phase2: result?.phase2 ?? null,
            weaponName: declaration.weaponName ?? null,
            // Strafing: this target's share of the successes
            strafe: result?.strafe ?? null,
          });
        }
      } catch (err) {
        CombatTrace.log("error", "round-resolution-error", {
          actorName: declaration.attackerName, actionId: declaration.actionId, error: err.message,
        });
        console.error(`WodCombatManager.resolveRound | Error resolving ${declaration.actionId}:`, err);
        resolutions.push(WodCombatManager.#skipResolution(declaration, `Error: ${err.message}`));
      }
    }

    // STORY-081: Process ongoing effects (Clinch, Bleeding, Fire damage per round)
    const tickResults = await WodCombatManager.processOngoingEffects(combat);

    // Clear queue
    await WodCombatManager.clearRoundQueue(combat);

    const roundResult = { round: combat.round ?? 0, resolutions, tickResults };

    // Emit hook
    await WodHooks.callSequential(WOD_HOOKS.ROUND_RESOLVED, roundResult);

    return roundResult;

    } finally {
      WodCombatManager._isResolving = false;
    }
  }

  /**
   * Get poolAbilities for a defense action. Used to detect specialty on defense rolls.
   * STORY 10-2: Maps defense action IDs to trait arrays.
   */
  static #defensePoolAbilities(defenseActionId, maneuverId, registry, targetSnapshot) {
    // Try maneuver registry first (has explicit poolAbilities per maneuver)
    if (maneuverId && registry?.compute) {
      try {
        const config = registry.compute(maneuverId, targetSnapshot, {});
        if (config?.poolAbilities?.length > 0) return config.poolAbilities;
      } catch { /* registry may not have this maneuver */ }
    }
    // Fallback: default by defense type
    const defaults = {
      dodge: ["dexterity", "athletics"],
      block: ["dexterity", "brawl"],
      parry: ["dexterity", "melee"],
      "shield-block": ["dexterity", "melee"],
      "desperate-defense": ["dexterity", "athletics"],
    };
    return defaults[defenseActionId] ?? defaults[maneuverId] ?? ["dexterity", "athletics"];
  }

  /** Build a skip result for a declaration that can't be resolved. */
  static #skipResolution(declaration, reason) {
    CombatLogger.resolve("SKIP", { actor: declaration.attackerName, actionId: declaration.actionId, reason });
    return {
      declarationId: declaration.id,
      combatantId: declaration.combatantId,
      targetCombatantId: declaration.targetCombatantId,
      actionId: declaration.actionId,
      skipped: true,
      skipReason: reason,
      attackRoll: null, defenseType: null, defenseRoll: null, defenseAborted: false,
      netSuccesses: 0, damageRoll: null, soakRoll: null, netDamage: 0,
      damageType: null, healthUpdate: null, isSwiftMode: false,
    };
  }

  // --- Private helpers ---

  /**
   * Check if all active combatants have declared. If yes, emit ALL_DECLARED hook.
   * Called after every declaration write.
   */
  static #checkAllDeclared(combat) {
    const queue = WodCombatManager.getActionQueue(combat);
    const declaredIds = new Set(queue.map(d => d.combatantId));
    const activeCombatants = [];
    combat.combatants?.forEach?.(c => {
      if (!c.defeated) activeCombatants.push(c.id);
    });
    const allDeclared = activeCombatants.length > 0
      && activeCombatants.every(id => declaredIds.has(id));

    if (allDeclared) {
      console.log(`[WoD Combat] All ${activeCombatants.length} combatants declared — ready to resolve`);
      Hooks.callAll(WOD_HOOKS.ALL_DECLARED, { combat, queue });
    }
  }

  /**
   * Check if this is spirit combat (capability-based, ADR-019).
   * @param {Object} snapshot
   * @param {Object} context
   * @returns {boolean}
   */
  static #isSpiritCombat(snapshot, context) {
    if (snapshot.capabilities?.soaksWithWillpower) return true;
    if (context.targetSnapshot?.capabilities?.soaksWithWillpower) return true;
    return false;
  }

  /**
   * Resolve defense for a target — checks pre-declared flag, then opens dialog.
   * Injected into CombatResolver via context._defenseStrategy (ADR-009).
   * @returns {Promise<DefenseDeclaration|null>}
   */
  static async #resolveDefense(target, targetSnapshot, attackContext, combat, registry) {
    // 1. Check pre-declared defense (from abort reaction in palette)
    const targetCombatant = findCombatantForActor(combat, target);
    const pending = targetCombatant?.getFlag?.("wodsystem", "pendingDefense");
    if (pending) {
      await targetCombatant.unsetFlag?.("wodsystem", "pendingDefense");

      // STORY-077: Backward compat — old IDs (dodge, block, etc.) are now maneuver IDs.
      // The "defense" action handles all via ManeuverRegistry.
      const defHandler = registry?.has("defense") ? registry.get("defense") : (registry?.has(pending) ? registry.get(pending) : null);
      const defCtx = defHandler?.buildDefenseContext?.(targetSnapshot, { ...attackContext, maneuverId: pending });
      if (defCtx) return defCtx;
    }

    // 2. No pre-declaration — open defense dialog for GM
    // STORY-077: Defense is now one action; filter for it (or fallback to old pattern)
    const validActions = ActionValidator.getValidActions(targetSnapshot, registry);
    const defenseIds = validActions.filter(id => {
      const handler = registry?.has(id) ? registry.get(id) : null;
      return handler?.isAbortReaction ?? false;
    });

    const declaration = await WodDefenseDialog.prompt(target, {
      attackerName: attackContext.attackerName ?? "Attacker",
      attackType: attackContext.attackType ?? "melee",
    }, defenseIds, { snapshot: targetSnapshot });

    // WodDefenseDialog.prompt() returns DefenseDeclaration or null-equivalent
    if (!declaration || !declaration.actionId) return null;
    return declaration;
  }

  /**
   * Route spell resolution through SpellResolver.
   * @param {Actor} caster
   * @param {Object} snapshot
   * @param {Object} context
   * @returns {Promise<Object>}
   */
  static async #resolveSpell(caster, snapshot, context) {
    const mode = context.castMode ?? "effect";
    switch (mode) {
      case "vaf":
        return SpellResolver.resolveViolenceAsFocus(caster, context.target, context);
      case "vem":
        return SpellResolver.resolveViolenceEnhancesMagick(caster, context.target, context);
      case "mev":
        return SpellResolver.resolveMagickEnhancesViolence(caster, context.target, context);
      default:
        return SpellResolver.resolveEffect(caster, context);
    }
  }

  /**
   * Generic persistWhile invalidation: remove effects whose persistWhile whitelist
   * doesn't include the current action. Data-driven — reads persistWhile from
   * effect template or flags.
   * @param {Actor} actor
   * @param {string} actionId — current action (attack-ranged, move, etc.)
   * @param {string} maneuverId — current maneuver (aim, punch, etc.)
   */
  static async #invalidatePersistWhileEffects(actor, actionId, maneuverId) {
    if (!actor?.effects || !game.wod?.coreEffectsManager) return;

    const effects = actor.effects ?? [];
    for (const effect of effects) {
      const flags = effect.flags?.wodsystem;
      if (!flags) continue;

      // Check template-level persistWhile (from status-effects.json)
      const template = game.wod?.statusEffectManager?.getEffectTemplate?.(flags.conditionId);
      const persistWhile = template?.persistWhile ?? flags.persistWhile;
      if (persistWhile === undefined || persistWhile === null) continue;

      // persistWhile is an array of actions that preserve the effect
      // Empty array = invalidate on ANY action (next-action-only effects)
      const actionMatches = persistWhile.includes(actionId) || persistWhile.includes(maneuverId);
      if (!actionMatches) {
        // Invalidate: remove effect + clear related CombatMemory accumulators
        const conditionId = flags.conditionId ?? effect.id;
        await game.wod.coreEffectsManager.disableCoreEffect(actor, conditionId, "combat");

        CombatTrace.log("effect", "persistWhile-invalidated", {
          actorName: actor.name, conditionId, actionId, maneuverId,
          persistWhile,
        });

        // Generic linked effect cleanup: if the invalidated effect has a linkedEffect,
        // remove the linked effect from the stored target actor
        const linkedEffect = template?.linkedEffect ?? flags?.linkedEffect;
        if (linkedEffect?.effectId) {
          const memKey = `linkedTarget:${conditionId}`;
          const linkedMemory = CombatMemory.get(actor);
          const linkedTargetId = linkedMemory[memKey];
          if (linkedTargetId) {
            const targetActor = game.actors?.get(linkedTargetId);
            if (targetActor) {
              await game.wod.coreEffectsManager.disableCoreEffect(targetActor, linkedEffect.effectId, "combat");
              CombatTrace.log("effect", "linked-effect-cleanup", {
                actorName: actor.name, targetName: targetActor.name,
                sourceEffect: conditionId, linkedEffectId: linkedEffect.effectId,
                reason: "source effect persistWhile invalidated",
              });
            } else {
              CombatTrace.log("effect", "linked-effect-cleanup-skipped", {
                actorName: actor.name, targetActorId: linkedTargetId,
                sourceEffect: conditionId, linkedEffectId: linkedEffect.effectId,
                reason: "target actor not found (removed from scene)",
              });
            }
            await CombatMemory.set(actor, memKey, null);
          }
        }

        // Clear any CombatMemory accumulator associated with this effect
        const memory = CombatMemory.get(actor);
        if (memory.accumulators) {
          const accKey = conditionId === "aiming" ? "aiming" : conditionId === "readingOpponent" ? "readingOpponent" : null;
          if (accKey && memory.accumulators[accKey]) {
            await CombatMemory.set(actor, "accumulators", { ...memory.accumulators, [accKey]: null });
          }
        }
      }
    }
  }

  /**
   * Consume consumable status effects before resolution (STORY-085).
   * Checks actor's active effects for role: "consumable" and matching consumeOn event.
   * Applies bonus to context, then removes the effect.
   * @param {Actor} actor
   * @param {Actor} target
   * @param {string} actionId
   * @param {Object} context — modified in place (pool bonus added)
   */
  static async #consumeConsumableEffects(actor, target, actionId, context) {
    // A preparation action (Aim) builds the bonus — it must not spend it. Without this,
    // each Aim consumed the previous Aim's bonus and it never grew past +1.
    const isPreparation = context.isPreparation
      || (context.maneuverId && game.wod?.maneuvers?.get?.(context.maneuverId)?.isPreparation);
    if (isPreparation) return;

    // Read accumulated bonuses from CombatMemory (written by aim/reading-opponent resolution)
    const memory = CombatMemory.get(actor);
    const accumulators = memory.accumulators ?? {};

    // Aiming: consumed on next ranged attack
    if (actionId === "attack-ranged" && accumulators.aiming?.bonus > 0) {
      context.pool = (context.pool ?? 0) + accumulators.aiming.bonus;
      context._consumedEffects = context._consumedEffects ?? [];
      context._consumedEffects.push({ effectId: "aiming", bonus: accumulators.aiming.bonus });
      await CombatMemory.set(actor, "accumulators", { ...accumulators, aiming: null });
      // Remove the ActiveEffect
      if (game.wod?.coreEffectsManager) {
        await game.wod.coreEffectsManager.disableCoreEffect(actor, "aiming", "combat");
      }
    }

    // Reading Opponent: consumed on next action vs the studied target
    if (target && accumulators.readingOpponent?.bonus > 0) {
      const storedTargetId = accumulators.readingOpponent.targetId;
      if (!storedTargetId || storedTargetId === target.id) {
        context.pool = (context.pool ?? 0) + accumulators.readingOpponent.bonus;
        context._consumedEffects = context._consumedEffects ?? [];
        context._consumedEffects.push({ effectId: "readingOpponent", bonus: accumulators.readingOpponent.bonus });
        await CombatMemory.set(actor, "accumulators", { ...accumulators, readingOpponent: null });
        if (game.wod?.coreEffectsManager) {
          await game.wod.coreEffectsManager.disableCoreEffect(actor, "readingOpponent", "combat");
        }
      }
    }
  }

  /**
   * Narrate the result via CombatNarrator.
   * @param {Object} result
   * @param {Actor} actor
   * @param {Object} context
   */

  // --- Grapple State Chain (STORY-080) ---

  /**
   * Remove all grapple-related effects from an actor.
   * @param {Actor} actor
   */
  static async removeGrappleEffects(actor) {
    const grappleEffects = ["grappled", "grappling", "held", "clinched"];
    if (!game.wod?.coreEffectsManager) return;
    for (const effectId of grappleEffects) {
      await game.wod.coreEffectsManager.disableCoreEffect(actor, effectId, "combat");
    }
  }

  /**
   * Resolve an escape-grapple attempt. Resisted Str+Brawl (R29).
   * @param {Actor} escapee — the actor trying to escape
   * @param {Actor} holder — the actor holding the grapple
   * @returns {Object} { escaped, reversed, escapeeRoll, holderRoll, excessSuccesses }
   */
  static async resolveEscapeGrapple(escapee, holder) {
    // Use snapshot-aware pools to include wound penalties (P3 review fix)
    const escSnap = CombatSnapshot.from(escapee);
    const holdSnap = CombatSnapshot.from(holder);
    const escAttrs = escSnap.system?.attributes ?? {};
    const escAbil = escSnap.system?.abilities ?? {};
    const holdAttrs = holdSnap.system?.attributes ?? {};
    const holdAbil = holdSnap.system?.abilities ?? {};
    const escPenalty = escSnap.system?.health?.derived?.currentPenalty ?? 0;
    const holdPenalty = holdSnap.system?.health?.derived?.currentPenalty ?? 0;
    const escPool = Math.max(0, (escAttrs.strength ?? 0) + (escAbil.brawl ?? 0) + escPenalty);
    const holdPool = Math.max(0, (holdAttrs.strength ?? 0) + (holdAbil.brawl ?? 0) + holdPenalty);

    const escRoll = await WodDicePool.roll({ actor: escapee, pool: escPool, difficulty: 6, rollType: "grapple-escape", label: "Escape Grapple" });
    const holdRoll = await WodDicePool.roll({ actor: holder, pool: holdPool, difficulty: 6, rollType: "grapple-resist", label: "Resist Escape" });

    const escSuccesses = escRoll?.successes ?? 0;
    const holdSuccesses = holdRoll?.successes ?? 0;
    const net = escSuccesses - holdSuccesses;

    if (net > 0) {
      // Escapee wins — remove all grapple effects from both
      await WodCombatManager.removeGrappleEffects(escapee);
      await WodCombatManager.removeGrappleEffects(holder);

      if (net >= 2) {
        // Reversal: escapee becomes the grappler
        if (game.wod?.coreEffectsManager) {
          await game.wod.coreEffectsManager.enableCoreEffect(holder, "grappled", "combat");
          await game.wod.coreEffectsManager.enableCoreEffect(escapee, "grappling", "combat");
        }
        return { escaped: true, reversed: true, escapeeRoll: escRoll, holderRoll: holdRoll, excessSuccesses: net };
      }

      return { escaped: true, reversed: false, escapeeRoll: escRoll, holderRoll: holdRoll, excessSuccesses: net };
    }

    return { escaped: false, reversed: false, escapeeRoll: escRoll, holderRoll: holdRoll, excessSuccesses: 0 };
  }

  /**
   * Resolve a release-grapple (voluntary). No roll needed.
   * @param {Actor} releaser — the grapple initiator releasing
   * @param {Actor} target — the grappled target
   */
  static async resolveReleaseGrapple(releaser, target) {
    await WodCombatManager.removeGrappleEffects(releaser);
    await WodCombatManager.removeGrappleEffects(target);
    return { released: true };
  }

  // --- Ongoing Effect Tick Phase (STORY-081) ---

  /**
   * Process all ongoing effects with tickEffect metadata for all combatants.
   * Called during resolveRound() after declarations resolve, before queue cleared.
   * @param {Combat} combat
   * @returns {Array<Object>} Tick results for narration
   */
  static async processOngoingEffects(combat) {
    const tickResults = [];
    if (!combat?.combatants) return tickResults;

    const combatantList = Array.isArray(combat.combatants) ? combat.combatants : Array.from(combat.combatants.values?.() ?? combat.combatants);
    for (const combatant of combatantList) {
      const actor = combatant.actor;
      if (!actor) continue;

      // 8-INT-010 AC4: Skip defeated/incapacitated combatants
      if (combatant.defeated) continue;

      // D1 fix: Use CombatSnapshot for flattened attributes (ADR-019)
      const snapshot = CombatSnapshot.from(actor);
      const stamina = snapshot.system?.attributes?.stamina ?? 0;

      const effects = actor.effects ?? [];
      for (const effect of effects) {
        // P2 fix: Per-effect try/catch so one failure doesn't abort all combatants
        try {
          const tick = effect.flags?.wodsystem?.tickEffect ?? effect.getFlag?.("wodsystem", "tickEffect");
          if (!tick || !tick.perRound) continue;

          let damage = 0;
          if (typeof tick.damage === "string" && tick.damage.startsWith("fixed:")) {
            damage = parseInt(tick.damage.split(":")[1], 10) || 0;
          } else if (typeof tick.damage === "string") {
            // Attribute-based: read from snapshot's flattened attributes (D1 fix)
            damage = snapshot.system?.attributes?.[tick.damage] ?? 0;
          } else if (typeof tick.damage === "number") {
            damage = tick.damage;
          }

          if (damage > 0) {
            // P1 fix: Pass stamina for stun detection (R18)
            const healthUpdate = await DamageApplicator.apply(actor, damage, tick.damageType ?? "B", stamina);
            const tickEntry = {
              actorId: actor.id,
              actorName: actor.name,
              effectName: effect.name,
              damage,
              damageType: tick.damageType ?? "B",
              healthUpdate,
            };
            tickResults.push(tickEntry);
            CombatTrace.log("tick", "tick-processed", { actorName: actor.name, effectName: effect.name, damage, damageType: tick.damageType ?? "B" });
            await WodHooks.callSequential(WOD_HOOKS.ONGOING_EFFECT_TICK, tickEntry);
          }
        } catch (err) {
          console.error(`WodCombatManager.processOngoingEffects | Error processing tick for ${actor.name} (${effect.name}):`, err);
        }
      }
    }
    return tickResults;
  }

  static async #narrate(result, actor, context) {
    try {
      if (result.botch && result.attackRoll) {
        await CombatNarrator.reportBotch(result.attackRoll, actor);
      } else if (context.actionId === "cast-effect") {
        await CombatNarrator.reportSpell(result, actor, context.target);
      } else if (context.attackType === "spirit") {
        await CombatNarrator.reportSpiritCombat(result, actor, context.target ?? { name: "Target" });
      } else if (result.attackRoll) {
        await CombatNarrator.reportResolution(result, actor, context.target ?? { name: "Target" });
      }
    } catch (err) {
      console.error("CombatNarrator error:", err);
    }
  }
}
