import { CombatSnapshot } from "./combat-snapshot.js";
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
import { CombatLogger } from "./combat-logger.js";
import { CombatTrace } from "./combat-trace.js";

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
              return Math.max(max, i.system?.armor_rating ?? i.system?.soak_bonus ?? 0);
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

          if (!result) {
            result = await CombatResolver.resolve(actor, target, actionHandler, mergedContext);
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

      // 5b. Apply maneuver effects on successful resolution
      // Reads appliesEffect from context (stored in declaration via STORY-092)
      // Falls back to ManeuverRegistry.compute() if context doesn't have it
      if (result && !result.error && result.netSuccesses > 0 && game.wod?.coreEffectsManager) {
        const target = context.target ?? context.targetActor;
        const effectToApply = context.appliesEffect ?? null;
        const effectToSelf = context.appliesEffectToSelf ?? null;

        // Try context first (from declaration), fallback to registry recompute
        let appliesEffect = effectToApply;
        let appliesEffectToSelf = effectToSelf;
        if (!appliesEffect && !appliesEffectToSelf && context.maneuverId && game.wod?.maneuvers) {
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

        // Reversal detection: if this maneuver applies a paired effect (e.g., grapple applies
        // "grappled" to target + "grappling" to self) and the target already has the self-effect
        // (target is "grappling"), this is a reversal — clear existing effects from both first.
        if (appliesEffect && appliesEffectToSelf && target) {
          const targetEffects = target.effects ?? [];
          const targetHasSelfEffect = targetEffects.some(e =>
            e.getFlag?.("wodsystem", "coreEffectId") === appliesEffectToSelf
          );
          if (targetHasSelfEffect) {
            CombatTrace.log("effect", "reversal-detected", {
              actorName: actor.name, targetName: target.name,
              appliesEffect, appliesEffectToSelf,
              reason: `target already has "${appliesEffectToSelf}" — clearing existing effects before swap`,
            });
            // Remove the paired effects from both parties: the self-effect from target, the target-effect from actor
            await game.wod.coreEffectsManager.disableCoreEffect(target, appliesEffectToSelf, "combat");
            await game.wod.coreEffectsManager.disableCoreEffect(actor, appliesEffect, "combat");
            // Also clear any linked target memory from the original grappler (now the target)
            const selfTemplate = game.wod?.statusEffectManager?.getEffectTemplate?.(appliesEffectToSelf);
            if (selfTemplate?.linkedEffect) {
              const memKey = `linkedTarget:${appliesEffectToSelf}`;
              await CombatMemory.set(target, memKey, null);
            }
          }
        }

        if (appliesEffect && target) {
          await game.wod.coreEffectsManager.enableCoreEffect(target, appliesEffect, "combat");
          CombatTrace.log("effect", "effect-applied", { targetName: target.name, effectId: appliesEffect, source: "maneuver" });
        }
        if (appliesEffectToSelf) {
          await game.wod.coreEffectsManager.enableCoreEffect(actor, appliesEffectToSelf, "combat");
          CombatTrace.log("effect", "effect-applied-self", { actorName: actor.name, effectId: appliesEffectToSelf, source: "maneuver" });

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
      if (result && !result.error && (result.netSuccesses ?? 0) > 0 && context._maneuverConfig) {
        const target = context.target ?? context.targetActor;
        try {
          const maneuverEffects = await ManeuverEffectProcessor.process(
            context._maneuverConfig, result, actor, target, context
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
      if (result && !result.error && (result.netSuccesses ?? 0) > 0
          && context._maneuverConfig?.secondPhase && context._maneuverConfig?.twoAction) {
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

      // 5d. STORY-084: Record combat memory (cooldowns, last action)
      if (result && !result.error && actor.setFlag) {
        try {
          const maneuverId = context.maneuverId;
          const currentRound = game.combat?.round ?? 0;
          // Record last action
          await CombatMemory.set(actor, "lastAction", { actionId, maneuverId: maneuverId ?? null, round: currentRound });
          // Record cooldown if maneuver has cooldownTurns
          if (maneuverId && context._maneuverConfig?.cooldownTurns) {
            const cooldowns = CombatMemory.get(actor).cooldowns ?? {};
            cooldowns[maneuverId] = currentRound;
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
    // Clear turn-scoped conditions (e.g., Stunned with autoRemove: "nextTurn")
    await CombatConditionApplicator.clearTurnConditions(combatant);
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
    const targetCombatant = target
      ? combat.combatants?.find(c => c.actor?.id === target.id) ?? null
      : null;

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

    // Store on actor flags — players CAN write to their own actor (no sockets needed)
    const existing = actor.getFlag?.("wodsystem", "combatDeclarations") ?? [];
    existing.push(declaration);
    await actor.setFlag("wodsystem", "combatDeclarations", existing);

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

    // Compute defense pool from snapshot
    const snapshot = CombatSnapshot.from(actor);
    const dex = snapshot.system?.attributes?.dexterity ?? 0;
    const athletics = snapshot.system?.abilities?.athletics ?? 0;
    const brawl = snapshot.system?.abilities?.brawl ?? 0;
    const melee = snapshot.system?.abilities?.melee ?? 0;
    const arete = snapshot.capabilities?.aretePool ?? snapshot.system?.arete ?? 0;
    const penalty = snapshot.system?.miscellaneous?.health?.derived?.currentPenalty
      ?? snapshot.system?.health?.derived?.currentPenalty ?? 0;

    const poolMap = {
      "dodge": dex + athletics,
      "block": dex + brawl,
      "parry": dex + melee,
      "desperate-defense": dex + Math.max(athletics, brawl),
      "countermagick": arete,
    };

    const basePool = poolMap[defenseActionId] ?? 0;
    const pool = Math.max(0, basePool + penalty);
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
    };

    CombatLogger.queue("queueDefense", {
      actor: actor.name, combatantId: combatant.id, defenseActionId, pool, difficulty,
      isDesperateDefense: declaration.isDesperateDefense,
    });

    // Store on actor flags — players CAN write to their own actor
    await actor.setFlag("wodsystem", "defenseIntent", declaration);

    // Emit hook
    await WodHooks.callSequential(WOD_HOOKS.DEFENSE_DECLARED, { combatant, declaration });

    return declaration;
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
    }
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
   * @param {Object} [options={}] — { adjustments: Map<declarationId, {pool, difficulty}>, pauseOn: Set<declarationId> }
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

    CombatLogger.round("START", { round: combat.round, queueLength: queue.length, defenseIntents: defenseIntents.length });
    CombatTrace.log("resolution", "round-start", { round: combat.round, declarations: queue.length, defenses: defenseIntents.length });

    // Sort by REAL initiative descending (highest acts first — R01)
    // If reverseDeclarationOrder was ON, combatants have stored originalInitiative
    const sorted = [...queue].sort((a, b) => {
      const initA = a.initiative ?? 0;
      const initB = b.initiative ?? 0;
      return initB - initA;
    });

    const resolutions = [];
    const desperateDefenseCount = new Map(); // combatantId → number of attacks defended

    // --- Contested pair detection (pre-loop) ---
    // Extract declarations that form contested pairs (bidirectional targeting + contestedAgainst)
    // and resolve them before the main loop. Resolved declarations are removed from the queue.
    const contestedPairs = WodCombatManager.#detectContestedPairs(sorted);
    const resolvedDeclIds = new Set();

    for (const pair of contestedPairs) {
      try {
        const contestResult = await WodCombatManager.#resolveContestedPair(pair, combat, adjustments);
        resolutions.push(contestResult.challengerResult);
        if (contestResult.opponentResult) {
          resolutions.push(contestResult.opponentResult);
        }
        resolvedDeclIds.add(pair.challenger.id);
        if (contestResult.opponentConsumed) {
          resolvedDeclIds.add(pair.opponent.id);
        }
        CombatTrace.log("resolution", "contested-pair-resolved", {
          challenger: pair.challenger.attackerName, opponent: pair.opponent.attackerName,
          challengerManeuver: pair.challenger.maneuverId, opponentManeuver: pair.opponent.maneuverId,
          won: contestResult.challengerWon, excess: contestResult.excessSuccesses,
        });
      } catch (err) {
        CombatTrace.log("error", "contested-pair-error", { error: err.message });
        console.error("WodCombatManager | Contested pair error:", err);
      }
    }

    // Filter out resolved declarations from the main loop
    const remaining = resolvedDeclIds.size > 0
      ? sorted.filter(d => !resolvedDeclIds.has(d.id))
      : sorted;

    for (const declaration of remaining) {
      const combatant = combat.combatants?.get(declaration.combatantId);
      const actor = combatant?.actor;
      if (!actor) {
        resolutions.push(WodCombatManager.#skipResolution(declaration, "Combatant not found"));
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

      if (targetActor) {
        const defenseIntent = defenseIntents.find(d => d.combatantId === declaration.targetCombatantId);

        if (defenseIntent) {
          // Fresh snapshot of defender to check if defense is still valid
          const targetSnapshot = CombatSnapshot.from(targetActor);
          const targetValid = registry ? ActionValidator.getValidActions(targetSnapshot, registry) : [];
          // P1-1 fix: Check both maneuver ID and "defense" action (maneuver IDs aren't in validActions)
          const defenseStillValid = targetValid.includes("defense") || targetValid.includes(defenseIntent.defenseActionId);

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

              preResolvedDefense = {
                actionId: defenseIntent.defenseActionId,
                pool: degradedPool,
                difficulty: defenseIntent.difficulty,
              };
              defenseType = defenseIntent.defenseActionId;
            } else {
              // Normal defense: prompt defender for target selection
              const attackerInit = declaration.initiative ?? 0;
              const defenderInit = targetCombatant?.initiative ?? 0;
              const requiresAbort = attackerInit > defenderInit;

              const wp = targetActor.system?.miscellaneous?.willpower?.temporary
                ?? targetActor.system?.miscellaneous?.willpower?.permanent ?? 0;

              const dialogResult = await WodDefenseTargetDialog.prompt({
                defenderName: targetActor.name ?? "Defender",
                attackerName: declaration.attackerName ?? "Attacker",
                attackType: declaration.attackType ?? "melee",
                defenseActionId: defenseIntent.defenseActionId,
                defensePool: defenseIntent.pool,
                defenseDifficulty: defenseIntent.difficulty,
                requiresAbort,
                defenderWillpower: wp,
                timeout: WodSettings.defenseTimeout ?? 30,
              });

              if (dialogResult.defend) {
                // Handle abort cost
                if (requiresAbort) {
                  if (dialogResult.spendWillpower) {
                    if (wp > 0) {
                      await targetActor.update({
                        "system.miscellaneous.willpower.temporary": wp - 1,
                      });
                    } else {
                      defenseAborted = true; // Can't afford
                    }
                  } else if (dialogResult.rollWillpower) {
                    const wpRoll = await WodDicePool.roll({
                      pool: wp, difficulty: 6, rollType: "willpower", actor: targetActor,
                    });
                    if (wpRoll.successes === 0) {
                      defenseAborted = true; // Roll failed
                    }
                  }
                }

                if (!defenseAborted) {
                  preResolvedDefense = {
                    actionId: defenseIntent.defenseActionId,
                    pool: dialogResult.pool ?? defenseIntent.pool,
                    difficulty: dialogResult.difficulty ?? defenseIntent.difficulty,
                  };
                  defenseType = defenseIntent.defenseActionId;
                }
              }
            }
          }
        }
      }

      // --- RESOLVE ATTACK ---
      CombatTrace.log("resolution", "round-action-start", {
        actorName: declaration.attackerName, actionId: declaration.actionId,
        maneuverId: declaration.maneuverId ?? null,
        targetName: targetActor?.name ?? null,
        pool: declaration.pool, difficulty: declaration.difficulty,
        defenseType, defenseAborted,
      });

      try {
        // STORY-093: Delegate to resolveAction() — single resolution path
        // resolveRound() is orchestrator only; resolveAction() handles ALL resolution + post-resolution
        const adj = adjustments.get(declaration.id);
        const enrichedContext = {
          // Core action parameters
          actionId: declaration.actionId,
          target: targetActor,
          targetActor,
          attackType: declaration.attackType,
          attackerName: declaration.attackerName,
          pool: declaration.allocatedPool ?? declaration.pool,
          difficulty: declaration.difficulty,
          weaponRating: declaration.weaponRating,
          damageType: declaration.damageType,
          position: declaration.position,
          numOpponents: declaration.numOpponents,
          fireMode: declaration.fireMode,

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
          secondPhase: declaration.secondPhase ?? null,
          cooldownTurns: declaration.cooldownTurns ?? null,
          isPreparation: declaration.isPreparation ?? false,
          twoAction: declaration.twoAction ?? false,
          defenseType: declaration.defenseType ?? null,
          isDesperateDefense: declaration.isDesperateDefense ?? false,
          // Split action tracking
          actionIndex: declaration.actionIndex ?? 0,
          declaredActionCount: declaration.declaredActionCount ?? 1,
          fullPool: declaration.fullPool ?? false,
        };

        const result = await WodCombatManager.resolveAction(combatant, enrichedContext);

        if (result?.error) {
          resolutions.push(WodCombatManager.#skipResolution(declaration, result.error));
        } else {
          resolutions.push({
            declarationId: declaration.id,
            combatantId: declaration.combatantId,
            targetCombatantId: declaration.targetCombatantId,
            actionId: declaration.actionId,
            skipped: false,
            skipReason: null,
            attackRoll: result?.attackRoll ?? null,
            defenseType,
            defenseRoll: result?.defenseRoll ?? null,
            defenseAborted,
            netSuccesses: result?.netSuccesses ?? 0,
            damageRoll: result?.damageRoll ?? null,
            soakRoll: result?.soakRoll ?? null,
            netDamage: result?.netDamage ?? 0,
            damageType: result?.damageType ?? declaration.damageType,
            healthUpdate: result?.healthUpdate ?? null,
            isSwiftMode: result?.isSwiftMode ?? false,
            maneuverEffects: result?.maneuverEffects ?? null,
            phase2: result?.phase2 ?? null,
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
    const targetCombatant = combat?.combatants?.find(c => c.actor?.id === target.id);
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

  // --- Contested Pair Resolution ---

  /**
   * Detect contested pairs in the declaration queue.
   * A contested pair exists when two declarations target each other (bidirectional)
   * and one declaration's maneuver has contestedAgainst containing the other's maneuverId.
   * @param {Array} sorted — sorted declaration queue
   * @returns {Array<{ challenger: Declaration, opponent: Declaration }>}
   */
  static #detectContestedPairs(sorted) {
    const pairs = [];
    const used = new Set();

    for (let i = 0; i < sorted.length; i++) {
      if (used.has(sorted[i].id)) continue;
      const a = sorted[i];
      if (!a.targetCombatantId) continue;

      for (let j = i + 1; j < sorted.length; j++) {
        if (used.has(sorted[j].id)) continue;
        const b = sorted[j];
        if (!b.targetCombatantId) continue;

        // Check bidirectional targeting
        const aTargetsB = a.targetCombatantId === b.combatantId;
        const bTargetsA = b.targetCombatantId === a.combatantId;
        if (!aTargetsB || !bTargetsA) continue;

        // Check if a's contestedAgainst includes b's maneuver
        if (a.contestedAgainst?.maneuverIds?.includes(b.maneuverId)) {
          pairs.push({ challenger: a, opponent: b });
          used.add(a.id);
          used.add(b.id);
          break;
        }
        // Check reverse: if b has contestedAgainst including a's maneuver
        if (b.contestedAgainst?.maneuverIds?.includes(a.maneuverId)) {
          pairs.push({ challenger: b, opponent: a });
          used.add(a.id);
          used.add(b.id);
          break;
        }
      }
    }
    return pairs;
  }

  /**
   * Resolve a contested pair. Both roll their declared pools, compare net successes.
   * If challenger exceeds opponent by threshold+, challenger wins (reversal).
   * @param {{ challenger: Declaration, opponent: Declaration }} pair
   * @param {Combat} combat
   * @param {Map} adjustments — GM adjustments
   * @returns {Promise<Object>} { challengerWon, excessSuccesses, challengerResult, opponentConsumed }
   */
  static async #resolveContestedPair(pair, combat, adjustments) {
    const { challenger, opponent } = pair;
    const threshold = challenger.contestedAgainst?.threshold ?? 2;

    const challCombatant = combat.combatants?.get(challenger.combatantId);
    const oppCombatant = combat.combatants?.get(opponent.combatantId);
    const challActor = challCombatant?.actor;
    const oppActor = oppCombatant?.actor;

    if (!challActor || !oppActor) {
      return {
        challengerWon: false, excessSuccesses: 0, opponentConsumed: false,
        challengerResult: WodCombatManager.#skipResolution(challenger, "Contested pair — combatant not found"),
      };
    }

    // Apply GM adjustments
    const challAdj = adjustments.get(challenger.id);
    const oppAdj = adjustments.get(opponent.id);
    const challPool = challAdj?.pool ?? challenger.allocatedPool ?? challenger.pool;
    const oppPool = oppAdj?.pool ?? opponent.allocatedPool ?? opponent.pool;
    const challDiff = challAdj?.difficulty ?? challenger.difficulty;
    const oppDiff = oppAdj?.difficulty ?? opponent.difficulty;

    // Both roll
    const challRoll = await WodDicePool.roll({
      actor: challActor, pool: challPool, difficulty: challDiff,
      rollType: "contested", label: `${challenger.maneuverLabel ?? challenger.maneuverId} (contested)`,
    });
    const oppRoll = await WodDicePool.roll({
      actor: oppActor, pool: oppPool, difficulty: oppDiff,
      rollType: "contested", label: `${opponent.maneuverLabel ?? opponent.maneuverId} (contested)`,
    });

    const challSuccesses = challRoll?.successes ?? 0;
    const oppSuccesses = oppRoll?.successes ?? 0;
    const excess = challSuccesses - oppSuccesses;

    CombatTrace.log("resolution", "contested-rolls", {
      challenger: challActor.name, opponent: oppActor.name,
      challSuccesses, oppSuccesses, excess, threshold,
    });

    if (excess >= threshold) {
      // Challenger wins — generic cleanup: remove effects from both declarations, then apply challenger's
      if (game.wod?.coreEffectsManager) {
        // Remove opponent's effects (they were the previous "winner")
        if (opponent.appliesEffect) {
          await game.wod.coreEffectsManager.disableCoreEffect(challActor, opponent.appliesEffect, "combat");
        }
        if (opponent.appliesEffectToSelf) {
          await game.wod.coreEffectsManager.disableCoreEffect(oppActor, opponent.appliesEffectToSelf, "combat");
        }
        // Remove challenger's pre-existing effects (they were the previous "loser")
        if (challenger.appliesEffect) {
          await game.wod.coreEffectsManager.disableCoreEffect(oppActor, challenger.appliesEffect, "combat");
        }
        if (challenger.appliesEffectToSelf) {
          await game.wod.coreEffectsManager.disableCoreEffect(challActor, challenger.appliesEffectToSelf, "combat");
        }
        // Clear linked target memory from the original holder
        if (opponent.appliesEffectToSelf) {
          const oppTemplate = game.wod?.statusEffectManager?.getEffectTemplate?.(opponent.appliesEffectToSelf);
          if (oppTemplate?.linkedEffect) {
            await CombatMemory.set(oppActor, `linkedTarget:${opponent.appliesEffectToSelf}`, null);
          }
        }

        // Apply challenger's effects (reversal)
        if (challenger.appliesEffect) {
          await game.wod.coreEffectsManager.enableCoreEffect(oppActor, challenger.appliesEffect, "combat");
        }
        if (challenger.appliesEffectToSelf) {
          await game.wod.coreEffectsManager.enableCoreEffect(challActor, challenger.appliesEffectToSelf, "combat");
          // Store linked target in CombatMemory
          const selfTemplate = game.wod?.statusEffectManager?.getEffectTemplate?.(challenger.appliesEffectToSelf);
          if (selfTemplate?.linkedEffect) {
            await CombatMemory.set(challActor, `linkedTarget:${challenger.appliesEffectToSelf}`, oppActor.id);
          }
        }
      }

      const contestedResult = {
        declarationId: challenger.id, combatantId: challenger.combatantId,
        targetCombatantId: challenger.targetCombatantId, actionId: challenger.actionId,
        skipped: false, skipReason: null,
        attackRoll: challRoll, defenseRoll: oppRoll,
        netSuccesses: excess, netDamage: 0, damageType: "B",
        damageRoll: null, soakRoll: null, healthUpdate: null,
        isSwiftMode: false, contested: true, contestedWon: true,
        log: [`${challActor.name} wins contested ${challenger.maneuverId} with ${excess} excess successes (threshold: ${threshold})`],
      };
      const opponentResult = {
        declarationId: opponent.id, combatantId: opponent.combatantId,
        targetCombatantId: opponent.targetCombatantId, actionId: opponent.actionId,
        skipped: false, skipReason: null,
        attackRoll: oppRoll, defenseRoll: challRoll,
        netSuccesses: 0, netDamage: 0, damageType: "B",
        damageRoll: null, soakRoll: null, healthUpdate: null,
        isSwiftMode: false, contested: true, contestedWon: false,
        log: [`${oppActor.name} loses contested ${opponent.maneuverId} (${-excess} deficit)`],
      };
      return {
        challengerWon: true, excessSuccesses: excess, opponentConsumed: true,
        challengerResult: contestedResult, opponentResult,
      };
    }

    // Challenger fails — opponent's action stays in queue, challenger consumed
    const opponentResult = {
      declarationId: opponent.id, combatantId: opponent.combatantId,
      targetCombatantId: opponent.targetCombatantId, actionId: opponent.actionId,
      skipped: false, skipReason: null,
      attackRoll: oppRoll, defenseRoll: challRoll,
      netSuccesses: oppSuccesses, netDamage: 0, damageType: "B",
      damageRoll: null, soakRoll: null, healthUpdate: null,
      isSwiftMode: false, contested: true, contestedWon: true,
      log: [`${oppActor.name} resists contested ${challenger.maneuverId} — ${opponent.maneuverId} proceeds`],
    };
    return {
      challengerWon: false, excessSuccesses: Math.max(0, excess), opponentConsumed: false,
      opponentResult,
      challengerResult: {
        declarationId: challenger.id, combatantId: challenger.combatantId,
        targetCombatantId: challenger.targetCombatantId, actionId: challenger.actionId,
        skipped: false, skipReason: null,
        attackRoll: challRoll, defenseRoll: oppRoll,
        netSuccesses: 0, netDamage: 0, damageType: "B",
        damageRoll: null, soakRoll: null, healthUpdate: null,
        isSwiftMode: false, contested: true, contestedWon: false,
        log: [`${challActor.name} fails to reverse grapple (${excess} vs threshold ${threshold})`],
      },
    };
  }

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
