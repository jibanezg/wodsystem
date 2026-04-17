/**
 * CombatTrace — Structured combat logging for play-test debugging.
 * Captures every interaction in the combat resolution chain and exports
 * to markdown files for analysis.
 *
 * Usage:
 *   CombatTrace.log("resolution", "attack-roll", { pool: 6, successes: 3 })
 *   game.wod.trace.exportToFile()  // on-demand
 *
 * Auto-exports:
 *   - Round end → combat-trace-round-{N}.md
 *   - Combat end → combat-trace-full.md
 *
 * Registered as game.wod.trace in wodsystem.js init hook.
 */
export class CombatTrace {
  static #entries = [];
  static #maxEntries = 2000;
  static #enabled = true;

  /** Enable/disable tracing. */
  static get enabled() { return CombatTrace.#enabled; }
  static set enabled(val) { CombatTrace.#enabled = !!val; }

  /**
   * Log a trace entry.
   * @param {string} category — "resolution", "effect", "state", "memory", "tick", "error"
   * @param {string} event — specific event name
   * @param {Object} data — structured payload
   */
  static log(category, event, data = {}) {
    if (!CombatTrace.#enabled) return;
    CombatTrace.#entries.push({
      ts: Date.now(),
      round: game?.combat?.round ?? 0,
      turn: game?.combat?.turn ?? 0,
      cat: category,
      evt: event,
      data,
    });
    if (CombatTrace.#entries.length > CombatTrace.#maxEntries) {
      CombatTrace.#entries.shift();
    }
  }

  /** Get all entries. */
  static get entries() { return [...CombatTrace.#entries]; }

  /** Get entries for a specific round. */
  static getForRound(round) {
    return CombatTrace.#entries.filter(e => e.round === round);
  }

  /** Clear all entries. */
  static clear() { CombatTrace.#entries = []; }

  /**
   * Format entries as markdown.
   * @param {Array} entries — entries to format (defaults to all)
   * @param {Object} options — { title }
   * @returns {string} Markdown-formatted trace
   */
  static format(entries = null, options = {}) {
    const list = entries ?? CombatTrace.#entries;
    if (list.length === 0) return "# Combat Trace\n\nNo entries recorded.\n";

    const title = options.title ?? "Combat Trace";
    const firstRound = list[0]?.round ?? 0;
    const lastRound = list[list.length - 1]?.round ?? 0;
    const lines = [
      `# ${title}`,
      ``,
      `**Exported**: ${new Date().toISOString()}`,
      `**Rounds**: ${firstRound}–${lastRound}`,
      `**Entries**: ${list.length}`,
      ``,
      `---`,
      ``,
    ];

    let currentRound = -1;
    for (const entry of list) {
      if (entry.round !== currentRound) {
        currentRound = entry.round;
        lines.push(`## Round ${currentRound}`);
        lines.push(``);
      }

      const time = new Date(entry.ts).toLocaleTimeString();
      const header = `### [R${entry.round}:T${entry.turn}] ${entry.cat}/${entry.evt}`;
      lines.push(header);
      lines.push(``);

      // Format data as readable key-value pairs
      const dataLines = CombatTrace.#formatData(entry.data);
      if (dataLines) {
        lines.push(dataLines);
        lines.push(``);
      }
    }

    return lines.join("\n");
  }

  /**
   * Export trace to a file. Uses Foundry's saveDataToFile for download.
   * @param {string} filename — output filename
   * @param {Array} entries — entries to export (defaults to all)
   */
  static exportToFile(filename = null, entries = null) {
    const name = filename ?? `combat-trace-${CombatTrace.#dateStamp()}.md`;
    const content = CombatTrace.format(entries, { title: `Combat Trace — ${name}` });

    try {
      // Foundry's built-in file save (triggers download dialog)
      if (typeof saveDataToFile === "function") {
        saveDataToFile(content, "text/markdown", name);
        ui?.notifications?.info?.(`Combat trace exported: ${name}`);
        return;
      }
    } catch { /* fallback below */ }

    // Fallback: blob download
    try {
      const blob = new Blob([content], { type: "text/markdown" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error("CombatTrace.exportToFile failed:", err);
      console.log("=== TRACE DUMP ===\n" + content);
    }
  }

  /**
   * Auto-export for current round. Called on round change.
   * @param {number} round
   */
  static exportRound(round) {
    const entries = CombatTrace.getForRound(round);
    if (entries.length === 0) return;
    CombatTrace.exportToFile(
      `combat-trace-round-${round}-${CombatTrace.#dateStamp()}.md`,
      entries
    );
  }

  /**
   * Export full combat trace. Called on combat end.
   */
  static exportFull() {
    if (CombatTrace.#entries.length === 0) return;
    CombatTrace.exportToFile(`combat-trace-full-${CombatTrace.#dateStamp()}.md`);
  }

  // --- Private helpers ---

  static #dateStamp() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}_${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}`;
  }

  static #formatData(data) {
    if (!data || typeof data !== "object") return null;
    const lines = [];
    for (const [key, value] of Object.entries(data)) {
      if (value === undefined || value === null) continue;
      if (typeof value === "object" && !Array.isArray(value)) {
        // Nested object — one level deep
        const nested = Object.entries(value)
          .filter(([, v]) => v !== undefined && v !== null)
          .map(([k, v]) => `${k}: ${v}`)
          .join(", ");
        lines.push(`  ${key}: { ${nested} }`);
      } else if (Array.isArray(value)) {
        lines.push(`  ${key}: [${value.join(", ")}]`);
      } else {
        lines.push(`  ${key}: ${value}`);
      }
    }
    return lines.length > 0 ? lines.join("\n") : null;
  }
}
