import { CombatSnapshot } from "./combat-snapshot.js";
import { findCombatantForActor, findTokenForActor } from "./combatant-lookup.js";
import { CombatResolver } from "./domain/combat-resolver.js";
import { SpellResolver } from "./domain/spell-resolver.js";
import { withFringe } from "./domain/target-reach.js";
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
  isBow, refillClip, quickShot, spareClips, reloadedWeaponKeys,
} from "./domain/ranged-weapon.js";
import { clipUpdate, selectWeapon, weaponOptions } from "./domain/weapon-profiles.js";
import { isTwoHanded } from "../items/shield.js";
import { fireModeReasons } from "./ui/fire-mode-gate.js";
import { CombatLogger } from "./combat-logger.js";
import { RollRecord } from "../record/roll-record.js";
import { newSteps, explain, stepAdd, stepSet, stepClamp, replay } from "../record/roll-steps.js";
import { SpatialDetector } from "./domain/spatial-detector.js";
import { SceneGeometry } from "../services/scene-geometry.js";
import { drunkenStyleGate } from "./domain/maneuver-gates.js";
import { IGNORE_WOUNDS_FLAG, woundsIgnoredThisRound } from "./domain/willpower-wounds.js";
import { getSpendableWillpower } from "../dice/roll-adjustments.js";
import { buildAdjustments, exchangeTotals } from "./domain/combat-roll-adjustments.js";
import { AreaAttack, isOutOfFight } from "./domain/area-attack.js"; // STORY-13.7: M20 explosions
import { roundEffects, shotArea, compatibleAmmo, reloadWith, hasLeft } from "../items/ammunition.js"; // STORY-13.8
import { hasFeature, featureParams } from "../items/feature-registry.js";
import { sightModifiers, causeTriggered, causeDuration } from "../items/item-effects.js"; // STORY-13.9
import { soakAndApply } from "./domain/area-attack.js";
import { castDifficulty, defaultNeeded, RESULT_KINDS, describeResult, highestSphere, quintessenceThatCounts, partialSuccess, RETRY_LIMIT, mindDifficulty, withBitOfSpirit, BELIEVABILITY, disbeliefMethods, disbeliefPool, paradoxFor, spendExtraSuccesses } from "./domain/cast-effect.js"; // PROP-009
import { castDifficultyArgs, castInstruments } from "./actions/cast-effect-action.js";
import { RITUAL_FLAG, castTotal, ritualMaxRolls, ritualDifficulty, startRitual, ritualRoll, holdRitual, interfere } from "./domain/ritual.js";
import { ParadoxTracker } from "./domain/paradox-tracker.js";
const CAST_ATTEMPT_FLAG = "castAttempt";
// the actions a cast's attack bonus applies to (Magick Enhances Violence)
const ATTACK_ACTIONS = new Set(["attack-melee", "attack-cqc", "attack-ranged"]);
import { CastResultApplier, CAST_CONDITIONS } from "./domain/cast-result-applier.js";
import { castText as tx } from "./domain/cast-text.js";
import { quintessenceOf, quintessencePath, sphereRatings, sphereName, willpowerOf } from "./domain/mage-traits.js";
import { loadEffectCatalog, reruleCast, rulingSources, sanitizeEffectChoices, procedureValue } from "./domain/effect-catalog.js"; // PROP-016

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
    // PROP-013: everything recorded while this action resolves carries who / what / against whom
    const actor = combatant?.actor ?? combatant;
    const target = context.target ?? context.targetActor ?? null;
    const declarer = context.declaredBy ? game.users?.get?.(context.declaredBy) : null;
    return RollRecord.scope({
      actorId: actor?.id, actorName: actor?.name,
      userId: context.declaredBy ?? undefined, userName: declarer?.name ?? undefined,
      combatId: game.combat?.id, declarationId: context.declarationId,
      action: context.actionId, maneuver: context.maneuverLabel ?? context.maneuverId,
      weapon: context.weaponName, targetId: target?.id, targetName: target?.name,
    }, () => WodCombatManager.#resolveActionInner(combatant, context));
  }

  static async #resolveActionInner(combatant, context = {}) {
    try {
      const actor = combatant.actor ?? combatant;
      const actionId = context.actionId;

      RollRecord.log("resolution", "action-declared", {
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
      // The weapon / mode chosen at declaration must still be there (deleted, unequipped, its
      // mode removed): never fall back to another weapon's clip and stats (review 2026-12-12)
      const weaponGone = WodCombatManager.chosenWeaponGone(snapshot, actionId, context.weaponKey ?? null);

      if (weaponGone) {
        result = { error: weaponGone };
      } else if (actionId === "pass") {
        result = { actionId: "pass", resolved: true };
      } else if (actionId === "move") {
        result = { actionId: "move", resolved: true, ...context };
      } else if (actionId === "reload") {
        result = await WodCombatManager.#resolveReload(actor, snapshot, context.weaponKey ?? null, context.ammoId ?? null);
      } else if (actionId === "refill-clip") {
        result = await WodCombatManager.#resolveRefill(actor, snapshot, context.weaponKey ?? null);
      } else if (actionId === "cast-effect" && context.cast) {
        // PROP-009: a cast declared with Spheres / result → classified, rolled, applied
        result = await WodCombatManager.#resolveCast(actor, snapshot, context, combat);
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
            RollRecord.log("effect", "cover-applied", { actorName: actor.name, effectId: context.appliesEffect });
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
            // PROP-013: the declared build travels with the declared numbers
            mergedContext.steps = newSteps(context.steps ?? null);
            explain(mergedContext.steps, "pool", mergedContext.pool, context.maneuverLabel ? `${context.maneuverLabel} (maneuver)` : "declared");
            explain(mergedContext.steps, "difficulty", mergedContext.difficulty, context.maneuverLabel ? `${context.maneuverLabel} (maneuver)` : "declared");
          } else {
            mergedContext.steps = newSteps(attackCtx.steps ?? null);
          }
          // STORY-13.8: a shot's damage is what's loaded NOW (a reload earlier this turn may have
          // changed the round since it was declared); its armor piercing goes to the soak
          if (actionId === "attack-ranged" && !context.maneuverId) {
            if (attackCtx.damageBase !== undefined) mergedContext.weaponRating = attackCtx.damageBase;
            if (attackCtx.damageType) mergedContext.damageType = attackCtx.damageType;
          } else if (actionId === "attack-ranged" && context.declaredDamageBase != null && attackCtx.damageBase !== undefined) {
            // A maneuver shot (burst, called shot...) keeps the maneuver's damage changes; only
            // what a different round adds or takes away since it was declared is applied
            mergedContext.weaponRating = (mergedContext.weaponRating ?? 0) + (attackCtx.damageBase - context.declaredDamageBase);
            if (attackCtx.damageType && attackCtx.damageType !== context.declaredDamageType) mergedContext.damageType = attackCtx.damageType;
          }
          if (attackCtx.ammo?.armor) mergedContext._ammoArmor = attackCtx.ammo.armor;
          // M20 untrained: a weapon maneuver with no Melee dots is +1 difficulty (a plain Strike
          // already has it from the handler)
          if (actionId === "attack-melee" && attackCtx.untrainedMelee && context.maneuverId) {
            mergedContext.difficulty = (mergedContext.difficulty ?? 6) + 1;
            stepAdd(mergedContext.steps, "difficulty", "untrained (no Melee)", 1);
          }

          // Inject defense strategy (ADR-009: CombatResolver stays pure domain)
          mergedContext._defenseStrategy = async (defTarget, targetSnapshot, ctx) => {
            return WodCombatManager.#resolveDefense(defTarget, targetSnapshot, ctx, combat, registry);
          };

          // STORY-085: Consume consumable effects BEFORE resolution (bonus applied to pool)
          await WodCombatManager.#consumeConsumableEffects(actor, target, actionId, mergedContext);

          // STORY-13.9: a sight pays off on the shot it was aimed for (−difficulty; a scope's dice)
          const itemModifiers = [...(attackCtx.itemModifiers ?? [])];
          if (actionId === "attack-ranged" && attackCtx.sights?.length) {
            // Turns actually spent aiming (the Aim dice stop at Perception; the turns don't)
            const aimed = (mergedContext._consumedEffects ?? []).find(e => e.effectId === "aiming");
            const aimedTurns = aimed?.turns ?? aimed?.bonus ?? 0;
            for (const m of sightModifiers(attackCtx.sights, { aimedTurns, isDark: WodCombatManager.isDark(combat) })) {
              if (m.type === "dice") mergedContext.pool = (mergedContext.pool ?? 0) + m.value;
              else mergedContext.difficulty = (mergedContext.difficulty ?? 6) + m.value;
              stepAdd(mergedContext.steps, m.type === "dice" ? "pool" : "difficulty", m.label ?? "sight", m.value);
              itemModifiers.push(m);
            }
          }
          mergedContext._itemModifiers = itemModifiers;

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
              // Turns aimed (for sights) aren't capped by Perception
              const turns = (memory.accumulators?.aiming?.turns ?? currentBonus) + 1;
              await CombatMemory.set(actor, "accumulators", {
                ...(memory.accumulators ?? {}),
                aiming: { bonus: newBonus, turns, targetId: target?.id ?? null },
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

          if (!result && mergedContext.isAoE && actionId === "attack-ranged") {
            // STORY-13.7: M20 explosion — lands on the target (a miss: the GM places it), one
            // Blast Power roll, everyone in the area takes it, −1 success per yard beyond
            const all = [];
            combat?.combatants?.forEach?.(c => all.push(c));
            // A target that isn't in the combat tracker is still where the blast lands, and hit
            let centerCombatant = findCombatantForActor(combat, target);
            if (!centerCombatant) {
              centerCombatant = { id: `target:${target?.id ?? "?"}`, actor: target, name: target?.name };
              all.push(centerCombatant);
            }
            result = await AreaAttack.resolve({
              attacker: actor,
              centerCombatant,
              context: mergedContext,
              combatants: all,
              measure: (a, b) => WodCombatManager.measureYards(combat, a, b),
              chooseStray: (candidates, aimedAt) => WodCombatManager.askStrayBlast(candidates, aimedAt, { attackerName: actor.name }),
            });
            if (shot?.rounds > 0 || shot?.autoNock || shot?.expend) await WodCombatManager.#spendAmmo(actor, shot);
            // Everyone else the blast stunned / knocked out gets the condition (the target: step 5)
            for (const v of result.areaVictims ?? []) {
              if (v.isTarget || !v.healthUpdate) continue;
              const victim = all.find(c => c.id === v.combatantId)?.actor;
              if (victim) await CombatConditionApplicator.applyFromResult(victim, null, v.healthUpdate);
            }
          }
          if (!result) {
            result = await CombatResolver.resolve(actor, target, actionHandler, mergedContext);
            if (shot?.rounds > 0 || shot?.autoNock || shot?.expend) await WodCombatManager.#spendAmmo(actor, shot);
          }
          // STORY-13.9: Strength minimum / sight in the round summary's "why" line
          if (result && !result.error && itemModifiers.length) {
            result.modifiers = [...(result.modifiers ?? []), ...itemModifiers];
          }
          // STORY-13.9: statuses the weapon puts on whoever it hits; the round's lingering damage
          if (result && !result.error && !result.preparation && !(context.vetoedFields?.has?.("itemEffects"))) {
            const itemEffects = await WodCombatManager.#applyItemEffects({
              combat, result, target, causes: attackCtx.itemCauses ?? [], lingering: attackCtx.lingering ?? null,
              sourceName: attackCtx.weaponName ?? null,
            });
            if (itemEffects.length) result.itemEffects = itemEffects;
          }
        } else {
          result = { error: "Attack action requires a target" };
        }
      }

      // Trace: resolution result
      if (result && !result.error) {
        RollRecord.log("resolution", "resolved", {
          actorName: actor.name, actionId,
          netSuccesses: result.netSuccesses ?? 0,
          netDamage: result.netDamage ?? result.damageApplied ?? 0,
          damageType: result.damageType ?? null,
          preparation: result.preparation ?? false,
          maneuverUseless: result.maneuverUseless ?? false,
        });
      } else if (result?.error) {
        RollRecord.log("error", "resolution-error", { actorName: actor.name, actionId, error: result.error });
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
          RollRecord.log("state", "conditions-from-damage", {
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
        RollRecord.log("effect", "maneuver-effects-blocked-immune-target", {
          actorName: actor.name, maneuverId: context.maneuverId ?? null,
          targetName: (context.target ?? context.targetActor)?.name ?? null,
        });
      }
      if (result && !result.error && result.netSuccesses > 0 && !result.targetImmune && game.wod?.coreEffectsManager) {
        const target = context.target ?? context.targetActor;
        let effectToApply = vetoedFields.has("appliesEffect") ? null : (context.appliesEffect ?? null);
        let effectToSelf = vetoedFields.has("appliesEffectToSelf") ? null : (context.appliesEffectToSelf ?? null);

        if (vetoedFields.has("appliesEffect") && context.appliesEffect) {
          RollRecord.log("veto", "vetoed-appliesEffect", { actorName: actor.name, effectId: context.appliesEffect });
        }
        if (vetoedFields.has("appliesEffectToSelf") && context.appliesEffectToSelf) {
          RollRecord.log("veto", "vetoed-appliesEffectToSelf", { actorName: actor.name, effectId: context.appliesEffectToSelf });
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

        RollRecord.log("effect", "step5b-effect-assignment", {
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

            RollRecord.log("effect", "counter-grapple-check", {
              actorName: actor.name, targetName: target.name,
              actorSuccesses: result.netSuccesses, storedSuccesses: stored?.successes ?? null,
              threshold, requiredSuccesses,
            });

            if (result.netSuccesses >= requiredSuccesses) {
              // Reversal succeeds — clear existing effects and swap
              RollRecord.log("effect", "reversal-succeeded", {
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
              RollRecord.log("effect", "reversal-failed", {
                actorName: actor.name, targetName: target.name,
                actorSuccesses: result.netSuccesses, required: requiredSuccesses,
              });
              reversalBlocked = true;
            }
          }
        }

        if (!reversalBlocked && appliesEffect && target) {
          await game.wod.coreEffectsManager.enableCoreEffect(target, appliesEffect, "combat");
          RollRecord.log("effect", "effect-applied", { targetName: target.name, effectId: appliesEffect, source: "maneuver" });
        }
        if (!reversalBlocked && appliesEffectToSelf) {
          await game.wod.coreEffectsManager.enableCoreEffect(actor, appliesEffectToSelf, "combat");
          RollRecord.log("effect", "effect-applied-self", { actorName: actor.name, effectId: appliesEffectToSelf, source: "maneuver" });

          // Store grapple successes for counter-grapple threshold (persists across rounds).
          // Stored for any maneuver that applies a "grappling" self-effect (grapple, hold, clinch)
          // so counter-grapple can compare against the latest roll.
          if (appliesEffectToSelf === "grappling") {
            await CombatMemory.set(actor, "grappleSuccesses", {
              actorId: actor.id, successes: result.netSuccesses, round: game.combat?.round ?? 0,
            });
            RollRecord.log("state", "grapple-successes-stored", {
              actorName: actor.name, successes: result.netSuccesses, round: game.combat?.round ?? 0,
            });
          }

          // Store linked target in CombatMemory for linked cleanup (data-driven)
          if (target) {
            const selfTemplate = game.wod?.statusEffectManager?.getEffectTemplate?.(appliesEffectToSelf);
            if (selfTemplate?.linkedEffect) {
              const memKey = `linkedTarget:${appliesEffectToSelf}`;
              await CombatMemory.set(actor, memKey, target.id);
              RollRecord.log("state", "linked-target-stored", {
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
            RollRecord.log("veto", "vetoed-secondaryRoll", { actorName: actor.name, maneuverId: context.maneuverId });
          }
          if (vetoedFields.has("selfEffect")) {
            effectiveConfig.selfEffect = null;
            RollRecord.log("veto", "vetoed-selfEffect", { actorName: actor.name, maneuverId: context.maneuverId });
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
          RollRecord.log("veto", "vetoed-ongoingEffect", { actorName: actor.name, maneuverId: context.maneuverId });
        }

        try {
          const maneuverEffects = await ManeuverEffectProcessor.process(
            effectiveConfig, result, actor, target, context
          );
          if (maneuverEffects) {
            result.maneuverEffects = maneuverEffects;
            RollRecord.log("effect", "maneuver-effects-processed", {
              actorName: actor.name,
              secondaryRoll: maneuverEffects.secondaryRollResult ? { failed: maneuverEffects.secondaryRollResult.failed, condition: maneuverEffects.secondaryRollResult.conditionApplied } : null,
              selfEffect: maneuverEffects.selfEffectApplied ? { condition: maneuverEffects.selfEffectApplied.conditionApplied } : null,
            });
          }
        } catch (err) {
          RollRecord.log("error", "maneuver-effect-error", { actorName: actor.name, error: err.message });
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
        RollRecord.log("veto", "vetoed-secondPhase", { actorName: actor.name, maneuverId: context.maneuverId });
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

    // A full-turn action already declared (aim, a crossbow, a revolver bullet by bullet...)
    if (!["pass", "move"].includes(actionId)) {
      const fullTurnDecl = (actor.getFlag?.("wodsystem", "combatDeclarations") ?? []).find(d => d.fullTurn);
      if (fullTurnDecl) {
        return { error: WodCombatManager.#fullTurnMessage(fullTurnDecl,
          game.i18n?.localize?.("WODSYSTEM.Combat.Action.FullTurnReload") ?? "Reloading without a speed-loader takes the whole turn.") };
      }
    }

    // Validate action is available (skip for pass/move — always valid)
    if (registry && actionId && !["pass", "move"].includes(actionId)) {
      const snapshot = CombatSnapshot.from(actor);
      // An empty gun / un-nocked bow may still shoot after a reload of THAT weapon declared
      // earlier this turn; every other rule (grappled...) still applies
      const reloadedKeys = reloadedWeaponKeys(actor.getFlag?.("wodsystem", "combatDeclarations") ?? []);
      const validActions = ActionValidator.getValidActions(snapshot, registry, { reloadedKeys });
      if (!validActions.includes(actionId)) {
        return { error: `Action "${actionId}" is not valid for this combatant` };
      }
      // The chosen gun itself must be able to fire (another loaded gun doesn't make it so)
      if (actionId === "attack-ranged") {
        const chosen = selectWeapon(snapshot.items ?? [], "ranged", context.weaponKey ?? null);
        if (chosen && !ActionValidator.canFire(chosen, snapshot, reloadedKeys)) {
          return { error: `${chosen.label} is empty — reload it first` };
        }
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
      // The loaded round's damage when declared: a reload before the shot changes it (STORY-13.8)
      declaredDamageBase: actionId === "attack-ranged" ? (attackCtx.damageBase ?? null) : null,
      declaredDamageType: actionId === "attack-ranged" ? (attackCtx.damageType ?? null) : null,
      attackType: attackCtx.attackType ?? context.attackType ?? "melee",
      attackerName: actor.name ?? "Unknown",

      // Context modifiers
      position: context.position ?? "normal",
      // a maneuver whose difficulty already counts the attackers (BoS Lightning Parry) skips R10
      numOpponents: context.ownOpponentPenalty ? 1 : (context.numOpponents ?? 1),
      fireMode: context.fireMode ?? "single",
      // The weapon / weapon profile chosen on the palette ("itemId" or "itemId:profileId")
      weaponKey: context.weaponKey ?? attackCtx.weaponKey ?? null,
      weaponName: attackCtx.weaponName ?? null,
      // STORY-13.7: the chosen weapon / mode hits an area (M20 explosion) — no defense roll vs it
      isAoE: attackCtx.isAoE === true,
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

    // PROP-013: who declared it, and how its pool and difficulty were built (the action's own
    // build when the declared number is the action's; else the maneuver's number)
    declaration.declaredBy = game.user?.id ?? null;
    const declaredStepsFor = (on) => {
      const value = declaration[on];
      if (Array.isArray(attackCtx.steps) && attackCtx[on] === value) return attackCtx.steps.filter((st) => st.on === on).map((st) => ({ ...st }));
      return [{ on, op: "base", label: context.maneuverLabel ? `${context.maneuverLabel} (maneuver)` : "declared", value }];
    };
    declaration.steps = [...declaredStepsFor("pool"), ...declaredStepsFor("difficulty")];

    // PROP-009: a cast — Spheres, result, extras and targets checked and stored
    // M20 p. 545: countermagick is a full action — nothing else that turn
    if (actionId !== "pass" && WodCombatManager.actorDefenses(actor).some(d => d.defenseActionId === "countermagick")) {
      return { error: game.i18n?.localize?.("WODSYSTEM.Combat.Cast.CountermagickFullAction") ?? "Countermagick takes the whole turn: remove it first." };
    }
    // M20 "How Many Effects Can I Use at Once?": one Effect per turn, even with Time 3 extra actions
    if (actionId === "cast-effect") {
      const castsThisTurn = (actor.getFlag?.("wodsystem", "combatDeclarations") ?? [])
        .filter(d => d.actionId === "cast-effect" && (d.declaredInRound ?? combat.round) === combat.round);
      if (castsThisTurn.length) {
        return { error: game.i18n?.localize?.("WODSYSTEM.Combat.Cast.OnePerTurn") ?? "Only one Effect a turn, even with extra actions." };
      }
    }
    if (actionId === "cast-effect" && context.cast) {
      const castError = WodCombatManager.prepareCast(declaration, actor, snapshot, context.cast, combat);
      if (castError) return { error: castError };
    }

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

    // Full-turn actions — nothing else that turn, not even a defense (M20):
    //  • Aiming: the character stays still and aims for the whole turn
    //  • Reloading a revolver without a speed-loader, bullet by bullet
    const alreadyDeclared = (actor.getFlag?.("wodsystem", "combatDeclarations") ?? [])
      .filter(d => d.actionId !== "pass");
    const fullTurnMsg = game.i18n?.localize?.("WODSYSTEM.Combat.Action.FullTurnReload") ?? "Reloading without a speed-loader takes the whole turn.";
    const fullTurnDecl = alreadyDeclared.find(d => d.fullTurn);
    if (fullTurnDecl) {
      return { error: WodCombatManager.#fullTurnMessage(fullTurnDecl, fullTurnMsg) };
    }
    if (context.fullTurn === true) {
      if (alreadyDeclared.length > 0 || WodCombatManager.actorDefenses(actor).length) {
        return { error: `${declaration.maneuverLabel ?? "Aiming"} takes the whole turn: remove your other actions and defenses first.` };
      }
      declaration.fullTurn = true;
    }
    if (actionId === "reload") {
      const weapon = equippedRangedWeapon(snapshot.items ?? [], context.weaponKey ?? null);
      // STORY-13.8: special ammunition to load (null = standard) — only what this gun takes
      const ammoId = context.ammoId ?? null;
      if (ammoId && weapon && !compatibleAmmo(snapshot.items ?? [], weapon.system).some(a => a.id === ammoId)) {
        return { error: `${weapon.name} can't load that ammunition` };
      }
      const outcome = weapon ? WodCombatManager.reloadOutcome(weapon.system, ammoId) : { error: "none" };
      if (outcome.error) {
        const reason = { full: `${weapon?.name} is already ${isBow(weapon?.system) ? "loaded" : "full"}`,
          "no-spares": `No spare clips left for ${weapon?.name}`, "no-arrows": `No arrows / bolts left for ${weapon?.name}`,
          "no-clip": `${weapon?.name} doesn't use a clip` }[outcome.error] ?? "Nothing to reload";
        return { error: reason };
      }
      declaration.weaponKey = weapon.key ?? null;
      declaration.weaponName = weapon.name ?? null;
      declaration.ammoId = ammoId;
      declaration.ammoName = ammoId ? ((snapshot.items ?? []).find(i => (i._id ?? i.id) === ammoId)?.name ?? null) : null;
      // M20: Time 3 gives the extra actions to load a revolver bullet by bullet, or ready a
      // crossbow, and still act — the reload is then one action
      const timeShifted = WodCombatManager.#fullPoolOn(combat, actor);
      if (outcome.fullTurn && !timeShifted) {
        const msg = outcome.crossbow ? `Readying ${weapon.name} takes the whole turn: no other actions or defense.`
          : outcome.byHand ? `Loading ${weapon.name} round by round takes the whole turn: no other actions or defense.`
          : fullTurnMsg;
        if (alreadyDeclared.length > 0 || WodCombatManager.actorDefenses(actor).length) return { error: msg };
        declaration.fullTurn = true;
        declaration.fullTurnReason = msg;
      } else if (outcome.nock) {
        declaration.nock = true;        // bow: nock and draw — one action, no dice lost
      } else if (!outcome.fullTurn) {
        declaration.quickReload = true; // a clip / speed-loader: one action; a shot after it loses 2 dice
      }
    }
    if (actionId === "refill-clip") {
      const weapon = equippedRangedWeapon(snapshot.items ?? [], context.weaponKey ?? null);
      const outcome = weapon ? refillClip(weapon.system) : { error: "none" };
      if (outcome.error) {
        const reason = { untracked: `${weapon?.name}: spare clips aren't tracked (SPARE is blank)`,
          "none-spent": `${weapon?.name} has no empty clips to refill`, "no-clip": `${weapon?.name} doesn't use clips` }[outcome.error]
          ?? "Nothing to refill";
        return { error: reason };
      }
      const msg = "Refilling a spent clip with bullets takes the whole turn: no other actions or defense.";
      if (alreadyDeclared.length > 0 || WodCombatManager.actorDefenses(actor).length) return { error: msg };
      declaration.weaponKey = weapon.key ?? null;
      declaration.weaponName = weapon.name ?? null;
      declaration.fullTurn = true;
      declaration.fullTurnReason = msg;
    }

    // R09: one more action must still leave at least 1 die per action (M20 multiple actions)
    if (actionId !== "pass" && actionId !== "move") {
      const room = WodCombatManager.checkSplitRoom(combat, actor, {
        label: declaration.maneuverLabel ?? actionId, native: declaration.pool ?? 0,
      });
      if (room) return { error: room };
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
   * M20: each dodge / block / parry is one action and defends ONE attack. To defend several
   * attacks, declare several defenses (multiple actions — the pool is split between them).
   * Desperate Defense is the exception: the whole turn, full pool against every attack,
   * −1 die per attack after the first. Cover is a stance (no roll, not used up).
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

    // M20 p. 545: countermagick "counts as a full action": not with other actions or defenses
    // (abort a planned action to use it — i.e. remove it first; it can't follow an action taken)
    {
      const fullAction = game.i18n?.localize?.("WODSYSTEM.Combat.Cast.CountermagickFullAction") ?? "Countermagick takes the whole turn: remove it first.";
      const actionsDeclared = (actor.getFlag?.("wodsystem", "combatDeclarations") ?? []).filter(d => d.actionId !== "pass");
      const defensesDeclared = WodCombatManager.actorDefenses(actor);
      if (defenseActionId === "countermagick" && (actionsDeclared.length || defensesDeclared.length)) {
        return { error: game.i18n?.localize?.("WODSYSTEM.Combat.Cast.CountermagickAlone") ?? "Countermagick is a full action: remove your other actions and defenses first." };
      }
      if (defenseActionId !== "countermagick" && defensesDeclared.some(d => d.defenseActionId === "countermagick")) return { error: fullAction };
    }

    // Aiming / a full-turn reload leave no room for a defense
    const fullTurnDecl = (actor.getFlag?.("wodsystem", "combatDeclarations") ?? []).find(d => d.fullTurn);
    if (fullTurnDecl) {
      return { error: WodCombatManager.#fullTurnMessage(fullTurnDecl,
        game.i18n?.localize?.("WODSYSTEM.Combat.Action.FullTurnReload") ?? "Reloading without a speed-loader takes the whole turn.") };
    }

    // Store on actor flags — players CAN write to their own actor. Defenses add up (one per
    // attack to defend); Desperate Defense is the whole turn, so it replaces any other.
    const existingDefenses = WodCombatManager.actorDefenses(actor);
    if (existingDefenses.some(d => d.isDesperateDefense)) {
      return { error: "Desperate Defense already covers the whole turn." };
    }
    if (!declaration.isDesperateDefense && !declaration.appliesEffect) {
      const room = WodCombatManager.checkSplitRoom(combat, actor, { label: defenseActionId, native: declaration.pool ?? 0 });
      if (room) return { error: room };
    }
    const defenses = declaration.isDesperateDefense ? [declaration] : [...existingDefenses, declaration];
    await WodCombatManager.#storeDefenses(actor, defenses);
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
   * The weapon / mode a declaration chose (its key) is gone by resolution — deleted, unequipped,
   * its mode removed. Returns why (shown as the action's error), or null when it's still there
   * or no weapon was chosen. Public for tests.
   */
  static chosenWeaponGone(snapshot, actionId, key = null) {
    if (!key) return null;
    const kind = actionId === "attack-melee" ? "melee"
      : ["attack-ranged", "reload", "refill-clip"].includes(actionId) ? "ranged" : null;
    if (!kind) return null;
    if (weaponOptions(snapshot?.items ?? [], kind).some(o => o.key === key)) return null;
    return "The weapon chosen for this action isn't equipped any more (or its mode was removed)";
  }

  /** Position bonuses the GM confirms before they count (flank, rear, high ground). Others stay automatic. */
  static ASK_FIRST_POSITIONS = new Set(["flanked", "rearExposed", "highGround"]);

  /**
   * Ask the GM whether detected flank / rear / high-ground bonuses apply to this attack.
   * Unanswered (closed, no dialog, not the GM's screen) = not applied.
   * @returns {Promise<Array>} the suggestions to apply
   */
  static async confirmPositionBonuses(suggestions = [], { attackerName = "", targetName = "" } = {}) {
    const ask = suggestions.filter(s => WodCombatManager.ASK_FIRST_POSITIONS.has(s?.conditionId));
    if (!ask.length) return suggestions;
    const keep = suggestions.filter(s => !ask.includes(s));
    const DialogV2 = foundry.applications?.api?.DialogV2;
    if (!DialogV2 || !game.user?.isGM) return keep;
    const esc = (v) => foundry.utils.escapeHTML?.(String(v ?? "")) ?? String(v ?? "");
    const signed = (n) => (n > 0 ? `+${n}` : `${n}`.replace("-", "−"));
    const rows = ask.map((s, i) => `<label style="display:block;margin:.3em 0">
        <input type="checkbox" name="pos${i}" checked> <strong>${esc(s.label)}</strong> ${signed(s.modifier?.value ?? 0)} ${esc(game.i18n.localize("WODSYSTEM.Combat.PositionBonus.Difficulty"))}
        ${s.detail ? `<br><small style="opacity:.75">${esc(s.detail)}</small>` : ""}</label>`).join("");
    let chosen = null;
    try {
      chosen = await DialogV2.wait({
        window: { title: game.i18n.localize("WODSYSTEM.Combat.PositionBonus.Title") },
        content: `<p>${game.i18n.format("WODSYSTEM.Combat.PositionBonus.Question", { attacker: esc(attackerName), target: esc(targetName) })}</p>${rows}`,
        buttons: [
          { action: "apply", icon: "fas fa-check", label: game.i18n.localize("WODSYSTEM.Combat.PositionBonus.Apply"), default: true,
            callback: (_e, button) => ask.filter((_, i) => button.form?.elements?.[`pos${i}`]?.checked) },
          { action: "none", icon: "fas fa-times", label: game.i18n.localize("WODSYSTEM.Combat.PositionBonus.None"), callback: () => [] },
        ],
        rejectClose: false,
      });
    } catch {
      chosen = null;
    }
    return [...keep, ...(Array.isArray(chosen) ? chosen : [])];
  }

  /**
   * An area attack missed: it still goes off. The GM says next to whom it lands (default: the
   * one it was aimed at), or "nowhere near anyone". Public so tests and other UIs can replace it.
   * @returns {Promise<Object|null>} the combatant it lands next to, or null
   */
  static async askStrayBlast(candidates = [], aimedAt = null, { attackerName = "" } = {}) {
    const list = candidates.filter(c => c?.actor && !isOutOfFight(c));
    const DialogV2 = foundry.applications?.api?.DialogV2;
    if (!DialogV2 || !list.length) return aimedAt ?? null;
    const esc = (v) => foundry.utils.escapeHTML?.(String(v ?? "")) ?? String(v ?? "");
    const options = list.map(c => `<option value="${esc(c.id)}" ${c.id === aimedAt?.id ? "selected" : ""}>${esc(c.name ?? c.actor.name)}</option>`).join("");
    let id = null;
    try {
      id = await DialogV2.wait({
        window: { title: game.i18n.localize("WODSYSTEM.Combat.StrayBlast.Title") },
        content: `<p>${game.i18n.format("WODSYSTEM.Combat.StrayBlast.Question", { attacker: esc(attackerName) })}</p>
          <div class="form-group"><select name="center" style="width:100%">${options}
          <option value="">${esc(game.i18n.localize("WODSYSTEM.Combat.StrayBlast.Nobody"))}</option></select></div>`,
        buttons: [{
          action: "ok", icon: "fas fa-check", label: game.i18n.localize("WODSYSTEM.Combat.StrayBlast.Confirm"), default: true,
          callback: (_event, button) => button.form?.elements?.center?.value ?? "",
        }],
        rejectClose: false,
      });
    } catch {
      id = null;
    }
    // Closed without choosing: it lands where it was aimed
    if (id === null || id === undefined) return aimedAt ?? null;
    return list.find(c => c.id === id) ?? null;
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
    // STORY-13.8: a thrown grenade / Molotov / stick of dynamite is used up: one from the quantity
    if (hasFeature(weapon.system, "expends")) {
      const id = weapon._id ?? weapon.id;
      const item = (snapshot.items ?? []).find(i => (i._id ?? i.id) === id);
      // A blank quantity (weapons have no QTY box) isn't tracked: thrown as often as wanted
      const raw = item?.system?.quantity;
      if (raw === undefined || raw === null || raw === "") return { rounds: 0 };
      const quantity = Number(raw);
      if (!(quantity > 0)) return { error: `No ${item?.name ?? weapon.name} left` };
      return { rounds: 0, expend: 1, weaponId: id, profileId: weapon.profileId ?? null };
    }
    // A launcher's loaded grenade / rocket: gone from the inventory, or none left (user decision
    // 2026-12-12: one from its quantity per round fired)
    let roundItem = null;
    if (featureParams(weapon.system, "launcher") && weapon.system?.loaded_ammo) {
      roundItem = (snapshot.items ?? []).find(i => (i._id ?? i.id) === weapon.system.loaded_ammo) ?? null;
      if (!roundItem) return { error: `${weapon.name ?? "Launcher"}: the loaded round isn't carried any more — reload` };
      if (!hasLeft(roundItem)) return { error: `No ${roundItem.name} left — reload ${weapon.name ?? "the launcher"} with another round` };
    }
    const roundSpend = roundItem && !["", null, undefined].includes(roundItem.system?.quantity) ? { roundItemId: roundItem._id ?? roundItem.id } : {};
    // Archery 3+: an un-nocked bow is nocked, drawn and loosed in one action (M20)
    const quick = quickShot(weapon.system, snapshot.system?.abilities?.archery ?? 0);
    if (quick?.error) return { error: `${weapon.name ?? "Bow"}: no arrows left` };
    if (quick?.autoNock) {
      return { rounds: 0, autoNock: true, spareClips: quick.spare_clips, weaponId: weapon._id ?? weapon.id, profileId: weapon.profileId ?? null, loaded: 0 };
    }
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
    return { rounds: shot.rounds, weaponId: weapon._id ?? weapon.id, profileId: weapon.profileId ?? null, loaded: loadedRounds(weapon.system), ...roundSpend };
  }

  static async #spendAmmo(actor, shot) {
    const item = actor.items?.get?.(shot.weaponId);
    if (!item?.update) return;
    if (shot.expend) {
      const raw = item.system?.quantity;
      if (raw === undefined || raw === null || raw === "") return; // not tracked
      const left = Math.max(0, Number(raw) - shot.expend);
      await item.update({ "system.quantity": left });
      RollRecord.log("resolution", "item-used-up", { actorName: actor.name, item: item.name, left });
      return;
    }
    if (shot.autoNock) {
      // The arrow came straight from the quiver: the bow stays un-nocked
      if (shot.spareClips !== undefined) await item.update(clipUpdate(item.system, shot.profileId, { spare_clips: shot.spareClips }));
      RollRecord.log("resolution", "arrow-loosed", { actorName: actor.name, weapon: item.name, arrowsLeft: shot.spareClips ?? null });
      return;
    }
    const ammo = Math.max(0, shot.loaded - shot.rounds);
    // A weapon profile has its own clip
    await item.update(clipUpdate(item.system, shot.profileId, { ammo }));
    // A launcher's grenade / rocket item: one from its quantity per round fired
    if (shot.roundItemId && shot.rounds > 0) {
      const round = actor.items?.get?.(shot.roundItemId);
      if (round?.update && !["", null, undefined].includes(round.system?.quantity)) {
        const left = Math.max(0, Number(round.system.quantity) - shot.rounds);
        await round.update({ "system.quantity": left });
        RollRecord.log("resolution", "round-used-up", { actorName: actor.name, round: round.name, left });
      }
    }
    RollRecord.log("resolution", "ammo-spent", { actorName: actor.name, weapon: item.name, spent: shot.rounds, left: ammo });
  }

  /** Refill a spent clip / speed-loader: Dexterity + Firearms, difficulty 6, the whole turn (M20). */
  static async #resolveRefill(actor, snapshot, weaponKey = null) {
    const weapon = equippedRangedWeapon(snapshot.items ?? [], weaponKey);
    if (!weapon) return { error: "No ranged weapon equipped" };
    const outcome = refillClip(weapon.system);
    if (outcome.error) return { error: `Can't refill a clip for ${weapon.name}` };
    const pool = (snapshot.system?.attributes?.dexterity ?? 0) + (snapshot.system?.abilities?.firearms ?? 0);
    const roll = await WodDicePool.roll({ actor, pool, difficulty: 6, rollType: "refill-clip", label: `Refill a clip — ${weapon.name}` });
    const successes = roll?.successes ?? roll?.netSuccesses ?? 0;
    const refilled = successes > 0;
    if (refilled) {
      const item = actor.items?.get?.(weapon._id ?? weapon.id);
      if (item?.update) await item.update(clipUpdate(item.system, weapon.profileId ?? null, outcome));
    }
    RollRecord.log("resolution", "refill-clip", { actorName: actor.name, weapon: weapon.name, successes, refilled });
    return { actionId: "refill-clip", resolved: true, weaponName: weapon.name, refilled, successes,
      spareClips: refilled ? outcome.spare_clips : spareClips(weapon.system) };
  }

  /**
   * Reload, possibly with a different round (STORY-13.8): a full clip of another round is
   * swapped (eject and reload) instead of refused as "already full".
   */
  static reloadOutcome(system = {}, ammoId = null) {
    return reloadWith(system, ammoId);
  }

  /** Reload action: one clip (or speed-loader) in, as one action — with the chosen round. */
  static async #resolveReload(actor, snapshot, weaponKey = null, ammoId = null) {
    const weapon = equippedRangedWeapon(snapshot.items ?? [], weaponKey);
    if (!weapon) return { error: "No ranged weapon equipped" };
    if (ammoId && !compatibleAmmo(snapshot.items ?? [], weapon.system).some(a => a.id === ammoId)) {
      return { error: `${weapon.name} can't load that ammunition` };
    }
    const outcome = WodCombatManager.reloadOutcome(weapon.system, ammoId);
    if (outcome.error) {
      const reason = {
        "no-clip": `${weapon.name} doesn't use a clip`,
        full: `${weapon.name} is already full`,
        "no-spares": `No spare clips left for ${weapon.name}`,
        "no-arrows": `No arrows / bolts left for ${weapon.name}`,
      }[outcome.error] ?? "Can't reload";
      return { error: reason };
    }
    const item = actor.items?.get?.(weapon._id ?? weapon.id);
    const changes = { ammo: outcome.ammo, loaded_ammo: ammoId ?? null };
    if (outcome.spare_clips !== undefined) changes.spare_clips = outcome.spare_clips;
    if (outcome.spent_clips !== undefined) changes.spent_clips = outcome.spent_clips;
    if (item?.update) await item.update(clipUpdate(item.system, weapon.profileId ?? null, changes));
    RollRecord.log("resolution", "reload", { actorName: actor.name, weapon: weapon.name, ...outcome });
    const ammoName = ammoId ? ((snapshot.items ?? []).find(i => (i._id ?? i.id) === ammoId)?.name ?? null) : null;
    return { actionId: "reload", resolved: true, weaponName: weapon.name, ammo: outcome.ammo, spareClips: outcome.spare_clips ?? null, ammoName };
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
      const hasMeleeWeapon = weaponOptions(snapshot.items ?? [], "melee").length > 0; // weapon, profile or mode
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
    RollRecord.log("resolution", "abort-to-defense", {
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
      intents.push(...WodCombatManager.actorDefenses(c.actor));
    });
    return intents;
  }

  /**
   * The defenses an actor declared this round, in order (one per attack they mean to defend).
   * Reads the older single-defense flag too, for declarations made before the change.
   */
  static actorDefenses(actor) {
    const list = actor?.getFlag?.("wodsystem", "defenseIntents");
    if (Array.isArray(list)) return list.filter(Boolean);
    const legacy = actor?.getFlag?.("wodsystem", "defenseIntent");
    return legacy ? [legacy] : [];
  }

  static async #storeDefenses(actor, defenses) {
    if (defenses.length) await actor.setFlag("wodsystem", "defenseIntents", defenses);
    else await actor.unsetFlag("wodsystem", "defenseIntents");
    if (actor.getFlag?.("wodsystem", "defenseIntent")) await actor.unsetFlag("wodsystem", "defenseIntent");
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
  static async removeDefenseIntent(combat, combatantId, defenseId = null) {
    const combatant = combat?.combatants?.get?.(combatantId) ?? combat?.combatants?.find?.(c => c.id === combatantId);
    if (combatant?.actor) {
      // One defense by id; without an id, the last one declared
      const list = WodCombatManager.actorDefenses(combatant.actor);
      const index = defenseId ? list.findIndex(d => d.id === defenseId) : list.length - 1;
      if (index >= 0) list.splice(index, 1);
      await WodCombatManager.#storeDefenses(combatant.actor, list);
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
    for (const defense of WodCombatManager.actorDefenses(actor)) {
      if (defense.isDesperateDefense || defense.appliesEffect) continue;
      slots.push({ kind: "defense", id: defense.id, label: defense.defenseActionId, native: defense.nativePool ?? defense.pool ?? 0 });
    }
    return slots;
  }

  static #fullTurnMessage(decl, reloadMsg) {
    if (decl.fullTurnReason) return decl.fullTurnReason;
    if (decl.actionId === "reload") return reloadMsg;
    return `${decl.maneuverLabel ?? "Aiming"} takes the whole turn: no other action or defense.`;
  }

  /**
   * M20 Reloading: a clip (or a revolver's speed-loader) goes in as one action, and "that gun
   * can still be fired within the same turn — the player simply loses two dice". The dice a
   * ranged attack loses because the same gun was reloaded earlier this turn (0 or 2).
   */
  /**
   * PROP-013: the steps of a declared action at resolution — its declared build, the split pool,
   * a reload this turn, the range band measured now and Drunken Style.
   */
  static roundSteps(declaration, { reloadPenalty = 0, rangeInfo = null, drunkenAttackDelta = 0 } = {}) {
    const steps = newSteps(declaration.steps);
    explain(steps, "pool", declaration.pool, "declared");
    explain(steps, "difficulty", declaration.difficulty ?? 6, "declared");
    if (declaration.allocatedPool != null && declaration.allocatedPool !== declaration.pool) {
      stepSet(steps, "pool", "split between actions", declaration.allocatedPool);
    }
    if (reloadPenalty) {
      const before = replay(steps, "pool");
      stepAdd(steps, "pool", "reloaded this turn (M20 −2 dice)", -reloadPenalty);
      if (before - reloadPenalty < 0) stepClamp(steps, "pool", before - reloadPenalty, 0, "no dice left");
    }
    const band = rangeInfo?.band;
    const delta = rangeBandDelta(band);
    if (delta) {
      const yd = Number.isFinite(rangeInfo?.distanceYards) ? `${Math.round(rangeInfo.distanceYards * 10) / 10} yd` : "";
      stepAdd(steps, "difficulty", `${band === "point-blank" ? "point-blank" : "long range"}${yd ? ` (${yd})` : ""}`, delta);
    }
    if (drunkenAttackDelta) stepAdd(steps, "difficulty", "Drunken Style (won initiative)", drunkenAttackDelta);
    return steps;
  }

  static reloadDicePenalty(declaration, actorDeclarations = []) {
    if (declaration?.actionId !== "attack-ranged") return 0;
    const index = actorDeclarations.findIndex(d => d.id === declaration.id);
    const before = index >= 0 ? actorDeclarations.slice(0, index) : [];
    const sameGun = (a, b) => a == null || b == null || a === b;
    return before.some(d => d.actionId === "reload" && d.quickReload && sameGun(d.weaponKey, declaration.weaponKey)) ? 2 : 0;
  }

  static #fullPoolOn(combat, actor) {
    let combatant = null;
    try { combatant = findCombatantForActor(combat, actor); } catch { /* partial combat (tests, mid-teardown) */ }
    return !!(actor?.getFlag?.("wodsystem", "fullPoolMultipleActions")
      || combatant?.getFlag?.("wodsystem", "fullPoolMultipleActions")
      || combatant?.flags?.wodsystem?.fullPoolMultipleActions);
  }

  /**
   * Why the character can't take these actions together, or null if they can. M20 (p. 388):
   * the lowest pool among the actions is divided between them, at least 1 die each — so N
   * actions that roll need a lowest pool of N or more. Time 3 (full pool) skips the split.
   * @param {Object} [extra] — an action about to be declared: { label, native }
   * @returns {string|null}
   */
  static checkSplitRoom(combat, actor, extra = null) {
    const slots = [...WodCombatManager.#splitSlots(actor), ...(extra ? [extra] : [])];
    if (slots.length <= 1 || WodCombatManager.#fullPoolOn(combat, actor)) return null;
    const rolling = slots.filter(s => (Number(s.native) || 0) > 0);
    if (!rolling.length) return null;
    const lowest = rolling.reduce((a, b) => (Number(b.native) < Number(a.native) ? b : a));
    if (rolling.length <= Number(lowest.native)) return null;
    return `${slots.length} actions need at least ${rolling.length} dice (1 per roll) — your lowest pool is ${lowest.native} (${lowest.label}). Declare fewer actions.`;
  }

  /**
   * End of declaration: what the character declared must match the number of actions they
   * chose, and the lowest pool must cover them (1 die each). Null when fine.
   * @param {number} plannedCount — the number of actions the player chose
   * @returns {string|null}
   */
  static validateDeclaredActions(combat, actor, plannedCount) {
    const decls = actor?.getFlag?.("wodsystem", "combatDeclarations") ?? [];
    if (decls.some(d => d.fullTurn)) return null;
    const defenses = WodCombatManager.actorDefenses(actor);
    if (defenses.some(d => d.isDesperateDefense)) return null; // the whole turn
    const declared = WodCombatManager.#splitSlots(actor).length;
    const planned = Math.max(1, Number(plannedCount) || 1);
    if (planned > 1 && declared !== planned) {
      return `You chose ${planned} actions but declared ${declared}. Declare ${planned - declared > 0 ? `${planned - declared} more` : `${declared - planned} fewer`}, or change the number of actions.`;
    }
    return WodCombatManager.checkSplitRoom(combat, actor);
  }

  /**
   * Current split for a character (read-only — for the palette).
   * @returns {{ basePool:number, allocation:number[], isSplit:boolean, customValid:boolean, slots:Object[], fullPool:boolean }}
   */
  static computeSplit(combat, actor) {
    const slots = WodCombatManager.#splitSlots(actor);
    const fullPool = WodCombatManager.#fullPoolOn(combat, actor);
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

    const defenses = WodCombatManager.actorDefenses(actor);
    let defensesChanged = false;
    const updatedDefenses = defenses.map(defense => {
      if (!byId.has(defense.id)) return defense;
      const nativePool = defense.nativePool ?? defense.pool ?? 0;
      const allocatedPool = byId.get(defense.id);
      if (defense.nativePool === nativePool && defense.allocatedPool === allocatedPool) return defense;
      defensesChanged = true;
      return { ...defense, nativePool, allocatedPool };
    });
    if (defensesChanged) await WodCombatManager.#storeDefenses(actor, updatedDefenses);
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
    RollRecord.log("resolution", "ignore-wounds", { actorName: actor.name, on: !!on, round: combat.round });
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
        await actor.unsetFlag("wodsystem", "defenseIntents");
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
      RollRecord.log("resolution", "round-skipped-reentrant", { round: combat.round });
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
    RollRecord.log("resolution", "round-start", { round: combat.round, declarations: queue.length, defenses: defenseIntents.length });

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
    // R28 Abort: combatants who gave up their declared action to defend. The aborted defense
    // covers the attack that triggered it only (one dodge = one attack).
    const abortedCombatants = new Set();
    // M20: each declared dodge / block / parry defends ONE attack. Unused ones per defender,
    // in declaration order; one is used up when the defender defends an attack with it.
    const remainingDefenses = new Map(); // combatantId → defense intents not yet used
    const defensesLeft = (combatantId) => {
      if (!remainingDefenses.has(combatantId)) {
        remainingDefenses.set(combatantId, defenseIntents.filter(d => d.combatantId === combatantId));
      }
      return remainingDefenses.get(combatantId);
    };
    const useDefense = (combatantId, intent) => {
      const list = defensesLeft(combatantId);
      const i = list.indexOf(intent);
      if (i >= 0) list.splice(i, 1);
    };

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

      // --- PROP-009: a cast (classified in the Round Review; countermagick; applied on success) ---
      if (declaration.actionId === "cast-effect" && declaration.cast) {
        try {
          const res = await WodCombatManager.#castInRound({ combat, combatant, actor, declaration, options, adjustments, defensesLeft, useDefense });
          resolutions.push(res);
        } catch (err) {
          console.error("WodCombatManager.resolveRound | cast:", err);
          resolutions.push(WodCombatManager.#skipResolution(declaration, `Error: ${err.message}`));
        }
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
        RollRecord.log("resolution", "range-band", { actorName: actor.name, band, distanceYards, weapon: weapon?.name ?? null });
        if (band === "out-of-range") {
          resolutions.push(WodCombatManager.#skipResolution(declaration, `Out of range (${Math.round(distanceYards)} yd, max ${2 * parseRangeYards(weapon?.system?.range)} yd)`));
          continue;
        }
      }

      // STORY-13.7/13.8: an area attack, judged from what's loaded NOW (a launcher reloaded
      // with a grenade earlier this turn) — falls back to what was declared
      let isAreaAttack = declaration.isAoE === true;
      if (declaration.actionId === "attack-ranged") {
        const w = equippedRangedWeapon(freshSnapshot.items ?? [], declaration.weaponKey ?? null);
        if (w) isAreaAttack = !!shotArea(w.system, roundEffects(freshSnapshot.items ?? [], w.system));
      }

      if (targetActor) {
        const targetId = declaration.targetCombatantId;
        // Desperate Defense covers every attack; otherwise the next unused defense that works
        // against this kind of attack (block / parry can't stop bullets); Cover is a stance.
        const attackKind = declaration.attackType ?? "melee";
        // An explosion isn't dodged or parried like a blow (M20: cover / prone / dodging the
        // blast are the GM's call for now): the target keeps their defenses for other attacks
        const left = isAreaAttack ? [] : defensesLeft(targetId);
        const defenseIntent = left.find(d => d.isDesperateDefense)
          ?? left.find(d => !d.appliesEffect && defenseWorksAgainst(d.defenseActionId, attackKind))
          ?? left.find(d => d.appliesEffect)
          ?? null;

        // R28 Abort: the target declared an action but has not acted yet (lower initiative:
        // they declared knowing this attack comes first). They may give that action up to defend.
        // A defense declared as their action needs no abort; once they have acted, no abort.
        const pendingAction = !defenseIntent && !isAreaAttack && !abortedCombatants.has(targetId)
          ? sorted.slice(declIndex + 1).find(d => d.combatantId === targetId && d.actionId !== "pass")
          : null;
        if (pendingAction) {
          const abort = await WodCombatManager.#offerAbortToDefense(targetActor, targetId, declaration, pendingAction, registry);
          if (abort?.intent) {
            abortedCombatants.add(targetId);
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
              RollRecord.log("effect", "cover-applied-round", { actorName: targetActor.name, effectId: defenseIntent.appliesEffect });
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
                useDefense(targetId, defenseIntent); // this dodge / parry is spent on this attack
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
          RollRecord.log("resolution", "defense-not-applicable", { defense: preResolvedDefense.actionId, attackType });
          preResolvedDefense = null;
          defenseType = null;
        } else if (dodgeNeedsCover(preResolvedDefense.actionId, attackType, rangeInfo?.firearm)
            && !(await WodCombatManager.askCoverInReach({
              defenderName: targetActor?.name, attackerName: declaration.attackerName ?? actor.name,
            }))) {
          // Dodging gunfire is diving for cover: none in reach, no dodge
          RollRecord.log("resolution", "dodge-no-cover", { defender: targetActor?.name });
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
        RollRecord.log("resolution", "drunken-style", { actorName: actor.name, target: targetActor?.name, defended: !!preResolvedDefense });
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
            // Flank / rear bonuses are offered to the GM first (Project Lead, 2026-12-16)
            spatialModifiers = await WodCombatManager.confirmPositionBonuses(suggestions, {
              attackerName: actor.name, targetName: targetActor?.name,
            });
            if (suggestions.length > 0) {
              RollRecord.log("spatial", "attack-spatial-conditions", {
                actorName: actor.name, targetName: targetActor?.name,
                conditions: suggestions.map(s => s.label),
                applied: spatialModifiers.map(s => s.label),
                declined: suggestions.filter(s => !spatialModifiers.includes(s)).map(s => s.label),
              });
            }
          }
        } catch { /* spatial evaluation is advisory, don't block resolution */ }
      }

      RollRecord.log("resolution", "round-action-start", {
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
          // Reloaded this same gun earlier this turn (clip / speed-loader): −2 dice (M20)
          pool: Math.max(0, (declaration.allocatedPool ?? declaration.pool)
            - WodCombatManager.reloadDicePenalty(declaration, actor?.getFlag?.("wodsystem", "combatDeclarations") ?? [])),
          // Range band from token distance: point-blank −2, long range +2 (M20)
          difficulty: (declaration.difficulty ?? 6) + rangeBandDelta(rangeInfo?.band) + drunkenAttackDelta,
          // PROP-013: the declaration's build, plus what this round adds
          steps: WodCombatManager.roundSteps(declaration, {
            reloadPenalty: WodCombatManager.reloadDicePenalty(declaration, actor?.getFlag?.("wodsystem", "combatDeclarations") ?? []),
            rangeInfo, drunkenAttackDelta,
          }),
          declarationId: declaration.id,
          declaredBy: declaration.declaredBy ?? null,
          weaponRating: declaration.weaponRating,
          damageType: declaration.damageType,
          declaredDamageBase: declaration.declaredDamageBase ?? null,
          declaredDamageType: declaration.declaredDamageType ?? null,
          position: declaration.position,
          numOpponents,
          spatialModifiers, // ADR-022: flanked, rearExposed, highGround
          fireMode: declaration.fireMode,
          weaponKey: declaration.weaponKey ?? null,
          ammoId: declaration.ammoId ?? null, // STORY-13.8: reload with this round
          massDamage: massDamage.has?.(declaration.id) === true,
          // Approved dice / difficulty changes for each roll of this exchange
          rollAdjust: exchangeTotals(
            adjustmentsFor(declaration.id, declaration.rollAdjustments),
            adjustmentsFor(`defense:${declaration.targetCombatantId}`,
              defenseIntents.filter(d => d.combatantId === declaration.targetCombatantId)
                .flatMap(d => d.rollAdjustments ?? [])),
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
          RollRecord.log("resolution", "gm-pause", { declarationId: declaration.id, skipped: paused === null });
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
            // STORY-13.7: area attack — the blast and everyone it caught
            area: result?.area ?? false,
            blastRoll: result?.blastRoll ?? null,
            blastCenter: result?.blastCenter ?? null,
            stray: result?.stray ?? false,
            areaVictims: result?.areaVictims ?? null,
            itemEffects: result?.itemEffects ?? null, // STORY-13.9: statuses / lingering damage
            // STORY-13.8: the round a reload put in
            ammoName: result?.ammoName ?? declaration.ammoName ?? null,
          });
        }
      } catch (err) {
        RollRecord.log("error", "round-resolution-error", {
          actorName: declaration.attackerName, actionId: declaration.actionId, error: err.message,
        });
        console.error(`WodCombatManager.resolveRound | Error resolving ${declaration.actionId}:`, err);
        resolutions.push(WodCombatManager.#skipResolution(declaration, `Error: ${err.message}`));
      }
    }

    // STORY-081: Process ongoing effects (Clinch, Bleeding, Fire damage per round)
    const tickResults = await WodCombatManager.processOngoingEffects(combat);
    // STORY-13.9: lingering damage (Incendiary, Taser rounds) and timed statuses from items
    tickResults.push(...await WodCombatManager.processItemTimers(combat));
    // PROP-009: casts whose turns are up come off
    try { await CastResultApplier.expire(combat); } catch (err) { console.error("CastResultApplier.expire", err); }
    // A ritual nobody carried on this round ends (Project Lead 2026-12-16)
    try { await WodCombatManager.#ritualsSkipped(combat); } catch (err) { console.error("WodCombatManager ritual check", err); }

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
    const { allDeclared, active } = WodCombatManager.declarationStatus(combat);
    if (allDeclared) {
      console.log(`[WoD Combat] All ${active} combatants declared — ready to resolve`);
      Hooks.callAll(WOD_HOOKS.ALL_DECLARED, { combat, queue: WodCombatManager.getActionQueue(combat) });
    }
  }

  /**
   * Who has declared this round. A combatant has declared when they queued an action OR
   * declared a defense — a dodge / parry is one of their actions (one defense per attack),
   * so a character who only defends has still declared.
   * @returns {{ declared: number, active: number, allDeclared: boolean }}
   */
  static declarationStatus(combat) {
    const declaredIds = new Set([
      ...WodCombatManager.getActionQueue(combat).map(d => d.combatantId),
      ...WodCombatManager.getDefenseIntents(combat).map(d => d.combatantId),
    ]);
    const activeCombatants = [];
    combat?.combatants?.forEach?.(c => {
      if (!c.defeated) activeCombatants.push(c.id);
    });
    const allDeclared = activeCombatants.length > 0 && activeCombatants.every(id => declaredIds.has(id));
    return { declared: activeCombatants.filter(id => declaredIds.has(id)).length, active: activeCombatants.length, allDeclared };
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

  /** PROP-009: one cast in the round — the GM's decisions, countermagick, Pause, resolveAction. */
  static async #castInRound({ combat, combatant, actor, declaration, options, adjustments, defensesLeft, useDefense }) {
    const decision = options.castDecisions?.get?.(declaration.id) ?? {};
    // PROP-016: where the books disagree, the GM's picks (HDYDT by default) rebuild the Effect
    // ADR-017: a catalog Effect is rebuilt from the catalog — the player's copy is never trusted
    let cast = declaration.cast;
    if (cast?.effect?.id) {
      await loadEffectCatalog();
      cast = reruleCast(cast, decision.rulingPicks ?? null, sphereRatings(actor.system));
      if (cast.effect?.rulings?.length) RollRecord.log("magick", "book-rulings", { declarationId: declaration.id, effect: cast.effect?.name, picks: rulingSources(cast.effect),
        pending: !!cast.effect?.rulingsPending });
      // PROP-016: a ruling the books leave open is the GM's to pick, and a mage can't cast without the
      // picked book's Spheres — the cast waits rather than roll on a guess (the Round Review blocks too)
      if (cast.effect?.rulingsPending) return WodCombatManager.#skipResolution(declaration, tx("Err.RulingsPending", "{name}: a book ruling still needs the GM's pick.", { name: cast.effect.name }));
      if (cast.effect?.spheresUnmet) return WodCombatManager.#skipResolution(declaration, tx("Err.SpheresUnmet", "{name}: {caster} lacks the Spheres the picked book needs.", { name: cast.effect.name, caster: actor.name }));
    }
    // Fast-casting exemption (C 2214–2216): the GM's call overrides what the system detected
    if (decision.noFastCast != null) cast = { ...cast, weaponInstrument: !!decision.noFastCast };
    // M20 p.543: a target on the fringes of the senses is +1 (the GM's call; Correspondence 3+ ignores it)
    cast = withFringe(cast, !!decision.fringe, sphereRatings(actor.system));
    // HDYDT optional "A Bit of Spirit?": a spirit-rooted practice adds Spirit 2 (the GM's tick, or this mage's last one)
    if (WodSettings.bitOfSpirit && (decision.bitOfSpirit ?? actor.getFlag?.("wodsystem", "bitOfSpirit") ?? false)) {
      cast = withBitOfSpirit(cast);
      RollRecord.log("magick", "bit-of-spirit", { declarationId: declaration.id, actorName: actor.name });
    }
    // PROP-016 (19-4): a Mind Effect's base difficulty under the picked book and the GM's calls
    const mindBase = WodCombatManager.mindDifficultyFor(combat, declaration, cast, decision);
    if (mindBase !== undefined) {
      cast = { ...cast };
      if (mindBase) cast.difficultyBase = mindBase; else delete cast.difficultyBase;
    }
    const adj = adjustments.get(declaration.id) ?? {};
    // Project Lead 2026-12-16: the player chooses to cast it as a ritual over consecutive turns, and it happens
    // only if the GM allows it in this fight (the Round Review asks; without an answer it waits)
    let castRitual = null;
    if (cast.ritual?.continuing) castRitual = { continuing: true, interference: !!decision.interference };
    else if (cast.asRitual) {
      const total = castTotal({ needed: decision.needed ?? cast.needed, targets: (cast.targets ?? []).length, area: !!cast.area, extraDuration: cast.extraDuration });
      const pool = adj.pool ?? declaration.pool;
      const name = cast.effect?.name ?? cast.name ?? "Cast";
      if (decision.ritual === "deny") return WodCombatManager.#skipResolution(declaration, tx("Err.RitualDenied", "{name}: cast as a ritual ({total} successes, {pool} dice a turn) — the GM says no ritual in this fight.", { name, total, pool }));
      if (decision.ritual !== "allow") return WodCombatManager.#skipResolution(declaration, tx("Err.RitualPending", "{name}: cast as a ritual ({total} successes, {pool} dice a turn) — needs the GM's call.", { name, total, pool }));
      castRitual = { continuing: false, interference: !!decision.interference, total };
    }
    // Targets by combatant (unlinked tokens of one actor share its id); targets that left the combat are noted
    const entries = (cast.targets ?? []).map(t => ({ combatantId: t.combatantId, name: t.name, actor: combat.combatants?.get(t.combatantId)?.actor ?? null }));
    const castTargets = entries.filter(e => e.actor);
    const gone = entries.filter(e => !e.actor).map(e => e.name);
    const targetActors = castTargets.map(e => e.actor);

    let poolOverride = adj.pool;
    let difficultyOverride = adj.difficulty;
    // ADR-017 "Pause": a last look right before the cast rolls (before countermagick is used up)
    if (options.pauseOn?.has?.(declaration.id) && typeof options.onPause === "function") {
      const { built } = WodCombatManager.#castBuild(actor, CombatSnapshot.from(actor), cast, decision);
      const shownPool = poolOverride ?? declaration.pool;
      const shownDiff = difficultyOverride ?? built.difficulty;
      const paused = await options.onPause({
        declaration, attackerName: declaration.attackerName ?? actor.name, targetName: targetActors.map(t => t.name).join(", "),
        label: declaration.maneuverLabel ?? "Cast",
        pool: shownPool, difficulty: shownDiff, damageType: null,
      });
      RollRecord.log("resolution", "gm-pause", { declarationId: declaration.id, skipped: paused === null });
      if (paused === null) return WodCombatManager.#skipResolution(declaration, "Skipped by GM");
      // only what the GM actually changed counts as an override
      if (Number(paused.pool) !== Number(shownPool)) poolOverride = paused.pool;
      if (Number(paused.difficulty) !== Number(shownDiff)) difficultyOverride = paused.difficulty;
    }

    // R08 countermagick: a target who declared it (and has a dot in a Sphere the cast uses)
    // rolls Arete at difficulty 7 when the cast comes; each success takes one off
    const countermagick = new Map(); // combatantId → successes
    if (cast.result?.kind !== "help") {
      for (const t of cast.targets ?? []) {
        if (t.combatantId === declaration.combatantId) continue;
        const tActor = combat.combatants?.get(t.combatantId)?.actor;
        if (!tActor) continue;
        const intent = defensesLeft(t.combatantId).find(d => d.defenseActionId === "countermagick");
        if (!intent) continue;
        const theirs = sphereRatings(tActor.system);
        if (!Object.keys(cast.spheres ?? {}).some(k => (theirs[k] ?? 0) >= 1)) {
          RollRecord.log("magick", "countermagick-not-possible", { actorName: tActor.name, reason: "no dot in a Sphere the cast uses" });
          continue;
        }
        useDefense(t.combatantId, intent);
        const roll = await WodDicePool.roll({
          actor: tActor, rollType: "countermagick", label: `Countermagick vs ${actor.name}`,
          pool: intent.allocatedPool ?? intent.pool ?? CombatSnapshot.from(tActor).capabilities?.aretePool ?? 0,
          difficulty: 7, steps: [{ on: "difficulty", op: "base", label: "countermagick (M20)", value: 7 }],
        });
        countermagick.set(t.combatantId, roll?.successes ?? 0);
      }
    }

    const result = await WodCombatManager.resolveAction(combatant, {
      actionId: "cast-effect",
      cast,
      castDecision: decision,
      castTargetActors: targetActors,
      castTargets,
      castGone: gone,
      casterCombatantId: declaration.combatantId,
      declaredCast: declaration.cast, // a retry starts again from what was declared
      countermagick,
      castRitual,
      onDistribute: options.onDistribute ?? null, // the GM spends successes past what it needed
      target: targetActors[0] ?? null,
      targetActor: targetActors[0] ?? null,
      fromRound: true,
      declarationId: declaration.id,
      declaredBy: declaration.declaredBy ?? null,
      maneuverLabel: declaration.maneuverLabel ?? null,
      poolOverride,
      difficultyOverride,
    });
    if (result?.error) return WodCombatManager.#skipResolution(declaration, result.error);
    return {
      declarationId: declaration.id,
      combatantId: declaration.combatantId,
      targetCombatantId: declaration.targetCombatantId,
      targetNames: (cast.targets ?? []).map(t => t.name),
      actionId: "cast-effect",
      maneuverLabel: declaration.maneuverLabel ?? null,
      attackerName: declaration.attackerName ?? actor.name,
      skipped: false, skipReason: null,
      attackRoll: null, defenseRoll: null, damageRoll: null, soakRoll: null, netDamage: 0, healthUpdate: null,
      areteRoll: result.areteRoll ?? null,
      cast: {
        vulgarity: result.vulgarity, difficulty: result.castDifficulty, needed: result.needed, neededTotal: result.neededTotal ?? result.needed,
        rolled: result.rolledSuccesses, successes: result.successes, countered: Object.fromEntries(countermagick),
        success: result.success, botch: result.botch, paradox: result.paradoxGained ?? 0,
        backlash: result.backlashTriggered ?? false, approved: result.approved,
        resultText: result.resultText, kind: cast.result?.kind ?? "other", applied: result.applied ?? [],
        division: result.division, quintessence: result.quintessenceSpent ?? 0, willpower: result.willpowerSpent ?? false,
        resisted: result.resisted ?? [],
        books: rulingSources(cast.effect), // PROP-016 Q5: which book's rule was used
        note: cast.note ?? "",
        ritual: result.ritual ?? null,
        distributed: result.distributed ?? null,
      },
    };
  }

  /**
   * PROP-009: check a cast and store it on the declaration (ADR-017: the player never sets the
   * classification or the final difficulty).
   * @returns {string|null} an error to show, or null
   */
  /** Flag holding the last failed cast that can be tried again / continued (M20 p. 505). */
  static get CAST_ATTEMPT_FLAG() { return CAST_ATTEMPT_FLAG; }

  static prepareCast(declaration, actor, snapshot, cast, combat) {
    // M20 p. 505: after a failure, try again (+1) — or, with a partial success, pick up where
    // you left off (+1, the successes so far count). The attempt waits on the caster's flag.
    let attempt = null;
    // A ritual in progress: the next roll (or the turn holding a botch together) — what was declared at the start
    let ritual = null;
    if (cast.continueRitual) {
      ritual = actor.getFlag?.("wodsystem", RITUAL_FLAG) ?? null;
      if (!ritual || (ritual.combatId && ritual.combatId !== combat.id)) return tx("Err.NoRitual", "There is no ritual to carry on.");
      const again = (ritual.targets ?? []).map(t => combat.combatants?.get?.(t.combatantId)?.actor).filter(Boolean);
      cast = { ...ritual.cast, targets: again };
    }
    if (cast.continueAttempt) {
      attempt = actor.getFlag?.("wodsystem", CAST_ATTEMPT_FLAG) ?? null;
      if (!attempt || (attempt.combatId && attempt.combatId !== combat.id)) return tx("Err.NoAttempt", "There is no failed cast to try again.");
      const again = (attempt.targets ?? []).map(t => combat.combatants?.get?.(t.combatantId)?.actor).filter(Boolean);
      cast = { ...attempt.cast, targets: cast.targets?.length ? cast.targets : again };
    }
    const ratings = sphereRatings(actor.system);
    const spheres = {};
    for (const [key, level] of Object.entries(cast.spheres ?? {})) {
      const n = Math.trunc(Number(level) || 0);
      if (n <= 0) continue;
      if (n > (ratings[key] ?? 0)) return tx("Err.Sphere", "{name} has {sphere} {has}, not {n}.", { name: actor.name, sphere: sphereName(actor.system, key), has: ratings[key] ?? 0, n });
      spheres[key] = n;
    }
    if (!Object.keys(spheres).length) return tx("Err.NoSphere", "Pick at least one Sphere for the cast.");
    const kind = RESULT_KINDS.includes(cast.result?.kind) ? cast.result.kind : "other";
    const condition = kind === "condition" ? (CAST_CONDITIONS.find(c => c.id === cast.result?.condition)?.id ?? null) : null;
    if (kind === "condition" && !condition) return tx("Err.NoCondition", "Pick the condition the cast puts on the target.");
    // R03: an Enlightened Scientist can't cast without instruments
    const owned = new Set(castInstruments(snapshot).map(i => i.id));
    const instrumentIds = (cast.instrumentIds ?? []).filter(id => owned.has(id));
    if (snapshot.capabilities?.requiresInstrumentsToCast && !instrumentIds.length) {
      return tx("Err.Instrument", "{name} needs an instrument (device, procedure, tool) to cast.", { name: actor.name });
    }
    // R11: Quintessence — no more than the Avatar allows per turn (the −3 net limit caps what it does to difficulty)
    const quintessence = Math.max(0, Math.trunc(Number(cast.quintessence) || 0));
    if (quintessence > 0) {
      const perTurn = snapshot.capabilities?.quintessencePerTurn ?? 0;
      if (quintessence > perTurn) return tx("Err.QuintessenceTurn", "{name} can spend {n} Quintessence a turn (Avatar {n}).", { name: actor.name, n: perTurn });
      if (quintessence > quintessenceOf(actor.system)) return tx("Err.QuintessenceHave", "{name} has only {n} Quintessence.", { name: actor.name, n: quintessenceOf(actor.system) });
    }
    const willpower = !!cast.willpower;
    if (willpower && (getSpendableWillpower(actor)?.current ?? 0) < 1) return tx("Err.Willpower", "{name} has no Willpower left to spend.", { name: actor.name });

    // Targets: the targeted tokens in order (more than one costs successes — Dividing Successes),
    // or the caster when nothing is targeted
    const seen = new Set();
    const targets = [];
    const missing = [];
    for (const t of cast.targets ?? []) {
      if (!t) continue;
      const c = findCombatantForActor(combat, t);
      if (!c) { missing.push(t.name ?? "?"); continue; }
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      targets.push({ combatantId: c.id, actorId: t.id, name: c.name ?? t.name, _actor: t, _combatant: c });
    }
    // A targeted token outside the encounter: say so (falling back to the caster would turn the cast on her)
    if (missing.length) return tx("Err.NotInCombat", "Not in this combat: {names}. Add them to the encounter first.", { names: missing.join(", ") });
    // PROP-014: an Effect says who it can affect (only the caster / targets / an area)
    const effect = cast.effect ?? null;
    const who = Array.isArray(effect?.who) ? effect.who : null;
    if (effect && who && !who.includes("targets") && !who.includes("area")) targets.length = 0; // self only
    // HDYDT p.54: a shared perception — the caster perceives too, first in line (the others cost a success each)
    if (effect?.share && targets.length && !targets.some(t => t.combatantId === declaration.combatantId)) {
      targets.unshift({ combatantId: declaration.combatantId, actorId: actor.id, name: actor.name });
    }
    if (effect && who && !who.includes("self") && !targets.filter(t => t.actorId !== actor.id).length) {
      return who.includes("area") ? tx("Err.TargetArea", "{name}: target everyone in the area first.", { name: effect.name })
        : tx("Err.TargetWho", "{name}: target who it affects first.", { name: effect.name });
    }
    const onSelf = !targets.length || (targets.length === 1 && targets[0].actorId === actor.id);
    if (!targets.length) targets.push({ combatantId: declaration.combatantId, actorId: actor.id, name: actor.name });
    const area = !!cast.area && (!who || who.includes("area"));

    // PROP-014: an offensive Mind Effect on one unwilling target uses that target's Willpower as its
    // base difficulty (min 4; +3 against a mage) instead of Sphere + classification (S 507–514);
    // against several targets the usual scale applies (S 520–522). Allies (same token disposition) aren't unwilling.
    let difficultyBase = null;
    if (effect?.difficulty === "targetWillpower") {
      // PROP-016 (19-4): the picked book's rule (core by default if the Effect names none)
      const casterDisp = combat.combatants?.get?.(declaration.combatantId)?.token?.disposition;
      const foes = targets.filter(t => t.actorId !== actor.id).filter(t => {
        const d = t._combatant?.token?.disposition;
        return !(casterDisp != null && d != null && casterDisp === d);
      }).map(t => WodCombatManager.#mindFoe(t._actor, t.name));
      difficultyBase = mindDifficulty({ foes, several: area || targets.filter(t => t.actorId !== actor.id).length > 1,
        rule: WodCombatManager.#mindRule(effect, spheres) });
    }
    // Spirit: the Gauntlet of the place (the GM picks it in the Round Review; Most Urban until then)
    const gauntletRows = effect?.chartRows ?? null;
    if (effect?.difficulty === "gauntlet" && gauntletRows?.length) {
      const row = gauntletRows[effect.chartPick ?? Math.max(0, gauntletRows.findIndex(r => r.default))] ?? gauntletRows[0];
      difficultyBase = { value: row.difficulty, label: tx("Gauntlet", "Gauntlet: {label}", { label: row.label }) };
    }
    // A difficulty the book fixes for the Effect (Refuel a Locus 6, Break Blood Bond 8…); modifiers still apply
    const fixedDiff = Number(effect?.difficulty?.fixed);
    if (Number.isFinite(fixedDiff) && fixedDiff > 0) difficultyBase = { value: fixedDiff, label: `${effect.name}: difficulty ${fixedDiff} (the book)` };
    for (const t of targets) { delete t._actor; delete t._combatant; }
    declaration.targetCombatantId = targets[0].combatantId;
    declaration.targetActorId = targets[0].actorId;

    declaration.cast = {
      name: String(cast.name ?? "").slice(0, 80) || null,
      spheres,
      result: { kind, on: cast.result?.on === "dice" ? "dice" : "difficulty", condition,
        ...(Number(cast.result?.max) > 0 ? { max: Math.trunc(Number(cast.result.max)) } : {}), // an Effect's limit (Spot Weakness: −3)
        ...((kind === "help" || kind === "hinder") && cast.result?.uses === "attack" ? { uses: "attack" } : {}) }, // attacks only
      instrumentIds,
      quintessence,
      willpower,
      extraDuration: Math.max(0, Math.trunc(Number(cast.extraDuration) || 0)),
      concentrate: !!cast.concentrate,
      ...(cast.asRitual || ritual ? { asRitual: true } : {}), // the player's choice (Project Lead 2026-12-16)
      ...(attempt ? { attempt: { failures: attempt.failures, carried: attempt.carried } } : {}),
      ...(effect ? { effect, area } : {}),
      // an Effect of her own, marked on the targets as a status effect (the player's tick; Project Lead 2026-12-16)
      ...(!effect && cast.asStatus ? { asStatus: { name: String(cast.statusName ?? cast.asStatus?.name ?? "").trim().slice(0, 60) || null } } : {}),
      ...(difficultyBase ? { difficultyBase } : {}),
      note: String(cast.note ?? "").slice(0, 300),
      targets,
      onSelf,
      // PROP-016: what the player chose in the cast window, so the GM's book picks can rebuild the Effect
      ...(effect && cast.effectChoices && typeof cast.effectChoices === "object" ? { effectChoices: sanitizeEffectChoices(cast.effectChoices) } : {}),
      // BoS p.272: a delayed Effect needs one more success per Duration step it hangs
      needed: ritual?.needed ?? attempt?.needed ?? ((effect ? Math.max(1, Number(effect.base) || defaultNeeded({ onSelf: onSelf && !area })) : defaultNeeded({ onSelf: onSelf && !area }))
        + Math.max(0, Math.trunc(Number(effect?.delay) || 0))),
      vulgarity: null, // the GM's, in the Round Review
      ...(ritual ? { ritual: { continuing: true, name: ritual.name, successes: ritual.successes, total: ritual.total, rolls: ritual.rolls,
        maxRolls: ritual.maxRolls, penalty: ritual.penalty, holding: !!ritual.holding, vulgarity: ritual.vulgarity ?? null } } : {}),
    };
    const built = castDifficulty({ ...castDifficultyArgs(snapshot, declaration.cast) });
    declaration.difficulty = built.difficulty;
    declaration.maneuverLabel = declaration.cast.name ?? `Cast: ${describeResult(declaration.cast.result)}`;
    declaration.steps = [{ on: "pool", op: "base", label: "Arete / Enlightenment", value: declaration.pool }, ...built.steps];
    return null;
  }

  /** PROP-016: what the Mind difficulty needs to know about one unwilling target. */
  static #mindFoe(fa, name) {
    const wp = Number(fa?.system?.miscellaneous?.willpower?.permanent ?? fa?.system?.willpower?.permanent ?? willpowerOf(fa?.system)) || 0;
    let mage = false;
    try { mage = (CombatSnapshot.from(fa).capabilities?.aretePool ?? 0) > 0; } catch { /* partial data */ }
    return { name: fa?.name ?? name ?? "?", wp, mage };
  }

  /**
   * PROP-016 (19-4): an offensive Mind Effect's base difficulty with the GM's calls (who the targets
   * are — ordinary / mage or Night-Folk / elder; subtle or blatant against a group). Used by the
   * Round Review and the resolution, so both show the same number. null → the usual scale.
   */
  static mindDifficultyFor(combat, declaration, cast, decision = {}) {
    if (cast?.effect?.difficulty !== "targetWillpower") return undefined;
    const caster = combat?.combatants?.get?.(declaration.combatantId);
    const casterActor = caster?.actor;
    const others = (cast.targets ?? []).filter(t => t.combatantId !== declaration.combatantId && t.actorId !== casterActor?.id);
    // by combatant, as at the declaration (unlinked tokens of one actor can stand on different sides)
    const foes = others.map(t => ({ combatantId: t.combatantId, actor: combat.combatants?.get?.(t.combatantId)?.actor ?? null }))
      .filter(e => e.actor && !WodCombatManager.#allied(combat, casterActor, declaration.combatantId, e))
      .map(e => WodCombatManager.#mindFoe(e.actor));
    return mindDifficulty({ foes, several: !!cast.area || others.length > 1, rule: WodCombatManager.#mindRule(cast.effect, cast.spheres),
      tier: decision.mindTier ?? null, blatant: !!decision.blatant, compel: !!decision.compel });
  }

  /**
   * Which book's Mind difficulty: the Effect's pick, else the book order's default (HDYDT). An Effect
   * that isn't a Mind Effect and doesn't name the rule, but whose book sets the target's Willpower as
   * the difficulty (Binding a Spirit: "the spirit's Willpower", HDYDT p.100) → "plain".
   */
  static #mindRule(effect, spheres = {}) {
    if (effect?.procedures && "mindDifficulty" in effect.procedures) return effect.procedures.mindDifficulty ?? "hdydt";
    return (Number(spheres?.mind) || 0) > 0 ? procedureValue(effect, "mindDifficulty", "hdydt") : "plain";
  }

  /** Is this target on the caster's side? By combatant when known (unlinked tokens share an actor id). */
  static #allied(combat, actor, casterCid, entry) {
    if (casterCid && entry?.combatantId) {
      const disp = (cid) => combat?.combatants?.get?.(cid)?.token?.disposition ?? null;
      const da = disp(casterCid), db = disp(entry.combatantId);
      return da != null && db != null && da === db;
    }
    return WodCombatManager.#sameSide(combat, actor, entry?.actor);
  }

  /** Same side of the fight (token disposition): an ally isn't an unwilling target. */
  static #sameSide(combat, a, b) {
    const disp = (actor) => (combat?.combatants?.find?.((c) => c.actor?.id === actor?.id)?.token?.disposition) ?? null;
    const da = disp(a), db = disp(b);
    return da != null && db != null && da === db;
  }

  /**
   * Binding a Spirit — the spirit resists (Project Lead 2026-12-16):
   * HDYDT p.100 (L8051–8052): "The player's difficulty is the spirit's Willpower, while the Storyteller's
   *   difficulty is the mage's Willpower" — the spirit rolls its Willpower against the mage's Willpower;
   *   she binds it with more successes on her casting roll than it gets.
   * Core (S 804–805): "a series of resisted rolls against the spirit, pitting his Willpower against that
   *   spirit's own" — both roll Willpower (difficulty 6); more successes wins this exchange, a tie settles
   *   nothing (the GM carries the series on). The picked difficulty ruling says which book.
   * @returns {{name, kind:"binding", book, bound, tie?, successes, casterSuccesses}|null} null: no Willpower to roll
   */
  static async #spiritBinding(caster, spirit, cast, result, effectName) {
    const wpOf = (a) => Number(a?.system?.miscellaneous?.willpower?.permanent ?? a?.system?.willpower?.permanent ?? willpowerOf(a?.system)) || 0;
    const swp = wpOf(spirit), cwp = wpOf(caster);
    if (swp <= 0) return null;
    const hd = cast.effect?.difficulty === "targetWillpower";
    const theirs = await WodDicePool.roll({
      actor: spirit, pool: swp, difficulty: hd ? Math.min(10, Math.max(3, cwp || 6)) : 6, rollType: "resist-magick",
      label: `Resist ${effectName} (Willpower)`,
      steps: [{ on: "pool", op: "base", label: "Willpower", value: swp },
        { on: "difficulty", op: "base", label: hd ? `the mage's Willpower (HDYDT p.100)` : "Willpower vs Willpower (core)", value: hd ? Math.min(10, Math.max(3, cwp || 6)) : 6 }],
    });
    const s = Math.max(0, Number(theirs?.successes) || 0);
    let mine = Math.max(0, Number(result?.successes) || 0);
    if (!hd) {
      if (cwp <= 0) return { name: spirit.name, kind: "binding", book: "core", bound: false, successes: s, casterSuccesses: 0 };
      const own = await WodDicePool.roll({
        actor: caster, pool: cwp, difficulty: 6, rollType: "willpower", label: `${effectName}: Willpower vs ${spirit.name}`,
        steps: [{ on: "pool", op: "base", label: "Willpower", value: cwp }, { on: "difficulty", op: "base", label: "Willpower vs Willpower (core)", value: 6 }],
      });
      mine = Math.max(0, Number(own?.successes) || 0);
    }
    return { name: spirit.name, kind: "binding", book: hd ? "HDYDT" : "core", bound: mine > s, ...(mine === s && !hd ? { tie: true } : {}), successes: s, casterSuccesses: mine };
  }

  /** A Willpower roll at difficulty 6 against magick (M20 p. 545; BoS p. 102). null = no Willpower to roll. */
  static async #willpowerResist(target, effectName) {
    const wp = Number(target?.system?.miscellaneous?.willpower?.permanent ?? target?.system?.willpower?.permanent ?? willpowerOf(target?.system)) || 0;
    if (wp <= 0) return null;
    const roll = await WodDicePool.roll({
      actor: target, pool: wp, difficulty: 6, rollType: "resist-magick", label: `Resist ${effectName} (Willpower)`,
      steps: [{ on: "pool", op: "base", label: "Willpower", value: wp }, { on: "difficulty", op: "base", label: "resisting magick (M20)", value: 6 }],
    });
    return { successes: Math.max(0, Number(roll?.successes) || 0) };
  }

  /** HDYDT "I Disbelieve!" — the targets' rolls against an illusion. Returns the ids who saw through it. */
  static async #disbelieve({ cast, decision, result, reached, isSelf, allied, key, effectName, resisted }) {
    const seen = new Set();
    const level = BELIEVABILITY.find(b => b.id === decision.disbelief?.level);
    const methods = disbeliefMethods(cast.effect?.illusion);
    if (!result?.success || !level || !methods.length) return seen;
    const method = methods.includes(decision.disbelief?.method) ? decision.disbelief.method : methods[0];
    const label = method === "perception" ? "Perception + Alertness" : "Willpower";
    // "one success for every success that was rolled while casting" — countermagick doesn't lower it
    const rolled = (Number(result.rolledSuccesses ?? result.successes) || 0) + (Number(cast.attempt?.carried) || 0);
    for (const e of reached) {
      const t = e.actor;
      if (isSelf(e) || allied(e)) continue;
      const snap = CombatSnapshot.from(t);
      const willpower = Number(t?.system?.miscellaneous?.willpower?.permanent ?? willpowerOf(t?.system)) || 0;
      const pool = disbeliefPool(method, { willpower, attributes: snap.system?.attributes, abilities: snap.system?.abilities });
      if (pool <= 0) continue;
      const roll = await WodDicePool.roll({
        actor: t, pool, difficulty: level.difficulty, rollType: "disbelieve", label: `Disbelieve ${effectName} (${label})`,
        steps: [{ on: "pool", op: "base", label, value: pool },
          { on: "difficulty", op: "base", label: `believability (HDYDT p.129)`, value: level.difficulty }],
      });
      const successes = Math.max(0, Number(roll?.successes) || 0);
      const beats = successes >= rolled;
      resisted.push({ name: t.name, successes, kind: "disbelieve", method: label, difficulty: level.difficulty, beats });
      if (beats) seen.add(key(e));
    }
    if (resisted.some(r => r.kind === "disbelieve")) RollRecord.log("magick", "disbelieve", { effect: effectName, level: level.id, method, rolls: resisted.filter(r => r.kind === "disbelieve") });
    return seen;
  }

  /**
   * PROP-009: resolve a declared cast. Difficulty from the Spheres, the GM's classification and
   * the modifiers (R02–R04); Willpower and Quintessence are spent now (not when declared);
   * countermagick takes successes off (R08); on success the result is applied (Table 6 / 9).
   */
  /**
   * The cast's difficulty as it will roll: Quintessence that's actually there, the GM's chart pick
   * (the place's Gauntlet: its difficulty, and the successes for stepping sideways — PROP-014).
   * Shared by Pause and the resolution so both show the same number.
   */
  static #castBuild(actor, snapshot, castIn, decision = {}) {
    const cast = { ...castIn };
    const vulgarity = decision.vulgarity ?? cast.vulgarity ?? "coincidental";
    const qHave = quintessenceOf(actor.system);
    if ((cast.quintessence ?? 0) > qHave) cast.quintessence = qHave;
    const rows = cast.effect?.chartRows;
    if (rows?.length && decision.chartPick != null && rows[decision.chartPick]) {
      const row = rows[decision.chartPick];
      if (cast.effect.difficulty === "gauntlet") cast.difficultyBase = { value: row.difficulty, label: tx("Gauntlet", "Gauntlet: {label}", { label: row.label }) };
      if (cast.effect.chart && cast.effect.chartBy === "gm" && decision.needed == null) cast.needed = row.value;
    }
    const args = castDifficultyArgs(snapshot, cast);
    return { cast, args, built: castDifficulty({ ...args, vulgarity }), vulgarity, qHave };
  }

  static async #resolveCast(actor, snapshot, context, combat) {
    const decision = context.castDecision ?? {};
    const { cast, args, built, vulgarity, qHave } = WodCombatManager.#castBuild(actor, snapshot, context.cast, decision);
    const wp = getSpendableWillpower(actor);
    const willpowerSpent = !!cast.willpower && (wp?.current ?? 0) >= 1;
    let difficulty = built.difficulty;
    const steps = [...built.steps];
    // K-1: past 10 the Effect needs more successes instead (none once the GM sets the difficulty)
    let overTen = built.extraSuccesses ?? 0;
    const dOverride = context.difficultyOverride == null || context.difficultyOverride === "" ? NaN : Number(context.difficultyOverride);
    if (Number.isFinite(dOverride) && dOverride !== difficulty) {
      difficulty = Math.max(3, Math.min(10, dOverride));
      stepSet(steps, "difficulty", "GM changed the difficulty", difficulty);
      overTen = 0;
    }
    // K-2: only the Quintessence that changes the difficulty is spent
    const qSpent = quintessenceThatCounts(args, vulgarity);
    let pool = snapshot.capabilities?.aretePool ?? 0;
    const pOverride = context.poolOverride == null || context.poolOverride === "" ? NaN : Number(context.poolOverride);
    if (Number.isFinite(pOverride) && pOverride !== pool) pool = Math.max(0, pOverride);

    // Targets by combatant: unlinked tokens of one actor share its id (older callers pass actors only)
    const entries = (context.castTargets ?? (context.castTargetActors ?? []).filter(Boolean).map(a => ({ combatantId: null, actor: a })))
      .filter(e => e?.actor);
    const targetActors = entries.map(e => e.actor);
    const key = (e) => e.combatantId ?? e.actor.id;
    const casterCid = context.casterCombatantId ?? null;
    const isSelf = (e) => (e.combatantId && casterCid ? e.combatantId === casterCid : e.actor.id === actor.id);
    const allied = (e) => WodCombatManager.#allied(combat, actor, casterCid, e);
    const needed = Math.max(1, Number(decision.needed ?? cast.needed) || 1) + overTen;
    const single = entries.length <= 1;
    const countered = new Map(context.countermagick ?? []); // combatantId → successes taken off
    // Resisting Psychic Assaults (M20 p. 545): an unwilling target who knows she's under attack rolls
    // Willpower, difficulty 6, as a dodge — each success takes one off the caster's. Unaware, she
    // suffers the full Effect (the GM says, in the Round Review; default: she knows). Allies aren't unwilling.
    const effectName = cast.name ?? describeResult(cast.result);
    const resisted = [];
    // PROP-016 (19-4): which book's resistance — core: a dodge (subtract); HDYDT p.117: all or nothing
    const mindResist = cast.effect?.resist === "willpower" ? procedureValue(cast.effect, "mindResist", "allOrNothing") : null;
    const contest = cast.effect?.resist === "willpowerContest" || (mindResist === "allOrNothing" && decision.aware !== false);
    if (mindResist === "subtract" && decision.aware !== false) {
      for (const e of entries) {
        if (isSelf(e) || allied(e)) continue;
        const r = await WodCombatManager.#willpowerResist(e.actor, effectName);
        if (!r) continue;
        resisted.push({ name: e.actor.name, successes: r.successes, kind: "dodge" });
        if (r.successes) countered.set(key(e), (countered.get(key(e)) ?? 0) + r.successes);
      }
    }
    const firstCounter = single && entries[0] ? (countered.get(key(entries[0])) ?? 0) : 0;

    // A ritual (M20 pp.538–540): this turn's roll adds to the successes so far, at the ritual's penalties.
    // A turn holding a botch together, or interference, may end the turn (or the ritual) before any roll.
    const paradoxArgs = { highest: highestSphere(cast.spheres).level,
      rule: cast.effect?.isWard && procedureValue(cast.effect, "wardParadox", "ward") === "ward" ? "ward" : null,
      min: cast.effect?.paradoxMin ?? null };
    let ritual = null;
    let ritualExtra = 0;
    if (context.castRitual) {
      ritual = WodCombatManager.#ritualState(actor, cast, context, combat, { pool, vulgarity, paradoxArgs });
      const early = await WodCombatManager.#ritualBeforeRoll(actor, ritual, context, combat, { cast, difficulty, vulgarity, effectName });
      if (early) return early;
      const pen = ritualDifficulty(difficulty, ritual.penalty);
      if (pen.difficulty !== difficulty) stepAdd(steps, "difficulty", tx("RitualPenalty", "ritual: failed rolls / held botches"), pen.difficulty - difficulty);
      difficulty = pen.difficulty;
      ritualExtra = pen.extraSuccesses;
    }

    const result = await SpellResolver.resolveEffect(actor, {
      castDifficulty: difficulty,
      steps,
      pool,
      willpowerSpent,
      vulgarity,
      highest: highestSphere(cast.spheres).level,
      spheres: Object.keys(cast.spheres ?? {}),
      countered: firstCounter,
      needed: needed + ritualExtra,
      deferParadox: !!ritual,
      // an area: everyone in it, no extra successes; otherwise as declared (a target who left still counted when it was paid for)
      targetCount: cast.area ? 1 : Math.max(1, (cast.targets ?? []).length || entries.length),
      extraDuration: cast.extraDuration ?? 0,
      carried: ritual ? ritual.successes : (cast.attempt?.carried ?? 0),
      target: targetActors[0] ?? null,
      effectName: cast.name ?? describeResult(cast.result),
      // PROP-016 (19-4): a ward's Paradox (HDYDT p.98) and master feats' minimums (HDYDT p.80, 82–83)
      paradoxRule: cast.effect?.isWard && procedureValue(cast.effect, "wardParadox", "ward") === "ward" ? "ward" : null,
      paradoxMin: cast.effect?.paradoxMin ?? null,
    });

    // The ritual's bookkeeping: successes so far, penalties, the extra Paradox, how it ends
    let ritualOut = null;
    if (ritual) {
      ritualOut = await WodCombatManager.#ritualAfterRoll(actor, ritual, result, combat, { vulgarity, effectName, paradoxArgs });
      result.success = ritualOut.outcome === "done";
      result.paradoxGained = ritualOut.paradox;
      result.paradoxAdded = ritualOut.paradox;
      result.backlashTriggered = ritualOut.backlash;
    }

    // K-4 (M20 p. 505): a failure can be tried again at +1; a partial success (about half of what
    // it needs) can be continued at +1 keeping its successes. A botch wastes it all. (Not a ritual: it carries on.)
    if (ritual) { /* the ritual flag holds it */ } else if (result.success || result.botch) {
      if (actor.getFlag?.("wodsystem", CAST_ATTEMPT_FLAG)) await actor.unsetFlag?.("wodsystem", CAST_ATTEMPT_FLAG);
    } else if ((cast.attempt?.failures ?? 0) + 1 > RETRY_LIMIT) {
      // the next try would be at +4: it can't be retried (Project Lead, 2026-12-16)
      if (actor.getFlag?.("wodsystem", CAST_ATTEMPT_FLAG)) await actor.unsetFlag?.("wodsystem", CAST_ATTEMPT_FLAG);
      RollRecord.log("magick", "cast-no-more-retries", { actorName: actor.name, failures: (cast.attempt?.failures ?? 0) + 1 });
    } else {
      const partial = partialSuccess(result.successes, result.division?.total ?? needed);
      // the cast as declared — not the rebuilt one (Bit of Spirit, rulings, the GM's calls are applied again next time)
      const { attempt: _a, extraModifiers: _m, ...plain } = context.declaredCast ?? cast;
      await actor.setFlag?.("wodsystem", CAST_ATTEMPT_FLAG, {
        cast: { ...plain, vulgarity: null },
        targets: (cast.targets ?? []).map(t => ({ combatantId: t.combatantId, name: t.name })),
        needed: needed - overTen,
        failures: (cast.attempt?.failures ?? 0) + 1,
        carried: partial ? result.successes : 0,
        combatId: combat?.id ?? null,
        name: cast.name ?? describeResult(cast.result),
      });
    }

    // Spent when it resolves (a cancelled round costs nothing)
    const spend = {};
    if (willpowerSpent && wp) spend[wp.path] = Math.max(0, wp.current - 1);
    if (qSpent > 0) spend[quintessencePath(actor.system)] = Math.max(0, qHave - qSpent);
    if (Object.keys(spend).length) await actor.update(spend);

    // Apply the approved result
    let applied = [];
    const approved = decision.approved !== false;
    // Kept running by concentration: no timer, it lasts until the caster lets it go (started below,
    // once something actually took it)
    const runningId = result.success && approved && cast.concentrate
      ? `run-${context.declarationId ?? globalThis.foundry?.utils?.randomID?.() ?? Date.now()}` : null;
    // Delayed (Time 4 trigger): nothing happens now — it goes off when the time runs out (the GM)
    const delayed = !!cast.effect?.delay;
    const lands = result.success && approved && !delayed;
    let division = { ...result.division };
    // Successes past what it needed (Project Lead 2026-12-16): the round pauses and the GM spends them —
    // strength (or damage), Duration, more targets; without the GM's say they stay on strength
    const extra = lands ? Math.max(0, (Number(result.successes) || 0) - (Number(result.division?.total) || needed)) : 0;
    let distributed = null;
    if (extra > 0) {
      const who = cast.effect?.who ?? ["self", "targets"];
      const already = new Set(entries.map(key));
      const candidates = [];
      if (!cast.area && (who.includes("targets") || cast.effect?.share)) {
        combat?.combatants?.forEach?.((c) => { if (c?.actor && !already.has(c.id)) candidates.push({ combatantId: c.id, name: c.name ?? c.actor.name, actor: c.actor }); });
      }
      const durationOk = !runningId && !delayed;
      let alloc = null;
      if (typeof context.onDistribute === "function") {
        try {
          alloc = await context.onDistribute({
            casterName: actor.name, effectName, extra, successes: result.successes, needed: result.division?.total ?? needed,
            kind: cast.result?.kind ?? "other", damage: cast.effect?.mechanic === "damage",
            strength: Math.max(0, (Number(division.strength) || 0) - extra), max: cast.result?.max ?? null,
            durationLevel: division.durationLevel ?? 0, durationOk,
            candidates: candidates.map(({ combatantId, name }) => ({ combatantId, name })),
          });
        } catch (err) { console.error("WodCombatManager onDistribute", err); }
      }
      const picked = (alloc?.targetIds ?? []).map(id => candidates.find(c => c.combatantId === id)).filter(Boolean);
      const out = spendExtraSuccesses(division, alloc ? { ...alloc, targets: picked.length } : null,
        { extra, max: cast.result?.max ?? null, durationOk, targetsAvailable: picked.length });
      division = out.division;
      const added = picked.slice(0, out.spent.targets);
      for (const c of added) entries.push({ combatantId: c.combatantId, actor: c.actor });
      distributed = { ...out.spent, unused: out.unused, targets: added.map(c => c.name), byGm: !!alloc };
      if (alloc) RollRecord.log("magick", "successes-distributed", { actorName: actor.name, effect: effectName, extra, ...distributed });
    }
    if (decision.strength != null && Number.isFinite(Number(decision.strength))) division.strength = Math.max(0, Number(decision.strength));
    if (cast.result?.max) division.strength = Math.min(cast.result.max, division.strength);
    const reached = cast.area ? entries : entries.slice(0, division.targetsReached ?? 1);
    // HDYDT "I Disbelieve!" (p.131): the GM rated the illusion's believability — each unwilling target it
    // reached rolls (Willpower, or Perception + Alertness) and sees through it with as many successes as the caster rolled
    const disbelieved = lands
      ? await WodCombatManager.#disbelieve({ actor, cast, decision, result, reached, isSelf, allied, key, effectName, resisted })
      : new Set();
    for (const name of context.castGone ?? []) applied.push({ name, applied: false, gone: true });
    if (lands) {
      const narrative = cast.result?.kind === "other";
      const affected = [];
      for (const e of reached) {
        const t = e.actor;
        // More than one target: each target's own countermagick takes successes off against them
        const cm = single ? 0 : (countered.get(key(e)) ?? 0);
        if (cm > 0 && result.successes - cm < (division.total ?? needed)) { applied.push({ name: t.name, applied: false, countered: cm }); continue; }
        if (disbelieved.has(key(e))) { applied.push({ name: t.name, applied: false, resisted: true }); continue; }
        affected.push({ e, t, cm });
      }
      for (const { e, t, cm } of affected) {
        // Life 3 sleep (BoS p. 102): Willpower, difficulty 6 — she stays awake only with more successes than the caster
        // HDYDT p.117 (all or nothing): she shrugs off a Mind Effect with more successes than the caster
        if (contest && !isSelf(e) && !allied(e)) {
          const r = await WodCombatManager.#willpowerResist(t, effectName);
          if (r) {
            const beats = r.successes > result.successes;
            resisted.push({ name: t.name, successes: r.successes, kind: "contest", beats, what: cast.effect?.resist === "willpowerContest" ? "sleep" : "mind" });
            if (beats) { applied.push({ name: t.name, applied: false, resisted: true }); continue; }
          }
        }
        // Binding a Spirit: the spirit fights it (Project Lead 2026-12-16)
        if (cast.effect?.resist === "spiritBinding" && !isSelf(e) && !allied(e)) {
          const b = await WodCombatManager.#spiritBinding(actor, t, cast, result, effectName);
          if (b) {
            resisted.push(b);
            if (!b.bound) { applied.push({ name: t.name, applied: false, resisted: true }); continue; }
          }
        }
        if (narrative && !cast.asStatus) { applied.push({ name: t.name, applied: true }); continue; } // the Storyteller describes it
        const r = await CastResultApplier.apply({
          caster: actor, targets: [t], result: cast.result,
          status: cast.asStatus ? { name: cast.asStatus.name ?? cast.name ?? null, note: cast.note ?? "" } : null,
          division: { ...division, targetsReached: 1, strength: Math.max(0, division.strength - cm) },
          combat, declarationId: context.declarationId ?? null, runningId, area: !!cast.area,
        });
        applied.push(...r.map(x => (cm ? { ...x, countered: cm } : x)));
      }
    }
    if (runningId && (cast.result?.kind === "other" || applied.some(a => a.applied))) {
      await CastResultApplier.startRunning(actor, {
        id: runningId,
        name: cast.name ?? describeResult(cast.result),
        targets: reached.map(e => e.actor.name),
        combatId: combat?.id ?? null,
        since: combat?.round ?? 0,
      });
    }
    RollRecord.log("magick", "cast-resolved", {
      actorName: actor.name, vulgarity, difficulty, needed, rolled: result.rolledSuccesses, successes: result.successes,
      countered: Object.fromEntries(countered), resisted, success: result.success, botch: result.botch, paradox: result.paradoxGained,
      result: cast.result, division: result.division, approved, applied,
      quintessence: qSpent, quintessenceDeclared: cast.quintessence ?? 0, willpower: willpowerSpent,
    });
    return {
      ...result,
      cast: { ...cast, vulgarity },
      castDifficulty: difficulty,
      vulgarity,
      approved,
      applied,
      ritual: ritualOut?.summary ?? null,
      resultText: ritualOut && !result.success ? ritualOut.text
        : result.success && delayed ? `${cast.effect.name} hangs ${cast.effect.delayLabel ?? ""} — it goes off when that time runs out (the GM)`
        : result.success ? describeResult({ ...cast.result, area: !!cast.area, effectName: cast.effect?.name ?? null, successes: result.successes }, {
        ...division,
        ...(runningId ? { duration: "running" } : {}),
      }) : null,
      runningId,
      quintessenceSpent: qSpent,
      distributed,
      resisted,
      partial: !ritual && !result.success && !result.botch && partialSuccess(result.successes, result.division?.total ?? needed),
      neededTotal: result.division?.total ?? needed,
      willpowerSpent,
    };
  }

  // ── Rituals (M20 pp.538–540; Project Lead 2026-12-16) ─────────────────────────────────────────────

  /** The ritual this turn carries on (or starts): the flag's state, or a new one from the declared cast. */
  static #ritualState(actor, cast, context, combat, { vulgarity, paradoxArgs }) {
    const flag = actor.getFlag?.("wodsystem", RITUAL_FLAG) ?? null;
    let s;
    if (context.castRitual.continuing && flag && (!flag.combatId || flag.combatId === combat?.id)) s = { ...flag };
    else {
      const { attempt: _a, extraModifiers: _m, ritual: _r, ...plain } = context.declaredCast ?? cast;
      const wpPerm = Number(actor.system?.miscellaneous?.willpower?.permanent ?? willpowerOf(actor.system)) || 0;
      const arete = CombatSnapshot.from(actor).capabilities?.aretePool ?? 0;
      s = startRitual({
        total: context.castRitual.total ?? castTotal({ needed: cast.needed, targets: (cast.targets ?? []).length, area: !!cast.area, extraDuration: cast.extraDuration }),
        maxRolls: ritualMaxRolls(wpPerm, arete),
        combatId: combat?.id ?? null,
        name: cast.effect?.name ?? cast.name ?? describeResult(cast.result),
        cast: { ...plain, vulgarity: null },
        targets: (cast.targets ?? []).map(t => ({ combatantId: t.combatantId, name: t.name })),
      });
      // the successes the Effect needs as the GM set them on the first turn (later turns declare it again)
      s.needed = Math.max(1, Number(context.castDecision?.needed ?? cast.needed) || 1);
    }
    s.vulgarity = vulgarity;
    s.paradoxArgs = paradoxArgs;
    s.lastRound = combat?.round ?? null;
    return s;
  }

  static #ritualSummary(s, outcome) {
    return { outcome, name: s.name, successes: s.successes, total: s.total, rolls: s.rolls, maxRolls: s.maxRolls,
      penalty: s.penalty, holding: !!s.holding, botches: s.botches, interferences: s.interferences };
  }

  static #ritualText(s, outcome, paradox = 0) {
    const v = { name: s.name, successes: s.successes, total: s.total, rolls: s.rolls, max: s.maxRolls, penalty: s.penalty, paradox };
    switch (outcome) {
      case "holding": return tx("Ritual.Holding", "Ritual botched — hold it together next turn (1 Willpower, 1 success), or it blows up", v);
      case "held": return tx("Ritual.Held", "Ritual held together: {successes}/{total} successes, +{penalty} difficulty", v);
      case "exhausted": return tx("Ritual.Exhausted", "Ritual spent after {rolls} rolls — it fails", v);
      case "disaster": return tx("Ritual.Disaster", "Ritual disaster — {paradox} Paradox", v);
      default: return tx("Ritual.Progress", "Ritual: {successes}/{total} successes after roll {rolls} of {max}", v);
    }
  }

  /** A turn's result that ends before any Arete roll (holding a botch together, interference). */
  static #ritualEarly(s, outcome, { cast, difficulty, vulgarity, paradox = 0, backlash = false }) {
    return {
      success: false, botch: outcome === "disaster", areteRoll: null, rolledSuccesses: 0, successes: s.successes,
      needed: s.total, neededTotal: s.total, paradoxGained: paradox, paradoxAdded: paradox, backlashTriggered: backlash,
      cast: { ...cast, vulgarity }, castDifficulty: difficulty, vulgarity, approved: true, applied: [], resisted: [],
      ritual: WodCombatManager.#ritualSummary(s, outcome), resultText: WodCombatManager.#ritualText(s, outcome, paradox),
      quintessenceSpent: 0, willpowerSpent: false,
    };
  }

  /**
   * Before the roll: interference (Willpower, difficulty 8 — the GM's tick) and the turn spent holding a
   * botch together (1 Willpower, 1 success, then +1). Returns the turn's result when there's no roll.
   */
  static async #ritualBeforeRoll(actor, s, context, combat, { cast, difficulty, vulgarity, effectName }) {
    const early = (state, outcome, more = {}) => WodCombatManager.#ritualEarly(state, outcome, { cast, difficulty, vulgarity, ...more });
    if (context.castRitual.interference) {
      const wpPerm = Number(actor.system?.miscellaneous?.willpower?.permanent ?? willpowerOf(actor.system)) || 0;
      const roll = wpPerm > 0 ? await WodDicePool.roll({
        actor, pool: wpPerm, difficulty: 8, rollType: "willpower", label: `${effectName}: keep the ritual going (Willpower)`,
        steps: [{ on: "pool", op: "base", label: "Willpower", value: wpPerm }, { on: "difficulty", op: "base", label: "ritual interference (M20 p.539)", value: 8 }],
      }) : null;
      const passed = !!roll && !roll.botch && (Number(roll.successes) || 0) > 0;
      const r = interfere(s, { passed });
      RollRecord.log("magick", "ritual-interference", { actorName: actor.name, passed, interferences: r.state.interferences, outcome: r.outcome });
      if (r.outcome === "disaster") {
        const end = await WodCombatManager.#ritualEnd(actor, r.state, "disaster");
        return early(r.state, "disaster", { paradox: end.paradox, backlash: end.backlash });
      }
      await actor.setFlag?.("wodsystem", RITUAL_FLAG, r.state);
      return early(r.state, "holding");
    }
    if (s.holding) {
      const wp = getSpendableWillpower(actor);
      const r = holdRitual(s, { willpower: wp?.current ?? 0 });
      RollRecord.log("magick", "ritual-hold", { actorName: actor.name, outcome: r.outcome, successes: r.state.successes });
      if (r.outcome === "disaster") {
        const end = await WodCombatManager.#ritualEnd(actor, r.state, "disaster");
        return early(r.state, "disaster", { paradox: end.paradox, backlash: end.backlash });
      }
      await actor.update({ [wp.path]: Math.max(0, wp.current - 1) });
      await actor.setFlag?.("wodsystem", RITUAL_FLAG, r.state);
      return { ...early(r.state, "held"), willpowerSpent: true };
    }
    return null;
  }

  /** After the roll: successes so far, penalties, the extra Paradox point; ends it if it's done, spent or botched twice. */
  static async #ritualAfterRoll(actor, s, result, combat, { effectName }) {
    const gained = result.botch ? 0 : Math.max(0, (Number(result.successes) || 0) - s.successes);
    const r = ritualRoll({ ...s, total: result.division?.total ?? s.total }, { gained, botch: !!result.botch });
    const state = { ...r.state, total: s.total };
    let paradox = 0;
    let backlash = false;
    // every roll after the first: one point, now (it goes away if the ritual succeeds)
    if (r.paradoxNow) paradox += (await ParadoxTracker.accumulate(actor, r.paradoxNow, "ritual-roll", { noBacklash: true }))?.addedAmount ?? 0;
    const outcome = r.outcome;
    if (outcome === "done" || outcome === "exhausted" || outcome === "disaster") {
      const end = await WodCombatManager.#ritualEnd(actor, state, outcome);
      paradox += end.paradox;
      backlash = end.backlash;
    } else await actor.setFlag?.("wodsystem", RITUAL_FLAG, state);
    RollRecord.log("magick", "ritual-roll", { actorName: actor.name, effect: effectName, gained, botch: !!result.botch, outcome,
      successes: state.successes, total: state.total, rolls: state.rolls, maxRolls: state.maxRolls, penalty: state.penalty, paradox });
    return { outcome, paradox, backlash, summary: WodCombatManager.#ritualSummary(state, outcome), text: WodCombatManager.#ritualText(state, outcome, paradox) };
  }

  /**
   * The ritual ends. Done: the extra points go away and the Effect's own Paradox is charged. Spent, or
   * ended (a skipped turn, given up — Project Lead 2026-12-16): the extra points go away; a vulgar Effect
   * still costs its point. Disaster: the botch's Paradox plus every extra point, as one backlash.
   * @returns {{ paradox: number, backlash: boolean }} the net change this made
   */
  static async #ritualEnd(actor, s, how) {
    const args = s.paradoxArgs ?? {};
    let paradox = 0;
    let backlash = false;
    if (how === "disaster") {
      const extra = (s.paradoxAdded ?? 0) + (s.paradoxKept ?? 0);
      if (extra > 0) await ParadoxTracker.discharge(actor, extra);
      const amount = paradoxFor({ vulgarity: s.vulgarity ?? "coincidental", success: false, botch: true, ...args }) + extra;
      if (amount > 0) {
        const r = await ParadoxTracker.accumulate(actor, amount, `botch-${s.vulgarity ?? "coincidental"}`);
        paradox += (r?.addedAmount ?? 0) - extra;
        backlash = !!r?.backlashTriggered;
      }
    } else {
      if ((s.paradoxAdded ?? 0) > 0) {
        await ParadoxTracker.discharge(actor, s.paradoxAdded);
        paradox -= s.paradoxAdded;
      }
      const amount = paradoxFor({ vulgarity: s.vulgarity ?? "coincidental", success: how === "done", botch: false, ...args });
      if (amount > 0) {
        const r = await ParadoxTracker.accumulate(actor, amount, args.rule === "ward" ? "ward" : "vulgar-cast", { noBacklash: args.rule === "ward" });
        paradox += r?.addedAmount ?? 0;
        backlash = !!r?.backlashTriggered;
      }
    }
    await actor.unsetFlag?.("wodsystem", RITUAL_FLAG);
    RollRecord.log("magick", "ritual-ended", { actorName: actor.name, effect: s.name, how, successes: s.successes, total: s.total,
      rolls: s.rolls, paradox, backlash });
    return { paradox, backlash };
  }

  /** End of the round: a ritual its caster didn't carry on this round ends (a botch nobody held blows up). */
  static async #ritualsSkipped(combat) {
    const actors = [];
    combat.combatants?.forEach?.((c) => { if (c?.actor && !actors.includes(c.actor)) actors.push(c.actor); });
    for (const actor of actors) {
      const s = actor.getFlag?.("wodsystem", RITUAL_FLAG);
      if (!s || (s.combatId && s.combatId !== combat.id)) continue;
      if (s.lastRound === (combat.round ?? null)) continue;
      await WodCombatManager.#ritualEnd(actor, s, s.holding ? "disaster" : "ended");
    }
  }

  /** The caster gives the ritual up (the palette): it ends — a botch waiting to be held blows up. */
  static async abandonRitual(actor) {
    const s = actor?.getFlag?.("wodsystem", RITUAL_FLAG);
    if (!s) return null;
    return WodCombatManager.#ritualEnd(actor, s, s.holding ? "disaster" : "ended");
  }

  /** Flag holding a ritual in progress (M20 pp.538–540). */
  static get RITUAL_FLAG() { return RITUAL_FLAG; }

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

        RollRecord.log("effect", "persistWhile-invalidated", {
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
              RollRecord.log("effect", "linked-effect-cleanup", {
                actorName: actor.name, targetName: targetActor.name,
                sourceEffect: conditionId, linkedEffectId: linkedEffect.effectId,
                reason: "source effect persistWhile invalidated",
              });
            } else {
              RollRecord.log("effect", "linked-effect-cleanup-skipped", {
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
      if (Array.isArray(context.steps)) stepAdd(context.steps, "pool", "aimed (M20 +1 die per turn)", accumulators.aiming.bonus);
      context._consumedEffects = context._consumedEffects ?? [];
      context._consumedEffects.push({ effectId: "aiming", bonus: accumulators.aiming.bonus, turns: accumulators.aiming.turns ?? accumulators.aiming.bonus });
      await CombatMemory.set(actor, "accumulators", { ...accumulators, aiming: null });
      // Remove the ActiveEffect
      if (game.wod?.coreEffectsManager) {
        await game.wod.coreEffectsManager.disableCoreEffect(actor, "aiming", "combat");
      }
    }

    // PROP-009: a cast bonus for attacks (Spot Weakness, Velocity Boost…) — every attack while it lasts
    if (ATTACK_ACTIONS.has(actionId)) {
      for (const m of CastResultApplier.attackBonuses(actor)) {
        if (m.on === "dice") context.pool = (context.pool ?? 0) + m.value;
        else context.difficulty = (context.difficulty ?? 6) + m.value;
        if (Array.isArray(context.steps)) stepAdd(context.steps, m.on === "dice" ? "pool" : "difficulty", m.label, m.value);
      }
    }

    // Reading Opponent: consumed on next action vs the studied target
    if (target && accumulators.readingOpponent?.bonus > 0) {
      const storedTargetId = accumulators.readingOpponent.targetId;
      if (!storedTargetId || storedTargetId === target.id) {
        context.pool = (context.pool ?? 0) + accumulators.readingOpponent.bonus;
        if (Array.isArray(context.steps)) stepAdd(context.steps, "pool", "reading the opponent", accumulators.readingOpponent.bonus);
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
  /** Is the active scene dark (night vision scopes)? Replaceable (tests, other lighting UIs). */
  static isDark(combat = null) {
    // The scene the fight is on (not whichever scene is active)
    const scene = combat?.scene ?? game.combat?.scene ?? game.scenes?.active;
    const level = scene?.environment?.darknessLevel ?? scene?.darkness ?? 0;
    return Number(level) >= 0.5;
  }

  /**
   * STORY-13.9: after an attack, the weapon / mode's statuses (causesStatus) on whoever it hit —
   * the target, or everyone a blast caught — unless resisted; and the round's lingering damage.
   * Timed statuses and lingering damage are kept on the victim's flags; processItemTimers runs them.
   * @returns {Promise<Array<{ name, status?, applied?, resisted?, turns?, lingering? }>>}
   */
  static async #applyItemEffects({ combat, result, target, causes = [], lingering = null, sourceName = null }) {
    const notes = [];
    if (!causes.length && !lingering) return notes;
    // A blast victim's successes are the blast levels that reached them (gas: see AreaAttack),
    // not the thrower's attack roll (review 2026-12-12)
    const areaActor = (v) => combat?.combatants?.get?.(v.combatantId)?.actor ?? (v.isTarget || String(v.combatantId).startsWith("target:") ? target : null);
    const victims = result.area
      ? (result.areaVictims ?? []).map(v => ({ actor: areaActor(v), netSuccesses: v.successes ?? v.levels ?? 0, netDamage: v.netDamage }))
      // An attack that can't touch the target (immune; an unmaterialized spirit) brings nothing with it
      : (result.targetImmune || result.noEffect ? [] : [{ actor: target, netSuccesses: result.netSuccesses ?? 0, netDamage: result.netDamage ?? 0 }]);
    const round = combat?.round ?? game.combat?.round ?? 0;
    for (const v of victims) {
      const victim = v.actor;
      if (!victim) continue;
      for (const cause of causes) {
        if (!causeTriggered(cause, v)) continue;
        const statusName = game.wod?.statusEffectManager?.getEffectTemplate?.(cause.status)?.name ?? cause.status;
        // Resistance roll (if any): one success shrugs it off
        if (cause.resistAttribute) {
          const snap = CombatSnapshot.from(victim);
          // Willpower isn't an attribute: a Willpower roll is the permanent rating (M20)
          const pool = cause.resistAttribute === "willpower"
            ? (Number(snap.system?.miscellaneous?.willpower?.permanent ?? snap.system?.miscellaneous?.willpower?.temporary) || 0)
            : (Number(snap.system?.attributes?.[cause.resistAttribute]) || 0);
          const roll = pool > 0 ? await WodDicePool.roll({ actor: victim, pool, difficulty: Number(cause.resistDifficulty) || 6,
            rollType: "resist-status", label: `Resist ${statusName}` }) : null;
          if ((roll?.successes ?? 0) > 0) {
            notes.push({ name: victim.name, status: statusName, resisted: true });
            continue;
          }
        }
        const turns = causeDuration(cause, v.netSuccesses);
        const sourceId = `item-${cause.status}-${round}`;
        const applied = await CombatConditionApplicator.apply(victim, cause.status, { sourceId });
        // One timer per status: hit again while it's on, the longer time wins (two causes in one
        // round used to share a source and the shorter timer took the status off early)
        const timers = victim.getFlag?.("wodsystem", "itemStatusTimers") ?? [];
        const running = timers.find(t => t.effectId === cause.status);
        if (applied?.applied && turns > 0) {
          await victim.setFlag?.("wodsystem", "itemStatusTimers", [...timers, { effectId: cause.status, sourceId, untilRound: round + turns }]);
        } else if (applied?.alreadyActive && running) {
          const next = turns > 0
            ? timers.map(t => (t === running ? { ...t, untilRound: Math.max(t.untilRound, round + turns) } : t))
            : timers.filter(t => t !== running); // now until it ends the status's own way
          await victim.setFlag?.("wodsystem", "itemStatusTimers", next);
        }
        notes.push({ name: victim.name, status: statusName, applied: !!applied?.applied, already: !!applied?.alreadyActive, turns });
        RollRecord.log("effect", "item-status", { target: victim.name, status: cause.status, turns, source: sourceName });
      }
      if (lingering && v.netSuccesses > 0) {
        const list = victim.getFlag?.("wodsystem", "lingeringDamage") ?? [];
        await victim.setFlag?.("wodsystem", "lingeringDamage", [...list, { ...lingering, turnsLeft: lingering.turns }]);
        notes.push({ name: victim.name, lingering: { ...lingering } });
        RollRecord.log("effect", "lingering-damage-started", { target: victim.name, ...lingering });
      }
      // Someone outside the combat tracker: remembered on the combat so their timers still run
      await WodCombatManager.#rememberOutsider(combat, victim);
    }
    return notes;
  }

  /** Actors with item timers / lingering damage who aren't combatants (flag on the combat). */
  static async #rememberOutsider(combat, actor) {
    if (!combat?.getFlag || !actor) return;
    let inFight = false;
    combat.combatants?.forEach?.(c => { if (c.actor === actor || (c.actor?.id && c.actor.id === actor.id && !actor.isToken)) inFight = true; });
    if (inFight) return;
    const hasState = (actor.getFlag?.("wodsystem", "itemStatusTimers") ?? []).length || (actor.getFlag?.("wodsystem", "lingeringDamage") ?? []).length;
    if (!hasState) return;
    const ref = actor.uuid ?? actor.id;
    const list = combat.getFlag("wodsystem", "itemEffectOutsiders") ?? [];
    if (!list.includes(ref)) await combat.setFlag("wodsystem", "itemEffectOutsiders", [...list, ref]);
  }

  /** Everyone whose item timers / lingering damage this combat runs: combatants and outsiders. */
  static #itemTimerActors(combat) {
    const out = [];
    combat?.combatants?.forEach?.(c => { if (c?.actor) out.push({ actor: c.actor, combatant: c }); });
    for (const ref of combat?.getFlag?.("wodsystem", "itemEffectOutsiders") ?? []) {
      const actor = (typeof fromUuidSync === "function" ? fromUuidSync(ref) : null) ?? game.actors?.get?.(ref) ?? null;
      if (actor && !out.some(o => o.actor === actor)) out.push({ actor, combatant: null });
    }
    return out;
  }

  /**
   * The combat ends (review 2026-12-12): timed item statuses come off and lingering damage stops,
   * for combatants and anyone outside the tracker they reached. Called from deleteCombat.
   */
  static async endItemEffects(combat) {
    for (const { actor } of WodCombatManager.#itemTimerActors(combat)) {
      if (!actor?.getFlag) continue;
      try {
        for (const t of actor.getFlag("wodsystem", "itemStatusTimers") ?? []) {
          await CombatConditionApplicator.dropSource(actor, t.effectId, t.sourceId);
        }
        if ((actor.getFlag("wodsystem", "itemStatusTimers") ?? []).length) await actor.setFlag("wodsystem", "itemStatusTimers", []);
        if ((actor.getFlag("wodsystem", "lingeringDamage") ?? []).length) await actor.setFlag("wodsystem", "lingeringDamage", []);
      } catch (err) {
        console.error(`WodCombatManager.endItemEffects | ${actor.name}:`, err);
      }
    }
  }

  /**
   * STORY-13.9: end of the round — lingering damage from items takes its turn (soaked as usual),
   * and item statuses whose time is up come off.
   * @returns {Promise<Array>} tick entries (same shape as processOngoingEffects')
   */
  static async processItemTimers(combat) {
    const out = [];
    if (!combat?.combatants) return out;
    const round = combat.round ?? 0;
    for (const { actor, combatant } of WodCombatManager.#itemTimerActors(combat)) {
      if (!actor?.getFlag) continue;
      try {
        const lingering = actor.getFlag("wodsystem", "lingeringDamage") ?? [];
        // A defeated character isn't burned / bled further (the timers below still run out)
        if (lingering.length && combatant && isOutOfFight(combatant)) {
          await actor.setFlag("wodsystem", "lingeringDamage", []);
        } else if (lingering.length) {
          const left = [];
          for (const l of lingering) {
            let levels = Number(l.levels) || 0;
            if (Number(l.dice) > 0) {
              const roll = await WodDicePool.roll({ actor, pool: Number(l.dice), difficulty: 6, rollType: "lingering-damage", label: l.name });
              levels = roll?.successes ?? 0;
            }
            const hurt = levels > 0 ? await soakAndApply(actor, levels, l.type ?? "L") : { netDamage: 0, healthUpdate: null };
            // Stunned / Incapacitated by it, like any other damage
            if (hurt.healthUpdate) await CombatConditionApplicator.applyFromResult(actor, combatant, hurt.healthUpdate);
            out.push({ actorId: actor.id, actorName: actor.name, effectName: l.name, damage: hurt.netDamage, damageType: l.type ?? "L", healthUpdate: hurt.healthUpdate });
            if ((Number(l.turnsLeft) || 0) > 1) left.push({ ...l, turnsLeft: Number(l.turnsLeft) - 1 });
          }
          await actor.setFlag("wodsystem", "lingeringDamage", left);
        }
        const timers = actor.getFlag("wodsystem", "itemStatusTimers") ?? [];
        if (timers.length) {
          const keep = timers.filter(t => round < t.untilRound);
          for (const t of timers.filter(t => round >= t.untilRound)) {
            await CombatConditionApplicator.dropSource(actor, t.effectId, t.sourceId);
            RollRecord.log("effect", "item-status-expired", { actorName: actor.name, status: t.effectId });
          }
          if (keep.length !== timers.length) await actor.setFlag("wodsystem", "itemStatusTimers", keep);
        }
      } catch (err) {
        console.error(`WodCombatManager.processItemTimers | ${actor.name}:`, err);
      }
    }
    return out;
  }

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
            RollRecord.log("tick", "tick-processed", { actorName: actor.name, effectName: effect.name, damage, damageType: tick.damageType ?? "B" });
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
