#!/usr/bin/env node
/**
 * compile-packs.js — Compiles datasource/*.json into Foundry Compendium packs.
 * ADR-018: Two-tier distribution. datasource/ is gitignored (private M20 data).
 * Foundry auto-creates empty packs from system.json declarations.
 *
 * Usage: node scripts/compile-packs.js
 * Requires: @foundryvtt/foundryvtt-cli (dev dependency)
 *
 * STORY-021: Build script + compendium pack setup.
 */

import { readFileSync, existsSync, mkdirSync, writeFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const PACKS_DIR = resolve(ROOT, "packs");
const DATASOURCE_DIR = resolve(ROOT, "datasource");

/**
 * Pack source definitions.
 * Each entry: { pack, source, type, transform }
 */
const PACK_SOURCES = [
  // M20
  { pack: "m20-merits-flaws", source: "M20/merits_flaws.json", type: "Item", transform: transformMeritsFlaws },
  { pack: "m20-backgrounds", source: "M20/backgrounds.json", type: "Item", transform: transformGeneric },
  { pack: "charms", source: "M20/charms.json", type: "Item", transform: transformGeneric },
  { pack: "spirit-advantages", source: "M20/s-advantages.json", type: "Item", transform: transformGeneric },
  { pack: "spheres", source: "M20/spheres.json", type: "Item", transform: transformGeneric },
  { pack: "affinities", source: "M20/affinities.json", type: "Item", transform: transformGeneric },
  // D20
  { pack: "lore-paths", source: "D20/lore.json", type: "Item", transform: transformLore },
  { pack: "d20-merits-flaws", source: "D20/merits_flaws.json", type: "Item", transform: transformMeritsFlaws },
  { pack: "d20-backgrounds", source: "D20/backgrounds.json", type: "Item", transform: transformGeneric },
  { pack: "apocalyptic-forms", source: "D20/apocalyptic_forms.json", type: "Item", transform: transformGeneric },
  { pack: "houses", source: "D20/houses.json", type: "Item", transform: transformGeneric },
];

/**
 * Transform generic JSON entries to Foundry Item documents.
 */
function transformGeneric(entries) {
  if (!Array.isArray(entries)) entries = Object.values(entries);
  return entries.map((entry, i) => ({
    _id: entry.id ?? `gen-${i}`,
    name: entry.name ?? entry.title ?? `Entry ${i}`,
    type: entry.type ?? "base",
    system: entry,
  }));
}

/**
 * Transform merits/flaws with point costs.
 */
function transformMeritsFlaws(data) {
  const entries = data.merits ? [...(data.merits ?? []), ...(data.flaws ?? [])] : (Array.isArray(data) ? data : []);
  return entries.map((entry, i) => ({
    _id: entry.id ?? `mf-${i}`,
    name: entry.name ?? `Merit/Flaw ${i}`,
    type: entry.points > 0 ? "merit" : "flaw",
    system: { ...entry, category: entry.category ?? "general" },
  }));
}

/**
 * Transform lore paths with evocations.
 */
function transformLore(data) {
  const entries = Array.isArray(data) ? data : (data.paths ?? data.lore ?? Object.values(data));
  return entries.map((path, i) => ({
    _id: path.id ?? `lore-${i}`,
    name: path.name ?? `Lore Path ${i}`,
    type: "lore-path",
    system: {
      ...path,
      evocations: path.evocations ?? path.ranks ?? [],
    },
  }));
}

/**
 * Compile a single pack from its source.
 */
function compilePack(packDef) {
  const sourcePath = resolve(DATASOURCE_DIR, packDef.source);
  if (!existsSync(sourcePath)) {
    console.log(`  SKIP: ${packDef.source} (file not found — BYOD mode)`);
    return 0;
  }

  const raw = JSON.parse(readFileSync(sourcePath, "utf-8"));
  const documents = packDef.transform(raw);

  // Write as NDJSON (one JSON object per line — Foundry LevelDB format)
  const packDir = resolve(PACKS_DIR, packDef.pack);
  if (!existsSync(packDir)) mkdirSync(packDir, { recursive: true });

  const outputPath = resolve(packDir, "_source.json");
  writeFileSync(outputPath, JSON.stringify(documents, null, 2), "utf-8");

  console.log(`  OK: ${packDef.pack} — ${documents.length} entries from ${packDef.source}`);
  return documents.length;
}

/**
 * Main entry point.
 */
function main() {
  console.log("compile-packs.js — WoD System Compendium Compiler");
  console.log(`  datasource: ${DATASOURCE_DIR}`);
  console.log(`  packs:      ${PACKS_DIR}`);
  console.log("");

  if (!existsSync(PACKS_DIR)) mkdirSync(PACKS_DIR, { recursive: true });

  let totalEntries = 0;
  let packsCompiled = 0;

  for (const packDef of PACK_SOURCES) {
    const count = compilePack(packDef);
    totalEntries += count;
    if (count > 0) packsCompiled++;
  }

  console.log("");
  console.log(`Done: ${packsCompiled} packs compiled, ${totalEntries} total entries.`);
  if (packsCompiled === 0) {
    console.log("No datasource files found — this is normal in BYOD mode (ADR-018).");
  }
}

// Export for testing
export { PACK_SOURCES, transformGeneric, transformMeritsFlaws, transformLore };

// Run if executed directly
if (process.argv[1]?.endsWith("compile-packs.js")) {
  main();
}
