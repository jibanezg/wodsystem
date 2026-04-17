/**
 * MigrationRollback — Restores actor data from pre-migration snapshot.
 * STORY-027: Two methods — in-system (from settings) and file-based (from JSON).
 *
 * Critical: deletes all Items with flags.wodsystem.migratedIn === "v1".
 */
export class MigrationRollback {
  /**
   * Rollback a single actor from stored snapshot.
   * @param {Actor} actor — live actor document
   * @param {Object} snapshot — pre-migration snapshot for this actor
   * @returns {Promise<RollbackResult>}
   */
  static async rollbackActor(actor, snapshot) {
    if (!actor || !snapshot) {
      return { success: false, error: "Missing actor or snapshot" };
    }

    // Delete migration-created items
    const migratedItems = (actor.items ?? []).filter(
      i => i.flags?.wodsystem?.migratedIn === "v1"
    );
    const deletedItemIds = migratedItems.map(i => i.id);

    if (deletedItemIds.length > 0 && actor.deleteEmbeddedDocuments) {
      await actor.deleteEmbeddedDocuments("Item", deletedItemIds);
    }

    // Restore system data from snapshot
    await actor.update({
      system: snapshot.system,
      "system.schemaVersion": snapshot.system?.schemaVersion ?? 0,
      "system.migrationStatus": "rolled-back",
    });

    return {
      success: true,
      actorId: actor.id,
      actorName: actor.name,
      itemsDeleted: deletedItemIds.length,
      restoredVersion: snapshot.system?.schemaVersion ?? 0,
    };
  }

  /**
   * Rollback multiple actors from a snapshot file.
   * @param {Object} snapshotJson — full MigrationSnapshot from WodMigrationExtractor
   * @param {Actor[]} actors — game.actors or subset
   * @returns {Promise<RollbackResult[]>}
   */
  static async restoreFromFile(snapshotJson, actors) {
    const results = [];
    const actorMap = new Map(actors.map(a => [a.id, a]));

    for (const [actorId, snapshot] of Object.entries(snapshotJson.actors ?? {})) {
      const actor = actorMap.get(actorId);
      if (!actor) {
        results.push({ success: false, actorId, error: "Actor not found in current world" });
        continue;
      }
      const result = await MigrationRollback.rollbackActor(actor, snapshot);
      results.push(result);
    }

    return results;
  }

  /**
   * Check if rollback is within the 30-day window.
   * @param {string} snapshotTimestamp — ISO timestamp from snapshot
   * @returns {{ allowed: boolean, daysElapsed: number, warning?: string }}
   */
  static checkRollbackWindow(snapshotTimestamp) {
    const snapshotDate = new Date(snapshotTimestamp);
    const now = new Date();
    const daysElapsed = Math.floor((now - snapshotDate) / (1000 * 60 * 60 * 24));
    const allowed = daysElapsed <= 30;

    return {
      allowed,
      daysElapsed,
      warning: allowed ? null : `Snapshot is ${daysElapsed} days old (> 30 day window). Rollback is still possible but data may be stale.`,
    };
  }
}
