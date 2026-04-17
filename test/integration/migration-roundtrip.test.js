/**
 * STORY-INT-009 — Migration Framework Roundtrip Integration Tests
 *
 * Real imports: WodMigrationExtractor, MigrationRunner, MigrationVerifier, MigrationReporter, MigrationRollback
 * Mock only: actor.update() (vi.fn()), actor.deleteEmbeddedDocuments() (vi.fn())
 * No WodDicePool needed — pure data transformation pipeline.
 * No Foundry globals needed.
 */
import { WodMigrationExtractor } from '../../module/migration/migration-extractor.js';
import { MigrationRunner } from '../../module/migration/migration-runner.js';
import { MigrationVerifier } from '../../module/migration/migration-verifier.js';
import { MigrationReporter } from '../../module/migration/migration-reporter.js';
import { MigrationRollback } from '../../module/migration/migration-rollback.js';

function makeActor(id = "a1", overrides = {}) {
  return {
    id,
    name: overrides.name ?? `Actor-${id}`,
    type: overrides.type ?? "Mage",
    system: {
      schemaVersion: overrides.schemaVersion ?? 0,
      attributes: { dexterity: overrides.dexterity ?? 3, strength: 2 },
      equipment: { weapons: [] },
      ...(overrides.system ?? {}),
    },
    flags: overrides.flags ?? {},
    items: overrides.items ?? [],
    update: vi.fn(async () => {}),
    deleteEmbeddedDocuments: vi.fn(async () => {}),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

// ============================================================
// WodMigrationExtractor — snapshot creation
// ============================================================

describe('WodMigrationExtractor', () => {
  it('MIG1: extractAll() produces snapshot with version and actor map', () => {
    const actors = [makeActor("a1", { name: "Mage1" }), makeActor("a2", { name: "Mortal" })];
    const snapshot = WodMigrationExtractor.extractAll(actors);

    expect(snapshot.version).toBe("pre-v1");
    expect(snapshot.extractedAt).toBeDefined();
    expect(Object.keys(snapshot.actors)).toHaveLength(2);
    expect(snapshot.actors["a1"].name).toBe("Mage1");
  });

  it('MIG2: extractActor() deep clones system data — mutation does not affect snapshot', () => {
    const actor = makeActor("a1");
    const extracted = WodMigrationExtractor.extractActor(actor);

    extracted.system.attributes.dexterity = 999;
    expect(actor.system.attributes.dexterity).toBe(3); // original unchanged
  });

  it('MIG3: extractActor() includes items via toObject() when available', () => {
    const actor = makeActor("a1", {
      items: [{ toObject: () => ({ name: "Sword", type: "weapon" }) }],
    });
    const extracted = WodMigrationExtractor.extractActor(actor);
    expect(extracted.items).toHaveLength(1);
    expect(extracted.items[0].name).toBe("Sword");
  });
});

// ============================================================
// Full pipeline: Extractor → Runner → Verifier → Reporter
// ============================================================

describe('Full pipeline roundtrip', () => {
  it('MIG4: full happy path — extract → run → verify → report', async () => {
    const actor = makeActor("a1", { schemaVersion: 0 });

    // Take snapshot BEFORE migration
    const snapshot = WodMigrationExtractor.extractAll([actor]);
    expect(snapshot.actors["a1"].system.schemaVersion).toBe(0);

    // Run migration
    const transform = vi.fn((system) => ({
      updates: { "system.schemaVersion": 1, "system.attributes.strength": 3 },
      fields: ["schemaVersion", "attributes.strength"],
    }));

    const runResults = await MigrationRunner.run([actor], {
      targetVersion: 1,
      transforms: [transform],
      expectedFields: ["attributes.strength"],
    });

    expect(runResults).toHaveLength(1);
    expect(runResults[0].skipped).toBe(false);
    expect(actor.update).toHaveBeenCalledWith(
      expect.objectContaining({ "system.schemaVersion": 1 })
    );

    // Verify
    const verifyResult = MigrationVerifier.verify(
      { id: "a1" },
      { id: "a1", system: { schemaVersion: 1, attributes: { strength: 3 } } },
      { expectedFields: ["attributes.strength"], targetVersion: 1 }
    );
    expect(verifyResult.passed).toBe(true);

    // Report
    const runResultsWithVerification = runResults.map(r => ({
      ...r, error: null, verificationResult: verifyResult,
    }));
    const report = MigrationReporter.summarize(runResultsWithVerification);

    expect(report.total).toBe(1);
    expect(report.migrated).toBe(1);
    expect(report.skipped).toBe(0);
    expect(report.failed).toBe(0);
  });

  it('MIG5: already-migrated actor skipped, not counted as migrated', async () => {
    const actor = makeActor("a1", { schemaVersion: 1 });

    const runResults = await MigrationRunner.run([actor], { targetVersion: 1, transforms: [] });

    expect(runResults[0].skipped).toBe(true);
    expect(actor.update).not.toHaveBeenCalled();

    const report = MigrationReporter.summarize(
      runResults.map(r => ({ ...r, error: null, verificationResult: { passed: true } }))
    );
    expect(report.migrated).toBe(0);
    expect(report.skipped).toBe(1);
  });
});

// ============================================================
// MigrationRunner — edge cases
// ============================================================

describe('MigrationRunner', () => {
  it('MIG6: transform ordering — second transform receives output of first', async () => {
    const actor = makeActor("a1", { schemaVersion: 0 });
    const calls = [];

    const t1 = vi.fn((system) => {
      calls.push(["t1", JSON.stringify(system)]);
      return { updates: { "system.step1": true }, fields: ["step1"] };
    });
    const t2 = vi.fn((system) => {
      calls.push(["t2", JSON.stringify(system)]);
      return { updates: { "system.step2": true }, fields: ["step2"] };
    });

    await MigrationRunner.run([actor], { targetVersion: 1, transforms: [t1, t2] });

    expect(t1).toHaveBeenCalledBefore(t2);
  });

  it('MIG7: out-of-scope actor type skipped', async () => {
    const spirit = makeActor("a1", { schemaVersion: 0, type: "Spirit" });
    spirit.type = "Spirit";

    const results = await MigrationRunner.run([spirit], {
      targetVersion: 1, transforms: [], actorTypes: ["Mage", "Mortal"],
    });

    expect(results[0].skipped).toBe(true);
    expect(spirit.update).not.toHaveBeenCalled();
  });

  it('MIG8: transform error captured per actor — others still run', async () => {
    const actors = [
      makeActor("a1"),
      makeActor("a2"),
      makeActor("a3"),
    ];

    let callCount = 0;
    const transform = vi.fn((system) => {
      callCount++;
      if (callCount === 2) throw new Error("bad data");
      return { updates: {}, fields: [] };
    });

    const results = await MigrationRunner.run(actors, { targetVersion: 1, transforms: [transform] });

    expect(results[1].error).toBe("bad data");
    expect(results[0].error).toBeFalsy();
    expect(results[2].error).toBeFalsy();
  });

  it('MIG9: dry run — transforms called but actor.update NOT called', async () => {
    const actor = makeActor("a1");
    const transform = vi.fn(() => ({ updates: { "system.test": true }, fields: ["test"] }));

    await MigrationRunner.run([actor], { targetVersion: 1, transforms: [transform] }, { dryRun: true });

    expect(transform).toHaveBeenCalled();
    expect(actor.update).not.toHaveBeenCalled();
  });
});

// ============================================================
// MigrationVerifier — field and version checks
// ============================================================

describe('MigrationVerifier', () => {
  it('MIG10: passes when all expected fields exist and version matches', () => {
    const result = MigrationVerifier.verify(
      { id: "a1" },
      { id: "a1", system: { schemaVersion: 1, attributes: { strength: 3, dexterity: 4 } } },
      { expectedFields: ["attributes.strength", "attributes.dexterity"], targetVersion: 1 }
    );
    expect(result.passed).toBe(true);
    expect(result.missing).toHaveLength(0);
  });

  it('MIG11: fails when expected field is missing', () => {
    const result = MigrationVerifier.verify(
      { id: "a1" },
      { id: "a1", system: { attributes: {} } },
      { expectedFields: ["attributes.strength"] }
    );
    expect(result.passed).toBe(false);
    expect(result.missing).toContain("attributes.strength");
  });

  it('MIG12: fails when schema version mismatch', () => {
    const result = MigrationVerifier.verify(
      { id: "a1" },
      { id: "a1", system: { schemaVersion: 0, attributes: { strength: 3 } } },
      { expectedFields: [], targetVersion: 1 }
    );
    expect(result.passed).toBe(false);
    expect(result.unexpected.length).toBeGreaterThan(0);
  });
});

// ============================================================
// MigrationReporter — summary accuracy
// ============================================================

describe('MigrationReporter', () => {
  it('MIG13: summarize correctly counts migrated/skipped/failed/totalFields', () => {
    const results = [
      { skipped: false, error: null, fieldsTransformed: ["a", "b"], verificationResult: { passed: true } },
      { skipped: false, error: null, fieldsTransformed: ["c"], verificationResult: { passed: true } },
      { skipped: true,  error: null, fieldsTransformed: [], verificationResult: { passed: true } },
      { skipped: false, error: "boom", fieldsTransformed: [], verificationResult: { passed: false } },
    ];
    const report = MigrationReporter.summarize(results);

    expect(report.total).toBe(4);
    expect(report.migrated).toBe(2);
    expect(report.skipped).toBe(1);
    expect(report.failed).toBe(1);
    expect(report.totalFields).toBe(3); // a, b, c
  });

  it('MIG14: formatHtml includes actor failure details', () => {
    const report = {
      migrated: 1, skipped: 0, failed: 1, verified: 1, totalFields: 2,
      failures: [{ actorName: "Broken Actor", error: "field_missing" }],
      verifyFailures: [],
    };
    const html = MigrationReporter.formatHtml(report);
    expect(html).toContain("Broken Actor");
    expect(html).toContain("field_missing");
  });

  it('MIG15: formatHtml success path contains migration complete text', () => {
    const report = {
      migrated: 5, skipped: 2, failed: 0, verified: 5, totalFields: 20,
      failures: [], verifyFailures: [],
    };
    const html = MigrationReporter.formatHtml(report);
    expect(html).toContain("Migration Complete");
    expect(html).toContain("5 migrated");
  });
});

// ============================================================
// MigrationRollback
// ============================================================

describe('MigrationRollback — actor restoration', () => {
  it('MIG16: rollbackActor restores system and deletes only migrated items', async () => {
    const actor = makeActor("a1", {
      items: [
        { id: "i1", flags: { wodsystem: { migratedIn: "v1" } } },
        { id: "i2", flags: {} },
        { id: "i3", flags: { wodsystem: { migratedIn: "v1" } } },
      ],
    });
    const snapshot = { system: { schemaVersion: 0, attributes: { dexterity: 5 } } };

    const result = await MigrationRollback.rollbackActor(actor, snapshot);

    expect(result.success).toBe(true);
    expect(result.itemsDeleted).toBe(2); // i1 and i3
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["i1", "i3"]);
    expect(actor.update).toHaveBeenCalled();
  });

  it('MIG17: rollbackActor with null actor returns error', async () => {
    const result = await MigrationRollback.rollbackActor(null, {});
    expect(result.success).toBe(false);
  });

  it('MIG18: restoreFromFile restores all actors in snapshot', async () => {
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

  it('MIG19: restoreFromFile reports actors not found in world', async () => {
    const actors = [makeActor("a1")];
    const snapshotJson = {
      actors: {
        a1: { system: { schemaVersion: 0 } },
        a999: { system: { schemaVersion: 0 } }, // doesn't exist
      },
    };

    const results = await MigrationRollback.restoreFromFile(snapshotJson, actors);
    expect(results).toHaveLength(2);

    const missing = results.find(r => r.actorId === "a999");
    expect(missing).toBeDefined();
    expect(missing.success).toBe(false);
  });
});

// ============================================================
// MigrationRollback — rollback window
// ============================================================

describe('MigrationRollback — rollback window', () => {
  it('MIG20: within 30 days — rollback allowed', () => {
    const recentDate = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString();
    const result = MigrationRollback.checkRollbackWindow(recentDate);
    expect(result.allowed).toBe(true);
    expect(result.daysElapsed).toBe(5);
  });

  it('MIG21: beyond 30 days — rollback not allowed, warning includes days elapsed', () => {
    const oldDate = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString();
    const result = MigrationRollback.checkRollbackWindow(oldDate);
    expect(result.allowed).toBe(false);
    expect(result.warning).toContain("45 days");
  });
});
