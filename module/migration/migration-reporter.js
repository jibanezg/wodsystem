/**
 * MigrationReporter — Sends GM chat messages with migration results.
 * STORY-025: Summary of migration run.
 */
export class MigrationReporter {
  /**
   * Build a summary report from migration results.
   * @param {MigrationRunResult[]} results
   * @returns {MigrationReport}
   */
  static summarize(results) {
    const total = results.length;
    const migrated = results.filter(r => !r.skipped && !r.error).length;
    const skipped = results.filter(r => r.skipped).length;
    const failed = results.filter(r => r.error).length;
    const verified = results.filter(r => r.verificationResult?.passed).length;
    const verifyFailed = results.filter(r => !r.skipped && r.verificationResult && !r.verificationResult.passed);
    const totalFields = results.reduce((sum, r) => sum + (r.fieldsTransformed?.length ?? 0), 0);

    return {
      total,
      migrated,
      skipped,
      failed,
      verified,
      totalFields,
      failures: results.filter(r => r.error).map(r => ({
        actorId: r.actorId,
        actorName: r.actorName,
        error: r.error,
      })),
      verifyFailures: verifyFailed.map(r => ({
        actorId: r.actorId,
        actorName: r.actorName,
        missing: r.verificationResult.missing,
        unexpected: r.verificationResult.unexpected,
      })),
    };
  }

  /**
   * Format summary as HTML for chat display.
   * @param {MigrationReport} report
   * @returns {string}
   */
  static formatHtml(report) {
    const lines = [
      `<div class="wod-migration-report">`,
      `<h3>Migration Complete</h3>`,
      `<p>Actors: ${report.migrated} migrated, ${report.skipped} skipped, ${report.failed} failed</p>`,
      `<p>Fields transformed: ${report.totalFields}</p>`,
      `<p>Verification: ${report.verified} passed</p>`,
    ];

    if (report.failures.length > 0) {
      lines.push(`<h4>Failures</h4><ul>`);
      for (const f of report.failures) {
        lines.push(`<li>${f.actorName}: ${f.error}</li>`);
      }
      lines.push(`</ul>`);
    }

    if (report.verifyFailures.length > 0) {
      lines.push(`<h4>Verification Failures</h4><ul>`);
      for (const vf of report.verifyFailures) {
        lines.push(`<li>${vf.actorName}: missing [${vf.missing.join(", ")}]</li>`);
      }
      lines.push(`</ul>`);
    }

    lines.push(`</div>`);
    return lines.join("\n");
  }
}
