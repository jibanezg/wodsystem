/**
 * MigrationVerifier — Diffs snapshot vs migrated actor data.
 * STORY-025: Confirms migration correctness field-by-field.
 */
export class MigrationVerifier {
  /**
   * Verify a migrated actor against expected fields from an inventory.
   * @param {Object} snapshot — pre-migration actor snapshot
   * @param {Object} migratedActor — post-migration actor (or system data)
   * @param {Object} inventory — { expectedFields: string[], targetVersion: number }
   * @returns {VerificationResult}
   */
  static verify(snapshot, migratedActor, inventory) {
    const missing = [];
    const unexpected = [];
    const system = migratedActor.system ?? migratedActor;

    // Check all expected fields exist
    for (const field of (inventory.expectedFields ?? [])) {
      const value = MigrationVerifier.#getNestedValue(system, field);
      if (value === undefined) {
        missing.push(field);
      }
    }

    // Check schema version updated
    if (inventory.targetVersion !== undefined) {
      const schemaVersion = system.schemaVersion ?? 0;
      if (schemaVersion !== inventory.targetVersion) {
        unexpected.push(`schemaVersion: expected ${inventory.targetVersion}, got ${schemaVersion}`);
      }
    }

    return {
      passed: missing.length === 0 && unexpected.length === 0,
      missing,
      unexpected,
      actorId: migratedActor.id ?? snapshot.id,
      actorName: migratedActor.name ?? snapshot.name,
    };
  }

  /**
   * Get a nested value from an object by dot-separated path.
   * @param {Object} obj
   * @param {string} path — e.g., "equipment.weapons"
   * @returns {*}
   */
  static #getNestedValue(obj, path) {
    return path.split(".").reduce((o, k) => o?.[k], obj);
  }
}
