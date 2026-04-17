import { MigrationVerifier } from "./migration-verifier.js";

/**
 * MigrationRunner — Orchestrates migration transforms.
 * STORY-025: Processes actors against a MigrationInventory.
 * Supports dry run (diff without writes) and live mode.
 */
export class MigrationRunner {
  /**
   * Run migration for all actors.
   * @param {Actor[]} actors
   * @param {Object} inventory — { transforms, expectedFields, targetVersion }
   * @param {Object} [options={}] — { dryRun }
   * @returns {Promise<MigrationRunResult[]>}
   */
  static async run(actors, inventory, options = {}) {
    const results = [];

    for (const actor of actors) {
      const result = await MigrationRunner.#migrateActor(actor, inventory, options);
      results.push(result);
    }

    return results;
  }

  /**
   * Migrate a single actor.
   * @param {Actor} actor
   * @param {Object} inventory
   * @param {Object} options
   * @returns {Promise<MigrationRunResult>}
   */
  static async #migrateActor(actor, inventory, options) {
    const previousVersion = actor.system?.schemaVersion ?? 0;

    // Skip if already at target version
    if (previousVersion >= (inventory.targetVersion ?? 1)) {
      return {
        actorId: actor.id,
        actorName: actor.name,
        actorType: actor.type,
        previousSchemaVersion: previousVersion,
        newSchemaVersion: previousVersion,
        fieldsTransformed: [],
        verificationResult: { passed: true, missing: [], unexpected: [] },
        skipped: true,
        error: null,
      };
    }

    // Skip actor types not in scope
    if (inventory.actorTypes && !inventory.actorTypes.includes(actor.type)) {
      return {
        actorId: actor.id,
        actorName: actor.name,
        actorType: actor.type,
        previousSchemaVersion: previousVersion,
        newSchemaVersion: previousVersion,
        fieldsTransformed: [],
        verificationResult: { passed: true, missing: [], unexpected: [] },
        skipped: true,
        error: null,
      };
    }

    try {
      // Apply transforms
      const fieldsTransformed = [];
      const updates = {};

      for (const transform of (inventory.transforms ?? [])) {
        const fieldResult = transform(actor.system, actor);
        if (fieldResult) {
          Object.assign(updates, fieldResult.updates ?? {});
          fieldsTransformed.push(...(fieldResult.fields ?? []));
        }
      }

      // Set schema version
      updates["system.schemaVersion"] = inventory.targetVersion ?? 1;

      // Dry run: only compute diff, don't write
      if (!options.dryRun) {
        await actor.update(updates);
      }

      // Verify
      const verificationResult = MigrationVerifier.verify(
        { id: actor.id, name: actor.name },
        options.dryRun ? { ...actor, system: { ...actor.system, ...updates } } : actor,
        inventory
      );

      return {
        actorId: actor.id,
        actorName: actor.name,
        actorType: actor.type,
        previousSchemaVersion: previousVersion,
        newSchemaVersion: inventory.targetVersion ?? 1,
        fieldsTransformed,
        verificationResult,
        skipped: false,
        error: null,
      };
    } catch (err) {
      return {
        actorId: actor.id,
        actorName: actor.name,
        actorType: actor.type,
        previousSchemaVersion: previousVersion,
        newSchemaVersion: previousVersion,
        fieldsTransformed: [],
        verificationResult: { passed: false, missing: [], unexpected: [err.message] },
        skipped: false,
        error: err.message,
      };
    }
  }
}
