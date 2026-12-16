#!/usr/bin/env node
/**
 * Roll Record — search the database of every roll and combat interaction (Epic 16, PROP-013).
 *
 *   npm run record                         list the ready-made searches
 *   npm run record -- recent 20            the last 20 rolls
 *   npm run record -- actor Raiden         every roll by Raiden
 *   npm run record -- unexplained          rolls whose numbers changed somewhere that didn't say why
 *   npm run record -- sql "SELECT ..."     any SQL (tables: events, roll_steps; view: rolls)
 *   npm run record -- rebuild              rebuild the database file from all record files
 *   npm run record -- export out.sqlite    copy the database (with the latest files) to a .sqlite file
 *
 * Options: --world <id> (default: the only world with a roll-record folder), --json.
 *
 * Searches read the database AND any record files not in it yet (an encounter still running),
 * in memory — the database file is only written by `rebuild` (and by Foundry at encounter end).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import initSqlJs from "sql.js";
import { importFiles, ensureSchema, runQuery, selectRows, QUERIES } from "../module/record/roll-db.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.WOD_DATA_DIR ?? path.resolve(here, "..", "..", ".."); // .../Data (systems/wodsystem/scripts → Data)
const DB_FILE = "roll-record.sqlite.glb";

const argv = process.argv.slice(2);
const opt = (name) => { const i = argv.indexOf(`--${name}`); if (i < 0) return null; const v = argv[i + 1]; argv.splice(i, 2); return v; };
const flag = (name) => { const i = argv.indexOf(`--${name}`); if (i < 0) return false; argv.splice(i, 1); return true; };
const asJson = flag("json");
let world = opt("world");

function findWorld() {
  const worlds = path.join(dataDir, "worlds");
  const found = fs.existsSync(worlds) ? fs.readdirSync(worlds).filter((w) => fs.existsSync(path.join(worlds, w, "roll-record"))) : [];
  if (world) return world;
  if (found.length === 1) return found[0];
  if (!found.length) { console.error(`No world has a roll-record folder yet (looked in ${worlds}). Play a little first, or pass --world <id>.`); process.exit(1); }
  console.error(`Several worlds have a record: ${found.join(", ")}. Pass --world <id>.`);
  process.exit(1);
}

function recordFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const day of fs.readdirSync(dir)) {
    const d = path.join(dir, day);
    if (!fs.statSync(d).isDirectory()) continue;
    for (const f of fs.readdirSync(d)) if (f.endsWith(".txt")) out.push({ name: `${day}/${f}`, file: path.join(d, f) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function show(rows) {
  if (asJson) { console.log(JSON.stringify(rows, null, 2)); return; }
  if (!rows.length) { console.log("(nothing)"); return; }
  for (const r of rows) {
    console.log("─".repeat(80));
    for (const [k, v] of Object.entries(r)) if (v !== null && v !== "") console.log(`${k.padEnd(18)} ${v}`);
  }
  console.log("─".repeat(80));
  console.log(`${rows.length} row(s)`);
}

async function main() {
  const cmd = argv[0];
  if (!cmd || cmd === "help") {
    console.log("Ready-made searches (npm run record -- <name> [args]):\n");
    for (const [name, q] of Object.entries(QUERIES)) console.log(`  ${name}${q.args.length ? ` <${q.args.join("> <")}>` : ""}\n      ${q.about}`);
    console.log("\n  sql \"SELECT …\"      any SQL — tables: events, roll_steps; view: rolls");
    console.log("  rebuild             rebuild the database file from every record file");
    console.log("  export <file>       write a .sqlite copy (with the latest files) to open in any SQLite viewer");
    return;
  }

  const w = findWorld();
  const dir = path.join(dataDir, "worlds", w, "roll-record");
  const dbPath = path.join(dir, DB_FILE);
  const SQL = await initSqlJs();
  const files = recordFiles(dir).map((f) => ({ name: f.name, text: fs.readFileSync(f.file, "utf8") }));

  if (cmd === "rebuild") {
    const db = new SQL.Database();
    ensureSchema(db);
    const res = importFiles(db, files);
    fs.writeFileSync(dbPath, Buffer.from(db.export()));
    console.log(`Rebuilt ${dbPath}: ${res.added} event(s) from ${res.files} file(s).`);
    return;
  }

  const db = fs.existsSync(dbPath) ? new SQL.Database(fs.readFileSync(dbPath)) : new SQL.Database();
  ensureSchema(db);
  const fresh = importFiles(db, files); // in memory only
  if (fresh.added && !asJson) console.log(`(${fresh.added} event(s) from ${fresh.files} file(s) not yet in the database are included)\n`);

  if (cmd === "export") {
    const out = argv[1];
    if (!out) { console.error("Give a file name: npm run record -- export roll-record.sqlite"); process.exit(1); }
    fs.writeFileSync(out, Buffer.from(db.export()));
    console.log(`Wrote ${path.resolve(out)}`);
    return;
  }
  if (cmd === "sql") { show(selectRows(db, argv.slice(1).join(" "))); return; }
  show(runQuery(db, cmd, argv.slice(1)));
}

main().catch((err) => { console.error(err.message ?? err); process.exit(1); });
