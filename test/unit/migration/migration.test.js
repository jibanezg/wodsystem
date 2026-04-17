import { WodMigrationExtractor } from '../../../module/migration/migration-extractor.js';
import { MigrationVerifier } from '../../../module/migration/migration-verifier.js';
import { MigrationRunner } from '../../../module/migration/migration-runner.js';
import { MigrationReporter } from '../../../module/migration/migration-reporter.js';
import { MigrationRollback } from '../../../module/migration/migration-rollback.js';

function makeActor(id = "a1", overrides = {}) {
  return {
    id,
    name: overrides.name ?? "Test Actor",
    type: overrides.type ?? "Mage",
    system: {
      schemaVersion: overrides.schemaVersion ?? 0,
      attributes: { dexterity: 3 },
      equipment: { weapons: [{ name: "Sword" }] },
      ...overrides.system,
    },
    flags: overrides.flags ?? {},
    items: overrides.items ?? [],
    update: vi.fn(async () => {}),
    deleteEmbeddedDocuments: vi.fn(async () => {}),
  };
}

// --- WodMigrationExtractor ---

describe('WodMigrationExtractor', () => {
  describe('extractAll()', () => {
    it('extracts all actors into snapshot format', () => {
      const actors = [makeActor("a1", { name: "Mage" }), makeActor("a2", { name: "Mortal" })];
      const snapshot = WodMigrationExtractor.extractAll(actors);

      expect(snapshot.version).toBe("pre-v1");
      expect(snapshot.extractedAt).toBeDefined();
      expect(Object.keys(snapshot.actors)).toHaveLength(2);
      expect(snapshot.actors["a1"].name).toBe("Mage");
      expect(snapshot.actors["a2"].name).toBe("Mortal");
    });
  });

  describe('extractActor()', () => {
    it('deep clones system data', () => {
      const actor = makeActor("a1");
      const extracted = WodMigrationExtractor.extractActor(actor);

      expect(extracted.id).toBe("a1");
      expect(extracted.system.attributes.dexterity).toBe(3);
      // Verify it's a clone, not a reference
      extracted.system.attributes.dexterity = 99;
      expect(actor.system.attributes.dexterity).toBe(3);
    });

    it('includes items as plain objects', () => {
      const actor = makeActor("a1", { items: [{ toObject: () => ({ name: "Sword" }) }] });
      const extracted = WodMigrationExtractor.extractActor(actor);
      expect(extracted.items).toHaveLength(1);
      expect(extracted.items[0].name).toBe("Sword");
    });
  });
});

// --- MigrationVerifier ---

describe('MigrationVerifier', () => {
  describe('verify()', () => {
    it('passes when all expected fields exist', () => {
      const result = MigrationVerifier.verify(
        { id: "a1" },
        { id: "a1", system: { attributes: { dexterity: 3 }, schemaVersion: 1 } },
        { expectedFields: ["attributes.dexterity"], targetVersion: 1 }
      );
      expect(result.passed).toBe(true);
      expect(result.missing).toHaveLength(0);
    });

    it('fails when expected field is missing', () => {
      const result = MigrationVerifier.verify(
        { id: "a1" },
        { id: "a1", system: { attributes: {} } },
        { expectedFields: ["attributes.dexterity", "attributes.strength"] }
      );
      expect(result.passed).toBe(false);
      expect(result.missing).toContain("attributes.dexterity");
      expect(result.missing).toContain("attributes.strength");
    });

    it('fails when schema version mismatch', () => {
      const result = MigrationVerifier.verify(
        { id: "a1" },
        { id: "a1", system: { schemaVersion: 0, attributes: {} } },
        { expectedFields: [], targetVersion: 1 }
      );
      expect(result.passed).toBe(false);
      expect(result.unexpected.length).toBeGreaterThan(0);
    });
  });
});

// --- MigrationRunner ---

