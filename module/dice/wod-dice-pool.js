/**
 * World of Darkness 20th Anniversary Edition Dice Pool
 * Handles rolling and calculating results for WoD dice pools.
 *
 * Two APIs:
 *  - Static: WodDicePool.roll(rollContext) — uses EffectRegistry for modifiers (STORY-005)
 *  - Instance: new WodDicePool(pool, diff, opts).roll() — legacy, preserved for backward compatibility
 *
 * ADR-022: WodDicePool only applies direction:"self" modifiers.
 * Opponent-directed modifiers are applied by the CALLER before passing rollContext.
 */
import { newSteps, explain, stepAdd, stepClamp } from "../record/roll-steps.js";

export class WodDicePool {

  // ─── Static API (STORY-005) ───────────────────────────────────────

  /**
   * Roll a dice pool with modifiers collected from EffectRegistry.
   * @param {Object} rollContext
   * @param {string} rollContext.rollType - "attack"|"defense"|"damage"|"soak"|"arete"|"ability"
   * @param {Object} [rollContext.actor] - Actor document (for EffectRegistry lookup)
   * @param {number} rollContext.pool - Base dice pool
   * @param {number} [rollContext.difficulty=6] - Target number
   * @param {boolean} [rollContext.specialty=false] - 10s count as 2 successes
   * @param {WodModifier[]} [rollContext.extraModifiers=[]] - Caller-supplied modifiers (e.g., opponent-directed)
   * @returns {Promise<RollResult>}
   */
  static async roll(rollContext) {
    const {
      actor = null,
      pool: basePool = 0,
      difficulty: baseDifficulty = 6,
      specialty = false,
      extraModifiers = [],
      effectsApplied = false,
    } = rollContext;

    // Collect modifiers from EffectRegistry (direction:"self" only). Callers that already
    // folded them into pool/difficulty (CombatResolver attack step) pass effectsApplied
    // so wound penalties and effects aren't counted twice.
    let registryModifiers = [];
    if (actor && !effectsApplied && game.wod?.effects) {
      registryModifiers = game.wod.effects.getModifiers(actor, rollContext);
    }

    // Merge registry modifiers + caller-supplied modifiers
    const allModifiers = [...registryModifiers, ...extraModifiers];

    // PROP-013: how this roll's pool and difficulty were built (the caller's steps, then ours)
    const steps = newSteps(rollContext.steps);
    explain(steps, "pool", basePool, "asked for");
    explain(steps, "difficulty", baseDifficulty, "asked for");
    const modLabel = (m) => m.label ?? m.name ?? m.source ?? m.reason ?? m.type;

    // Apply modifiers by type
    let finalPool = basePool;
    let finalDifficulty = baseDifficulty;
    let autoSuccesses = 0;
    let autoFails = 0;
    let willpowerSuccesses = 0; // M20: Willpower success — never cancelled by 1s

    for (const mod of allModifiers) {
      switch (mod.type) {
        case "dice":
          finalPool += mod.value;
          stepAdd(steps, "pool", modLabel(mod), mod.value);
          break;
        case "difficulty":
          finalDifficulty += mod.value;
          stepAdd(steps, "difficulty", modLabel(mod), mod.value);
          break;
        case "autoSuccess":
          autoSuccesses += mod.value;
          break;
        case "autoFail":
          autoFails += mod.value;
          break;
        case "willpower":
          willpowerSuccesses += Math.max(0, Number(mod.value) || 0);
          break;
        default:
          finalPool += mod.value; // legacy fallback
          stepAdd(steps, "pool", modLabel(mod), mod.value);
      }
    }

    // Clamp (guard against NaN from bad modifier values or bad input)
    const poolBefore = finalPool;
    const diffBefore = finalDifficulty;
    if (!Number.isFinite(finalPool)) {
      finalPool = 1;
    }
    finalPool = Math.max(1, finalPool);
    if (!Number.isFinite(finalDifficulty)) finalDifficulty = 6;
    finalDifficulty = Math.max(2, Math.min(10, finalDifficulty));
    stepClamp(steps, "pool", poolBefore, finalPool, "at least 1 die");
    stepClamp(steps, "difficulty", diffBefore, finalDifficulty);

    // Roll Nd10
    const roll = new Roll(`${finalPool}d10`);
    await roll.evaluate();

    // Process results
    const dice = [];
    let successes = autoSuccesses - autoFails; // auto-fails cancel successes like rolled 1s
    let ones = autoFails;
    let rawDiceSuccesses = 0;

    roll.dice[0].results.forEach(r => {
      const value = r.result;
      let dieClass = "failure";

      if (value === 1) {
        ones++;
        successes--;
        dieClass = "one";
      } else if (value >= finalDifficulty) {
        rawDiceSuccesses++;
        if (specialty && value === 10) {
          successes += 2;
          dieClass = "specialty";
        } else {
          successes++;
          dieClass = "success";
        }
      }

      dice.push({ value, class: dieClass });
    });

    // M20: Botch only when NO dice showed a success AND at least one die showed a 1
    const rolledOnes = ones - autoFails;
    // A Willpower success can't be cancelled, so a roll that spent one can't botch.
    const botch = rawDiceSuccesses === 0 && rolledOnes > 0 && willpowerSuccesses === 0;

    const result = {
      successes: Math.max(0, successes) + willpowerSuccesses,
      willpowerSuccesses,
      ones,
      botch,
      total: roll.total,
      dice,
      modifiers: allModifiers,
      finalPool,
      finalDifficulty,
      steps,
    };

    // PROP-013: every roll goes into the Roll Record (silent; never breaks a roll)
    try {
      const rec = game.wod?.record?.roll?.({
        actor, rollType: rollContext.rollType ?? "roll",
        label: rollContext.label ?? rollContext.weaponName ?? rollContext.rollType ?? "Roll",
        target: rollContext.target ?? rollContext.targetActor ?? null,
        weapon: rollContext.weaponName ?? null,
        action: rollContext.actionId ?? null,
        maneuver: rollContext.maneuverLabel ?? rollContext.maneuverId ?? null,
        pool: basePool, difficulty: baseDifficulty, finalPool, finalDifficulty,
        specialty, dice, successes: result.successes, ones, botch, willpower: willpowerSuccesses,
        steps,
      });
      if (rec) result.recordId = rec.id;
    } catch (err) { console.warn("[WoD] roll record failed", err); }

    return result;
  }

