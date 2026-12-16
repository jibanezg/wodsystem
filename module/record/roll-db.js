/**
 * Roll Record database (STORY-16.1 / 16.4, PROP-013) — SQLite tables, inserts and the
 * ready-made searches. Works with any sql.js `SQL` module: the browser one (GM's screen, at the
 * end of an encounter) and Node's (tools/roll-record.mjs). Pure — no Foundry globals.
 */

export const DB_VERSION = 1;

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  ts INTEGER, at TEXT, day TEXT, world TEXT,
  kind TEXT,            -- 'roll' | 'event'
  cat TEXT, type TEXT,  -- event category / name; for rolls: 'roll' / the roll type (attack, soak…)
  user_id TEXT, user_name TEXT,       -- the player (or GM) the roll / action belongs to
  recorded_by TEXT,                   -- the screen that recorded it
  actor_id TEXT, actor_name TEXT, token_id TEXT,
  combat_id TEXT, round INTEGER, turn INTEGER,
  declaration_id TEXT, action TEXT, maneuver TEXT, weapon TEXT,
  target_id TEXT, target_name TEXT,
  label TEXT,
  pool INTEGER, difficulty INTEGER,             -- what the roll was asked for
  final_pool INTEGER, final_difficulty INTEGER, -- what was rolled
  specialty INTEGER, dice TEXT, successes INTEGER, ones INTEGER, botch INTEGER, willpower INTEGER,
  steps_line_pool TEXT, steps_line_difficulty TEXT,
  unexplained INTEGER DEFAULT 0,
  data TEXT
);
CREATE INDEX IF NOT EXISTS events_ts ON events(ts);
CREATE INDEX IF NOT EXISTS events_actor ON events(actor_name);
CREATE INDEX IF NOT EXISTS events_combat ON events(combat_id, round);
CREATE TABLE IF NOT EXISTS roll_steps (
  event_id TEXT, seq INTEGER, on_what TEXT, op TEXT, label TEXT, value INTEGER, unexplained INTEGER,
  PRIMARY KEY (event_id, seq)
);
CREATE TABLE IF NOT EXISTS imported_files (name TEXT PRIMARY KEY, lines INTEGER, at TEXT);
CREATE VIEW IF NOT EXISTS rolls AS SELECT * FROM events WHERE kind = 'roll';
`;

const int = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Math.trunc(Number(v)));
const txt = (v) => (v === null || v === undefined ? null : String(v));
const bool = (v) => (v === null || v === undefined ? null : (v ? 1 : 0));

/** Create the tables in a database (safe to call on an existing one). */
export function ensureSchema(db) {
  db.run(SCHEMA);
  db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('version', ?)", [String(DB_VERSION)]);
}

/**
 * Add events (records from the files). Already-stored ids are skipped.
 * @returns {number} how many were new
 */
export function insertEvents(db, events) {
  const ev = db.prepare(`INSERT OR IGNORE INTO events (
    id, ts, at, day, world, kind, cat, type, user_id, user_name, recorded_by, actor_id, actor_name, token_id,
    combat_id, round, turn, declaration_id, action, maneuver, weapon, target_id, target_name, label,
    pool, difficulty, final_pool, final_difficulty, specialty, dice, successes, ones, botch, willpower,
    steps_line_pool, steps_line_difficulty, unexplained, data
  ) VALUES (${new Array(38).fill("?").join(",")})`);
  const st = db.prepare("INSERT OR IGNORE INTO roll_steps (event_id, seq, on_what, op, label, value, unexplained) VALUES (?,?,?,?,?,?,?)");
  let added = 0;
  db.run("BEGIN");
  try {
    for (const e of events) {
      if (!e?.id) continue;
      const steps = Array.isArray(e.steps) ? e.steps : [];
      ev.run([
        txt(e.id), int(e.ts), txt(e.at), txt(e.day), txt(e.world), txt(e.kind), txt(e.cat), txt(e.type),
        txt(e.userId), txt(e.userName), txt(e.recordedBy), txt(e.actorId), txt(e.actorName), txt(e.tokenId),
        txt(e.combatId), int(e.round), int(e.turn), txt(e.declarationId), txt(e.action), txt(e.maneuver), txt(e.weapon),
        txt(e.targetId), txt(e.targetName), txt(e.label),
        int(e.pool), int(e.difficulty), int(e.finalPool), int(e.finalDifficulty), bool(e.specialty),
        e.dice ? JSON.stringify(e.dice) : null, int(e.successes), int(e.ones), bool(e.botch), int(e.willpower),
        txt(e.stepsLine?.pool), txt(e.stepsLine?.difficulty), steps.some((s) => s.unexplained) ? 1 : 0,
        e.data === undefined ? null : JSON.stringify(e.data),
      ]);
      if (db.getRowsModified() > 0) {
        added += 1;
        steps.forEach((s, i) => st.run([txt(e.id), i, txt(s.on), txt(s.op), txt(s.label), int(s.value), s.unexplained ? 1 : 0]));
      }
    }
    db.run("COMMIT");
  } catch (err) {
    db.run("ROLLBACK");
    throw err;
  } finally {
    ev.free();
    st.free();
  }
  return added;
}

/** Parse one record file (one JSON event per line; broken lines are skipped). */
export function parseRecordFile(text) {
  const out = [];
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const l = line.trim();
    if (!l) continue;
    try { out.push(JSON.parse(l)); } catch { /* a torn last line after a crash */ }
  }
  return out;
}

/** How many lines of a file were already imported (to skip them next time). */
export function importedLines(db, name) {
  const r = db.exec("SELECT lines FROM imported_files WHERE name = ?", [name]);
  return r[0]?.values?.[0]?.[0] ?? 0;
}

export function markImported(db, name, lines, at = new Date().toISOString()) {
  db.run("INSERT OR REPLACE INTO imported_files (name, lines, at) VALUES (?,?,?)", [name, lines, at]);
}

/**
 * Import record files into the database.
 * @param {object} db
 * @param {Array<{name: string, text: string}>} files
 * @returns {{added: number, files: number}}
 */
export function importFiles(db, files) {
  ensureSchema(db);
  let added = 0;
  let used = 0;
  for (const f of files) {
    const lines = String(f.text ?? "").split(/\r?\n/).filter((l) => l.trim());
    const done = importedLines(db, f.name);
    if (lines.length <= done) continue;
    added += insertEvents(db, parseRecordFile(lines.slice(done).join("\n")));
    markImported(db, f.name, lines.length);
    used += 1;
  }
  return { added, files: used };
}

/** Run a SELECT and return plain row objects. */
export function selectRows(db, sql, params = []) {
  const res = db.exec(sql, params);
  if (!res.length) return [];
  const { columns, values } = res[0];
  return values.map((v) => Object.fromEntries(columns.map((c, i) => [c, v[i]])));
}

/**
 * Ready-made searches (STORY-16.4). `params` are named in `args` (in order).
 * Each compares what the system did with what the rules say, or lists what to check by eye.
 */
export const QUERIES = {
  recent: {
    about: "The last rolls, newest first, with how pool and difficulty were built.",
    args: ["limit"],
    defaults: [30],
    sql: `SELECT at, user_name, actor_name, label, final_pool AS pool, final_difficulty AS diff, successes, botch,
                 steps_line_difficulty AS difficulty_steps, steps_line_pool AS pool_steps
          FROM rolls ORDER BY ts DESC LIMIT ?`,
  },
  actor: {
    about: "Every roll by one character (name contains the text), newest first.",
    args: ["name", "limit"],
    defaults: ["", 50],
    sql: `SELECT at, user_name, actor_name, label, target_name, final_pool AS pool, final_difficulty AS diff, successes, botch,
                 steps_line_difficulty AS difficulty_steps, steps_line_pool AS pool_steps
          FROM rolls WHERE actor_name LIKE '%' || ? || '%' ORDER BY ts DESC LIMIT ?`,
  },
  unexplained: {
    about: "Rolls whose pool or difficulty changed somewhere that didn't say why — the first place to look for bugs.",
    args: [],
    defaults: [],
    sql: `SELECT e.at, e.actor_name, e.label, s.on_what, s.label AS step, s.value, e.steps_line_difficulty AS difficulty_steps, e.steps_line_pool AS pool_steps
          FROM rolls e JOIN roll_steps s ON s.event_id = e.id WHERE s.unexplained = 1 ORDER BY e.ts DESC`,
  },
  ranged: {
    about: "Ranged attacks: weapon, target, range and the full difficulty build (M20: 6 at range, 4 point-blank, 8 long).",
    args: ["limit"],
    defaults: [50],
    sql: `SELECT at, actor_name, weapon, target_name, final_difficulty AS diff, steps_line_difficulty AS difficulty_steps, successes
          FROM rolls WHERE type = 'attack' AND (action = 'attack-ranged' OR label LIKE '%Firearms%' OR label LIKE '%Archery%')
          ORDER BY ts DESC LIMIT ?`,
  },
  pointBlank: {
    about: "Rule check — point-blank firearm shots (M20: difficulty 4 before other modifiers). Lists every other step too.",
    args: [],
    defaults: [],
    sql: `SELECT e.at, e.actor_name, e.weapon, e.final_difficulty AS diff, e.steps_line_difficulty AS difficulty_steps
          FROM rolls e WHERE EXISTS (SELECT 1 FROM roll_steps s WHERE s.event_id = e.id AND s.label LIKE 'point-blank%')
          ORDER BY e.ts DESC`,
  },
  gmChanges: {
    about: "Every roll where the GM changed the pool or difficulty (before → after).",
    args: [],
    defaults: [],
    sql: `SELECT e.at, e.actor_name, e.label, s.on_what, s.label AS step, s.value, e.final_pool AS pool, e.final_difficulty AS diff
          FROM rolls e JOIN roll_steps s ON s.event_id = e.id WHERE s.label LIKE 'GM%' ORDER BY e.ts DESC`,
  },
  outOfRange: {
    about: "Rule check — difficulties outside 3–10 or pools below 1 asked for (M20: difficulty 3 minimum, 10 maximum).",
    args: [],
    defaults: [],
    sql: `SELECT at, actor_name, label, pool, difficulty, final_pool, final_difficulty, steps_line_difficulty AS difficulty_steps
          FROM rolls WHERE difficulty < 3 OR difficulty > 10 OR pool < 1 ORDER BY ts DESC`,
  },
  botches: {
    about: "Botches: who, what, and the dice (M20: no successes and at least one 1).",
    args: [],
    defaults: [],
    sql: `SELECT at, actor_name, label, final_pool AS pool, final_difficulty AS diff, dice FROM rolls WHERE botch = 1 ORDER BY ts DESC`,
  },
  combat: {
    about: "Everything in one combat round by round (events and rolls), oldest first. Give the combat id, or leave empty for the latest.",
    args: ["combatId"],
    defaults: [""],
    sql: `SELECT round, turn, at, kind, type, actor_name, label, target_name, final_pool AS pool, final_difficulty AS diff, successes,
                 steps_line_difficulty AS difficulty_steps, substr(data, 1, 200) AS data
          FROM events WHERE combat_id = COALESCE(NULLIF(?, ''), (SELECT combat_id FROM events WHERE combat_id IS NOT NULL ORDER BY ts DESC LIMIT 1))
          ORDER BY ts`,
  },
  perPlayer: {
    about: "How many rolls each player made, and their average successes.",
    args: [],
    defaults: [],
    sql: `SELECT user_name, COUNT(*) AS rolls, ROUND(AVG(successes), 2) AS avg_successes, SUM(botch) AS botches
          FROM rolls GROUP BY user_name ORDER BY rolls DESC`,
  },
};

/** Run a ready-made search by name. */
export function runQuery(db, name, args = []) {
  const q = QUERIES[name];
  if (!q) throw new Error(`Unknown search "${name}". Known: ${Object.keys(QUERIES).join(", ")}`);
  const params = q.args.map((_, i) => (args[i] !== undefined && args[i] !== "" ? args[i] : q.defaults[i]));
  return selectRows(db, q.sql, params);
}