describe('MigrationRunner', () => {
  describe('run()', () => {
    it('skips actors already at target version', async () => {
      const actor = makeActor("a1", { schemaVersion: 1 });
      const results = await MigrationRunner.run([actor], { targetVersion: 1, transforms: [] });

      expect(results).toHaveLength(1);
      expect(results[0].skipped).toBe(true);
      expect(actor.update).not.toHaveBeenCalled();
    });

    it('skips actors not in scope', async () => {
      const actor = makeActor("a1", { type: "Spirit" });
      const results = await MigrationRunner.run([actor], {
        targetVersion: 1,
        transforms: [],
        actorTypes: ["Mage", "Mortal"],
      });

      expect(results[0].skipped).toBe(true);
    });

    it('applies transforms in live mode', async () => {
      const actor = makeActor("a1");
      const transform = vi.fn((system) => ({
        updates: { "system.migrated": true },
        fields: ["migrated"],
      }));

      const results = await MigrationRunner.run([actor], {
        targetVersion: 1,
        transforms: [transform],
        expectedFields: [],
      });

      expect(results[0].skipped).toBe(false);
      expect(transform).toHaveBeenCalled();
      expect(actor.update).toHaveBeenCalled();
      expect(results[0].fieldsTransformed).toContain("migrated");
    });

    it('does not write in dry run mode', async () => {
      const actor = makeActor("a1");
      const transform = vi.fn(() => ({ updates: {}, fields: ["test"] }));

      await MigrationRunner.run([actor], {
        targetVersion: 1,
        transforms: [transform],
        expectedFields: [],
      }, { dryRun: true });

      expect(actor.update).not.toHaveBeenCalled();
    });

    it('catches transform errors gracefully', async () => {
      const actor = makeActor("a1");
      const badTransform = () => { throw new Error("kaboom"); };

      const results = await MigrationRunner.run([actor], {
        targetVersion: 1,
        transforms: [badTransform],
      });

      expect(results[0].error).toBe("kaboom");
    });
  });
});

// --- MigrationReporter ---

describe('MigrationReporter', () => {
  describe('summarize()', () => {
    it('counts migrated, skipped, failed', () => {
      const results = [
        { skipped: false, error: null, fieldsTransformed: ["a", "b"], verificationResult: { passed: true } },
        { skipped: true, error: null, fieldsTransformed: [], verificationResult: { passed: true } },
        { skipped: false, error: "fail", fieldsTransformed: [], verificationResult: { passed: false } },
      ];
      const report = MigrationReporter.summarize(results);

      expect(report.total).toBe(3);
      expect(report.migrated).toBe(1);
      expect(report.skipped).toBe(1);
      expect(report.failed).toBe(1);
      expect(report.totalFields).toBe(2);
    });
  });

  describe('formatHtml()', () => {
    it('produces HTML with summary', () => {
      const report = { migrated: 5, skipped: 2, failed: 0, verified: 5, totalFields: 20, failures: [], verifyFailures: [] };
      const html = MigrationReporter.formatHtml(report);
      expect(html).toContain("Migration Complete");
      expect(html).toContain("5 migrated");
    });

    it('includes failure details', () => {
      const report = {
        migrated: 1, skipped: 0, failed: 1, verified: 0, totalFields: 0,
        failures: [{ actorName: "Broken", error: "boom" }],
        verifyFailures: [],
      };
      const html = MigrationReporter.formatHtml(report);
      expect(html).toContain("Broken");
      expect(html).toContain("boom");
    });
  });
});

// --- MigrationRollback ---

describe('MigrationRollback', () => {
  describe('rollbackActor()', () => {
    it('restores system data and deletes migrated items', async () => {
      const actor = makeActor("a1", {
        items: [
          { id: "i1", flags: { wodsystem: { migratedIn: "v1" } } },
          { id: "i2", flags: {} },
        ],
      });
      const snapshot = { system: { schemaVersion: 0, attributes: { dexterity: 5 } } };

      const result = await MigrationRollback.rollbackActor(actor, snapshot);

      expect(result.success).toBe(true);
      expect(result.itemsDeleted).toBe(1); // only i1 has migratedIn
      expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["i1"]);
      expect(actor.update).toHaveBeenCalled();
    });

    it('returns error when actor is null', async () => {
      const result = await MigrationRollback.rollbackActor(null, {});
      expect(result.success).toBe(false);
    });
  });

  describe('restoreFromFile()', () => {
    it('restores all actors found in snapshot', async () => {
      const actors = [makeActor("a1"), makeActor("a2")];
      const snapshotJson = {
        actors: {
          a1: { system: { schemaVersion: 0 } },
          a2: { system: { schemaVersion: 0 } },
        },
      };

      const results = await MigrationRollback.restoreFromFile(snapshotJson, actors);
      expect(results).toHaveLength(2);
      expect(results.every(r => r.success)).toBe(true);
    });

    it('reports actors not found in current world', async () => {
      const actors = [makeActor("a1")];
      const snapshotJson = { actors: { a1: { system: {} }, a999: { system: {} } } };

      const results = await MigrationRollback.restoreFromFile(snapshotJson, actors);
      expect(results).toHaveLength(2);
      expect(results.find(r => r.actorId === "a999").success).toBe(false);
    });
  });

  describe('checkRollbackWindow()', () => {
    it('within 30 days: allowed', () => {
      const recent = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString();
      const result = MigrationRollback.checkRollbackWindow(recent);
      expect(result.allowed).toBe(true);
      expect(result.daysElapsed).toBe(5);
    });

    it('beyond 30 days: not allowed (with warning)', () => {
      const old = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString();
      const result = MigrationRollback.checkRollbackWindow(old);
      expect(result.allowed).toBe(false);
      expect(result.warning).toContain("45 days");
    });
  });
});
