#!/usr/bin/env node
/**
 * lint-v2-templates.mjs — Validate v2 Handlebars templates only use helpers
 * that are guaranteed registered in Foundry v13 + the WoD system.
 *
 * Catches the bug where a template uses {{json ...}}, {{add ...}}, etc. —
 * helpers that aren't registered. Foundry throws on render and the sheet
 * silently fails, leaving the user to wonder why nothing changed.
 *
 * Allowlist below documents EVERY helper and block-helper allowed in v2
 * templates. Pre-compute everything else in the data shaper.
 *
 * Exit code: 0 on clean, 1 on any unrecognized helper.
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const ROOT = join(__filename, "..", "..");
const V2_DIR = join(ROOT, "templates", "v2");

// --- Allowlist (canonical) --------------------------------------------------
// These are the only helpers v2 templates may invoke. If you need something
// else, pre-compute it in the JS data shaper. Keeping this list short is the
// whole point — the shaper is unit-testable; helpers are not.
const ALLOWED_HELPERS = new Set([
  // Built-in Handlebars block helpers
  "if", "unless", "each", "with", "else", "lookup", "log",
  // Foundry-registered (verified present in v13)
  "eq", "ne", "lt", "gt", "lte", "gte",
  "and", "or", "not",
  "concat", "select", "selectOptions",
  "localize", "numberFormat", "numberInput",
  "checkbox", "radioBoxes", "filePicker", "colorPicker", "editor",
  "timeSince",
  // System-wide helper registered by scripts/utilities.js (see CLAUDE.md)
  "i18n",
]);

function walk(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    const s = statSync(path);
    if (s.isDirectory()) walk(path, files);
    else if (entry.endsWith(".hbs") || entry.endsWith(".html")) files.push(path);
  }
  return files;
}

function stripHbsComments(text) {
  // {{!-- ... --}} or {{! ... }}
  return text
    .replace(/\{\{!--[\s\S]*?--\}\}/g, "")
    .replace(/\{\{![\s\S]*?\}\}/g, "");
}

function findHelperCalls(text, file) {
  // Match {{helper ...}}, {{#helper ...}}, {{else helper ...}}, and nested (helper ...)
  // We only care about the FIRST identifier in each Handlebars expression.
  const issues = [];
  const stripped = stripHbsComments(text);

  // {{...}} mustache; capture the inside
  const re = /\{\{([#/]?)([^}]+)\}\}/g;
  let m;
  while ((m = re.exec(stripped))) {
    const inside = m[2].trim();
    // Skip simple identifiers / property accesses like {{foo}} or {{foo.bar}}
    // Skip {{> partial}}, {{> "path" ctx}}, {{else}}, {{@index}}, {{this.x}}
    if (inside.startsWith(">")) continue;
    if (inside.startsWith("@")) continue;
    if (inside === "else") continue;

    // Tokenize to find helper names: any bareword that's the first item, or
    // any bareword inside (paren) sub-expressions
    const tokens = tokenizeHelperCalls(inside);
    for (const tok of tokens) {
      // Skip property accesses (containing .) and quoted strings
      if (tok.includes(".")) continue;
      if (/^["']/.test(tok)) continue;
      if (/^-?\d/.test(tok)) continue;          // numbers
      if (tok === "true" || tok === "false") continue;
      if (tok === "this" || tok === "null") continue;
      // Hash arguments like name=value — skip the 'name' part
      if (/^[a-zA-Z_][\w-]*=/.test(tok)) continue;
      if (!ALLOWED_HELPERS.has(tok)) {
        issues.push({ file, helper: tok, expression: inside });
      }
    }
  }
  return issues;
}

/**
 * Extract tokens that COULD be helper names from a Handlebars expression.
 * Tokens are the first identifier of the outer expression and the first
 * identifier of each `(...)` sub-expression.
 */
function tokenizeHelperCalls(expression) {
  const tokens = [];

  // Outer: first whitespace-separated token is the helper or path
  const outerFirst = expression.split(/[\s)]/)[0].replace(/^[#/]/, "");
  // Only treat as helper if there's another argument (i.e. it's actually called)
  // — bare {{foo}} is a path, not a helper invocation
  const hasArgs = /\s/.test(expression) && !expression.startsWith("(");
  if (hasArgs) tokens.push(outerFirst);

  // Sub-expressions: ( helper args ... )
  const subRe = /\(\s*([a-zA-Z_][\w-]*)\b/g;
  let m;
  while ((m = subRe.exec(expression))) {
    tokens.push(m[1]);
  }

  return tokens;
}

// --- main --------------------------------------------------------------------

const files = walk(V2_DIR);
let totalIssues = 0;

for (const file of files) {
  const text = readFileSync(file, "utf8");
  const issues = findHelperCalls(text, file);
  if (issues.length === 0) continue;
  console.error(`\n[v2-template-lint] ${relative(ROOT, file)}:`);
  for (const i of issues) {
    console.error(`  unrecognized helper: ${i.helper}    expr: {{${i.expression}}}`);
    totalIssues++;
  }
}

if (totalIssues === 0) {
  console.log(`[v2-template-lint] OK — ${files.length} template(s), all helpers in allowlist.`);
  process.exit(0);
} else {
  console.error(`\n[v2-template-lint] FAIL — ${totalIssues} unrecognized helper invocation(s).`);
  console.error(`Either add the helper to scripts/lint-v2-templates.mjs ALLOWED_HELPERS (with proof it's registered in Foundry v13), or pre-compute the value in the JS data shaper.`);
  process.exit(1);
}
