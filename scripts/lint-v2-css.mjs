#!/usr/bin/env node
/**
 * lint-v2-css.mjs — Validate styles/v2/** CSS against Story 12-3 acceptance criteria.
 *
 * Rules:
 *   1. Zero `!important` in styles/v2/**
 *   2. Every var(--wod-*) reference resolves to a token defined in tokens.css or themes/*.css
 *
 * Whitelisted external tokens (set by JS or documentation references):
 *   --wod-user-accent — set inline by JS via body[data-user-accent="hex"] (Task 2.3)
 *
 * CSS comments (/* ... *\/) are stripped before scanning for `!important`
 * so documentation about the rule isn't flagged as a violation.
 *
 * Exit code: 0 on clean, 1 on any violation.
 */

const EXTERNAL_TOKENS = new Set([
  "--wod-user-accent", // set by JS, not CSS
]);

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "");
}

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const ROOT = join(__filename, "..", "..");
const V2_DIR = join(ROOT, "styles", "v2");

function walk(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    const s = statSync(path);
    if (s.isDirectory()) walk(path, files);
    else if (entry.endsWith(".css")) files.push(path);
  }
  return files;
}

function extractDefinedTokens(cssText) {
  // Match `--wod-foo: ...;` declarations anywhere in the file
  const tokens = new Set();
  const re = /--wod-[a-zA-Z0-9-]+\s*:/g;
  let m;
  while ((m = re.exec(cssText))) {
    tokens.add(m[0].split(":")[0].trim());
  }
  return tokens;
}

function extractUsedTokens(cssText) {
  // Match `var(--wod-foo)` and `var(--wod-foo, fallback)`
  const used = new Set();
  const re = /var\((--wod-[a-zA-Z0-9-]+)(?:\s*,[^)]*)?\)/g;
  let m;
  while ((m = re.exec(cssText))) {
    used.add(m[1]);
  }
  return used;
}

function findImportants(cssText, file) {
  // Strip comments before scanning, so doc references to !important don't trigger
  const stripped = stripComments(cssText);
  const issues = [];
  const lines = stripped.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (/!important/i.test(lines[i])) {
      issues.push({ file, line: i + 1, text: lines[i].trim() });
    }
  }
  return issues;
}

// --- main --------------------------------------------------------------------

const files = walk(V2_DIR);
let allDefined = new Set();
const allUsedByFile = new Map();
const importantIssues = [];

for (const file of files) {
  const text = readFileSync(file, "utf8");
  for (const tok of extractDefinedTokens(text)) allDefined.add(tok);
  allUsedByFile.set(file, extractUsedTokens(text));
  importantIssues.push(...findImportants(text, file));
}

const undefinedRefs = [];
for (const [file, used] of allUsedByFile) {
  for (const tok of used) {
    if (!allDefined.has(tok) && !EXTERNAL_TOKENS.has(tok)) {
      undefinedRefs.push({ file, token: tok });
    }
  }
}

const errors = importantIssues.length + undefinedRefs.length;

if (importantIssues.length > 0) {
  console.error(`\n[v2-css-lint] ${importantIssues.length} !important rule(s) found:`);
  for (const i of importantIssues) {
    console.error(`  ${relative(ROOT, i.file)}:${i.line}  ${i.text}`);
  }
}

if (undefinedRefs.length > 0) {
  console.error(`\n[v2-css-lint] ${undefinedRefs.length} undefined --wod-* token reference(s):`);
  for (const r of undefinedRefs) {
    console.error(`  ${relative(ROOT, r.file)}: var(${r.token})`);
  }
}

if (errors === 0) {
  console.log(`[v2-css-lint] OK — ${files.length} file(s), ${allDefined.size} token(s) defined, no issues.`);
  process.exit(0);
} else {
  console.error(`\n[v2-css-lint] FAIL — ${errors} issue(s) total.`);
  process.exit(1);
}
