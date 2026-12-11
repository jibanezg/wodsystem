import { DamageApplicator } from "./damage-applicator.js";
import { WOD_HOOKS, WodHooks } from "../../hooks/wod-hooks.js";

/**
 * PatchEmUpResolver — Domain logic for Patch 'Em Up field medicine (R46).
 *
 * Wits + Medicine, difficulty 8. Each success heals 1 level of lethal.
 * Botch worsens patient by 1 level.
 *
 * Constraints enforced before rolling:
 * - Healer has Medicine 3+
 * - Patient not at Crippled or Incapacitated
 * - Patient Stamina >= 2
 * - Patch count < patient Stamina
 */
export class PatchEmUpResolver {
  /**
   * Check if a healer can patch a patient.
   * @param {Object} healer — snapshot or actor-like with system.abilities.medicine
   * @param {Object} patient — snapshot or actor-like with system data
   * @returns {{ eligible: boolean, reason?: string }}
   */
  static checkEligibility(healer, patient) {
    const medicine = healer.system?.abilities?.medicine ?? 0;
    if (medicine < 3) {
      return { eligible: false, reason: "Healer requires Medicine 3+" };
    }

    const health = patient.system?.miscellaneous?.health;
    if (!health?.levels) {
      return { eligible: false, reason: "Patient has no health track" };
    }

    // Check if patient is at Crippled (index 5) or Incapacitated (index 6)
    const crippled = health.levels[5]?.marked;
    const incapacitated = health.levels[health.levels.length - 1]?.marked;
    if (crippled || incapacitated) {
      return { eligible: false, reason: "Patient is Crippled or Incapacitated" };
    }

    const stamina = patient.system?.attributes?.stamina ?? 0;
    if (stamina < 2) {
      return { eligible: false, reason: "Patient Stamina too low (requires 2+)" };
    }

    const patchCount = patient.flags?.wodsystem?.patchCount ?? 0;
    if (patchCount >= stamina) {
      return { eligible: false, reason: "Maximum patches already applied" };
    }

    // Check patient actually has lethal damage to heal
    const hasLethal = health.levels.some(l => l.marked && l.damageType === "L");
    if (!hasLethal) {
      return { eligible: false, reason: "Patient has no lethal damage to heal" };
    }

    return { eligible: true };
  }

  /**
   * Resolve a Patch 'Em Up attempt.
   * @param {Actor} healer — live actor document
   * @param {Actor} patient — live actor document
   * @returns {Promise<PatchResult>}
   */
  static async resolve(healer, patient) {
    const eligibility = PatchEmUpResolver.checkEligibility(healer, patient);
    if (!eligibility.eligible) {
      return { success: false, eligible: false, reason: eligibility.reason };
    }

    const wits = healer.system?.attributes?.wits ?? 0;
    const medicine = healer.system?.abilities?.medicine ?? 0;
    const pool = wits + medicine;

    // Roll Wits + Medicine, difficulty 8
    const roll = await WodDicePool.roll({ pool, difficulty: 8 });

    // Botch: worsen patient by 1 level
    if (roll.botch) {
      const worsenResult = await DamageApplicator.apply(patient, 1, "L", 0, { skipSoak: true });
      const result = {
        success: false,
        eligible: true,
        botch: true,
        roll,
        levelsHealed: 0,
        healthUpdate: worsenResult,
      };
      await WodHooks.callSequential(WOD_HOOKS.PATCH_APPLIED, result);
      return result;
    }

    // No successes: nothing happens
    if (roll.successes <= 0) {
      const result = {
        success: false,
        eligible: true,
        botch: false,
        roll,
        levelsHealed: 0,
        healthUpdate: null,
      };
      await WodHooks.callSequential(WOD_HOOKS.PATCH_APPLIED, result);
      return result;
    }

    // Success: heal lethal levels
    const healthUpdate = await DamageApplicator.patch(patient, roll.successes);

    // Increment patch count
    const currentCount = patient.flags?.wodsystem?.patchCount ?? 0;
    const newCount = currentCount + 1;
    await patient.update({ "flags.wodsystem.patchCount": newCount });

    // Compute recovery multiplier (doubles per patch)
    const recoveryMultiplier = Math.pow(2, newCount);

    const result = {
      success: true,
      eligible: true,
      botch: false,
      roll,
      levelsHealed: healthUpdate.levelsHealed ?? 0,
      healthUpdate,
      patchCount: newCount,
      recoveryMultiplier,
    };

    await WodHooks.callSequential(WOD_HOOKS.PATCH_APPLIED, result);
    return result;
  }
}
