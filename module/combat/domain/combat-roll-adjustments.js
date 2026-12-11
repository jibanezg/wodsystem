/**
 * Roll adjustments (2026-12-02) — "magic grants dice / changes difficulty".
 *
 * A declaration (attack) or a defense intent can carry adjustments to any roll its exchange
 * involves: more or fewer dice, higher or lower difficulty. A player's adjustment is a request:
 * it applies only once the GM approves it in the Round Review. A GM's applies as entered.
 * They last for that one action.
 *
 * Entry: { id, roll, side, dice, difficulty, reason, by: "player"|"gm", status: "pending"|"approved"|"denied" }
 *   side "self"   — the declarer's own rolls (attacker: attack, damage; defender: defense, soak)
 *   side "target" — the other side's rolls (attacker → the target's defense, soak;
 *                   defender → the incoming attack and its damage)
 *
 * Pure module: no Foundry globals.
 */

export const ROLL_KINDS = ["attack", "defense", "damage", "soak"];

/** Which rolls each side of an exchange may adjust, by who declared it. */
export const ADJUSTABLE = {
  attack:  { self: ["attack", "damage"], target: ["defense", "soak"] },
  defense: { self: ["defense", "soak"], target: ["attack", "damage"] },
};

const int = (v) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : 0;
};

let seq = 0;
const newId = () => `adj-${Date.now().toString(36)}-${(seq++).toString(36)}`;

/**
 * Clean the rows from the dialog into stored entries. Empty rows (0 dice, 0 difficulty) are dropped.
 * @param {Array} rows — [{ roll, side, dice, difficulty }]
 * @param {{ byGm: boolean, reason?: string, kind?: "attack"|"defense" }} opts
 */
export function buildAdjustments(rows, { byGm = false, reason = "", kind = "attack" } = {}) {
  const allowed = ADJUSTABLE[kind] ?? ADJUSTABLE.attack;
  return (rows ?? [])
    .map(r => {
      const entry = {
        id: r.id ?? newId(),
        roll: r.roll,
        side: r.side === "target" ? "target" : "self",
        dice: int(r.dice),
        difficulty: int(r.difficulty),
        reason: String(r.reason ?? reason ?? "").trim(),
        by: byGm ? (r.by ?? "gm") : "player",
        status: byGm ? (r.status ?? "approved") : "pending",
      };
      // Players may only REQUEST help on their own rolls: extra dice, lower
      // difficulty. Removing dice / raising difficulty, and anything on the
      // opponent's rolls, is GM-only (players hinder targets via Cast Effect).
      if (!byGm) {
        if (entry.side !== "self") return null;
        entry.dice = Math.max(0, entry.dice);
        entry.difficulty = Math.min(0, entry.difficulty);
      }
      return entry;
    })
    .filter(e => e && (allowed[e.side] ?? []).includes(e.roll) && (e.dice !== 0 || e.difficulty !== 0));
}

/** What a player may request: own rolls only, +dice / −difficulty. */
export const PLAYER_LIMITS = Object.freeze({ sides: ["self"], minDice: 0, maxDifficulty: 0 });

/** Entries that take effect: GM-entered, or approved by the GM. */
export const approvedOnly = (entries) => (entries ?? []).filter(e => e.status === "approved");

/** Pending player requests (what the GM must decide). */
export const pendingOnly = (entries) => (entries ?? []).filter(e => e.status === "pending");

const zero = () => ({ dice: 0, difficulty: 0, reasons: [] });

/**
 * Totals per roll for one exchange (one attacker against one target).
 * @param {Array} attackEntries — the attack declaration's entries
 * @param {Array} defenseEntries — the target's defense intent entries
 * @returns {{attack, defense, damage, soak}} each { dice, difficulty, reasons[] }
 */
export function exchangeTotals(attackEntries = [], defenseEntries = []) {
  const totals = Object.fromEntries(ROLL_KINDS.map(k => [k, zero()]));
  const add = (e) => {
    const t = totals[e.roll];
    if (!t) return;
    t.dice += e.dice;
    t.difficulty += e.difficulty;
    if (e.reason) t.reasons.push(e.reason);
  };
  for (const e of approvedOnly(attackEntries)) {
    if ((ADJUSTABLE.attack[e.side] ?? []).includes(e.roll)) add(e);
  }
  for (const e of approvedOnly(defenseEntries)) {
    if ((ADJUSTABLE.defense[e.side] ?? []).includes(e.roll)) add(e);
  }
  return totals;
}

/**
 * Apply one roll's adjustment. Pools don't go below 0; difficulty stays 3–10.
 * @returns {{ pool: number, difficulty: number }}
 */
export function adjustRoll(pool, difficulty, adj) {
  if (!adj || (!adj.dice && !adj.difficulty)) return { pool, difficulty };
  return {
    pool: Math.max(0, (Number(pool) || 0) + adj.dice),
    difficulty: Math.max(3, Math.min(10, (Number(difficulty) || 6) + adj.difficulty)),
  };
}

/** Short text for chips and the round review: "+2 dice attack, −1 diff target's soak (Forces 2)". */
export function describeAdjustment(e, { selfLabel = "", targetLabel = "target's" } = {}) {
  const parts = [];
  if (e.dice) parts.push(`${e.dice > 0 ? "+" : ""}${e.dice} dice`);
  if (e.difficulty) parts.push(`${e.difficulty > 0 ? "+" : ""}${e.difficulty} diff`);
  const who = e.side === "target" ? `${targetLabel} ` : (selfLabel ? `${selfLabel} ` : "");
  return `${parts.join(", ")} on ${who}${e.roll}${e.reason ? ` (${e.reason})` : ""}`;
}

/**
 * Round Review (2026-12-11): a player's request the GM didn't explicitly deny is approved when
 * the GM clicks Resolve All. Denied ones stay denied; GM entries are untouched.
 */
export const approvePending = (entries) =>
  (entries ?? []).map(e => (e.status === "pending" ? { ...e, status: "approved" } : e));

/** Approve all / Deny all: every player request gets this status (GM entries are untouched). */
export const setPlayerRequests = (entries, status) =>
  (entries ?? []).map(e => (e.by === "gm" ? e : { ...e, status }));

/**
 * The roll adjustments the round resolves with: the GM's decisions (`decided`, key → entries)
 * over each declaration's stored ones, with anything still pending approved.
 * @param {Array<{key: string, entries: Array}>} stored — every declaration / defense's stored entries
 * @param {Map} decided — key → entries the GM changed in the Round Review
 * @returns {{ rollAdjustments: Map, autoApproved: number }}
 */
export function finalizeRoundAdjustments(stored, decided = new Map()) {
  const rollAdjustments = new Map();
  let autoApproved = 0;
  for (const { key, entries } of stored ?? []) {
    const list = decided.get(key) ?? entries ?? [];
    if (!list.length) continue;
    autoApproved += pendingOnly(list).length;
    rollAdjustments.set(key, approvePending(list));
  }
  return { rollAdjustments, autoApproved };
}
