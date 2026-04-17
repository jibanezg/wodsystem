/**
 * WodPatchEmUpDialog — Patch 'Em Up healer selection UI (STORY-048 / R46).
 * Opens when a player clicks the Patch 'Em Up action.
 * Lets the healer select a patient from eligible combatants.
 * Eligibility checked by PatchEmUpResolver.checkEligibility().
 *
 * Foundry Dialog rendering deferred to runtime.
 */
export class WodPatchEmUpDialog {
  /**
   * Prompt healer to select a patient.
   * @param {Actor} healer
   * @param {Object[]} eligiblePatients — array of { actor, combatant, eligibility }
   * @returns {Promise<{ patientActor: Actor }|null>}
   */
  static async prompt(healer, eligiblePatients) {
    const dialogData = WodPatchEmUpDialog.buildDialogData(healer, eligiblePatients);
    return { dialogData, selectedPatient: null };
  }

  static buildDialogData(healer, eligiblePatients) {
    return {
      healerName: healer?.name ?? "Healer",
      medicine: healer?.system?.abilities?.medicine ?? 0,
      patients: (eligiblePatients ?? []).map(entry => ({
        id: entry.actor?.id,
        name: entry.actor?.name ?? "Patient",
        patchCount: entry.actor?.system?.combat?.patchCount ?? 0,
        stamina: entry.actor?.system?.attributes?.stamina ?? 0,
        lethalDamage: entry.eligibility?.lethalDamage ?? 0,
        eligible: entry.eligibility?.eligible ?? false,
        reason: entry.eligibility?.reason ?? null,
      })),
    };
  }
}
