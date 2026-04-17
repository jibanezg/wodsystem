/**
 * WodMigrationExtractor — Exports a full snapshot of all actor data.
 * STORY-024: Backup before migration + test fixture generation.
 *
 * Must run in a live Foundry instance (reads game.actors).
 */
export class WodMigrationExtractor {
  /**
   * Extract a deep-clone snapshot of all actors.
   * @param {Actor[]} actors — game.actors or a filtered subset
   * @returns {MigrationSnapshot}
   */
  static extractAll(actors) {
    const snapshot = {
      version: "pre-v1",
      extractedAt: new Date().toISOString(),
      actors: {},
    };

    for (const actor of actors) {
      snapshot.actors[actor.id] = WodMigrationExtractor.extractActor(actor);
    }

    return snapshot;
  }

  /**
   * Extract a single actor's data.
   * @param {Actor} actor
   * @returns {Object}
   */
  static extractActor(actor) {
    return {
      id: actor.id,
      name: actor.name,
      type: actor.type,
      system: foundry.utils.deepClone(actor.system ?? {}),
      flags: foundry.utils.deepClone(actor.flags ?? {}),
      items: (actor.items ?? []).map(i =>
        typeof i.toObject === "function" ? i.toObject() : { ...i }
      ),
    };
  }

  /**
   * Trigger a JSON file download in the browser.
   * @param {MigrationSnapshot} snapshot
   * @param {string} [fileName]
   */
  static download(snapshot, fileName) {
    const name = fileName ?? `wod-migration-snapshot-${Date.now()}.json`;
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  }
}