  // ─── Instance API (legacy — preserved for backward compatibility) ──

  constructor(poolSize, difficulty = 6, options = {}) {
    this.poolSize = Math.max(1, poolSize);
    this.difficulty = Math.max(2, Math.min(10, difficulty));
    this.specialty = options.specialty || false;
    this.automatic = options.automatic || false;
    this.modifiers = options.modifiers || [];
  }

  /**
   * Roll the dice pool (legacy instance method).
   * @returns {Promise<Object>} Roll results
   */
  async roll() {
    let finalPool = this.poolSize;
    let finalDifficulty = this.difficulty;
    let autoSuccesses = 0;
    let autoFails = 0;
    let willpowerSuccesses = 0; // M20: Willpower success — never cancelled by 1s

    this.modifiers.forEach(mod => {
      const modType = mod.type || "poolBonus";
      switch (modType) {
        case "poolBonus":
          finalPool += mod.value;
          break;
        case "difficultyMod":
          finalDifficulty += mod.value;
          break;
        case "autoSuccess":
          autoSuccesses += mod.value;
          break;
        case "autoFail":
          autoFails += mod.value;
          break;
        case "willpower":
          willpowerSuccesses += Math.max(0, Number(mod.value) || 0);
          break;
        default:
          finalPool += mod.value;
      }
    });

    finalPool = Math.max(1, finalPool);
    finalDifficulty = Math.max(2, Math.min(10, finalDifficulty));

    const roll = new Roll(`${finalPool}d10`);
    await roll.evaluate();

    const results = [];
    let successes = autoSuccesses - autoFails; // auto-fails cancel successes like rolled 1s
    let ones = autoFails;
    let rawDiceSuccesses = 0;

    roll.dice[0].results.forEach(r => {
      const value = r.result;
      let dieClass = "failure";

      if (value === 1) {
        ones++;
        successes--;
        dieClass = "one";
      } else if (value >= finalDifficulty) {
        rawDiceSuccesses++;
        if (this.specialty && value === 10) {
          successes += 2;
          dieClass = "specialty";
        } else {
          successes++;
          dieClass = "success";
        }
      }

      results.push({ value, class: dieClass });
    });

    const rolledOnes = ones - autoFails;
    // A Willpower success can't be cancelled, so a roll that spent one can't botch.
    const isBotch = rawDiceSuccesses === 0 && rolledOnes > 0 && willpowerSuccesses === 0;
    const finalSuccesses = Math.max(0, successes) + willpowerSuccesses;
    const isSuccess = finalSuccesses > 0;

    return {
      roll,
      basePool: this.poolSize,
      baseDifficulty: this.difficulty,
      appliedModifiers: this.modifiers,
      successes: finalSuccesses,
      willpowerSuccesses,
      ones,
      isBotch,
      isSuccess,
      results,
      finalPool,
      difficulty: finalDifficulty,
      autoSuccesses,
      autoFails,
    };
  }
}
