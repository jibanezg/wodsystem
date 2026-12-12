/**
 * Equipment proposals (STORY-13.4, PROP-010 Q2 / Q7) — pure rules, no Foundry globals.
 *
 * Players don't write to the library. They PROPOSE:
 *  - "new":    a new library item (approved → goes into the library only; the player adds it to
 *              their sheet from there);
 *  - "change": a change to an item on their own sheet (modes / features — the editor is 13-10;
 *              approved → applied to that item).
 * Proposals live on the proposing player's own actor (ADR-024: players can write their own
 * actor, no sockets): flags.wodsystem.equipmentProposalsById = { [id]: { id, kind, itemId?, data,
 * by, byName, at, status: "pending" } } — one key per proposal, so a player sending one while the
 * GM decides another never overwrites it (code review 2026-12-11). Proposals stored by the first
 * version as an array (flags.wodsystem.equipmentProposals) are still read and decided.
 * When the GM decides, the proposal moves to flags.wodsystem.equipmentProposalHistory (last
 * HISTORY_SIZE kept) so the player sees the outcome.
 */
import { BLANK_WEAPON_SYSTEM, BLANK_ARMOR_SYSTEM, BLANK_GEAR_SYSTEM } from "./equipment-catalog.js";
import { M20_SOURCE } from "./equipment-library.js";

/** One key per proposal: { [id]: proposal }. */
export const PROPOSAL_MAP_FLAG = "equipmentProposalsById";
/** First version: an array of proposals (still read; no new ones written there). */
export const PROPOSALS_FLAG = "equipmentProposals";
export const HISTORY_FLAG = "equipmentProposalHistory";
export const HISTORY_SIZE = 10;
export const CUSTOM_SOURCE = "custom";
export const PROPOSAL_TYPES = ["weapon", "armor", "gear"];

/** Fields each gear kind shows in the form (the rest of GEAR_FIELDS belongs to other kinds). */
const GEAR_KIND_FIELDS = {
  gear: {},
  ammo: { armor_reduction: 0 },
  sight: { difficulty_mod: -1, aim_turns: 1, first_shot_dice: 0, dark_only: false },
  explosive: { blast_area: 1, blast_power: 6, burn: false, damage_type: "L", dodge_difficulty: 6 },
  toxin: { toxin_rating: 1, toxin_difficulty: 6, damage_type: "B", interval: "perDose" },
  vehicle: { safe_speed: 0, max_speed: 0, maneuver: 5, crew: "1", durability: 2, structure: 4 },
};
export const GEAR_KINDS = Object.keys(GEAR_KIND_FIELDS);

/**
 * Blank item data for the "new item" form.
 * @param {"weapon"|"armor"|"gear"} type
 * @param {string} [gearKind] — gear subtype (ammo, sight, explosive, toxin, vehicle)
 */
export function blankItemData(type, gearKind = "gear") {
  if (type === "armor") return { name: "", type, system: structuredClone(BLANK_ARMOR_SYSTEM) };
  if (type === "gear") {
    const kind = GEAR_KINDS.includes(gearKind) ? gearKind : "gear";
    return { name: "", type, system: { ...structuredClone(BLANK_GEAR_SYSTEM), subtype: kind, ...structuredClone(GEAR_KIND_FIELDS[kind]) } };
  }
  return { name: "", type: "weapon", system: structuredClone(BLANK_WEAPON_SYSTEM) };
}

/** Problem with a proposal's data, or null when it can be sent. */
export function proposalProblem(data) {
  if (!String(data?.name ?? "").trim()) return "NeedName";
  if (!PROPOSAL_TYPES.includes(data?.type)) return "BadType";
  return null;
}

/**
 * A new proposal.
 * @param {{ kind?: "new"|"change", data: Object, itemId?: string, by: string, byName?: string, at?: number, id?: string, base?: Object }} p
 */
export function makeProposal({ kind = "new", data, itemId = null, by, byName = "", at = Date.now(), id = null, base = null }) {
  return {
    // A "change": the item's modes / features as they were when the player started — approval
    // applies only what they changed (code review 2026-12-12)
    ...(kind === "change" && base ? { base: structuredClone(base) } : {}),
    id: id ?? `p${at.toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    kind,
    itemId: kind === "change" ? itemId : null,
    data: structuredClone({ name: String(data?.name ?? "").trim(), type: data?.type, system: data?.system ?? {} }),
    by,
    byName,
    at,
    status: "pending",
  };
}

/**
 * Every pending proposal across the given actors, oldest first.
 * @param {Array<{ id: string, name: string, proposals: Array }>} actors
 * @returns {Array<{ actorId, actorName, proposal }>}
 */
export function pendingProposals(actors = []) {
  return actors
    .flatMap(a => (a.proposals ?? []).filter(p => p?.status === "pending").map(proposal => ({ actorId: a.id, actorName: a.name, proposal })))
    .sort((x, y) => (x.proposal.at ?? 0) - (y.proposal.at ?? 0));
}

/**
 * Take a proposal off the pending list and record the decision in the history.
 * @param {Array} list — the actor's pending proposals
 * @param {Array} history — the actor's history
 * @param {string} id
 * @param {"approved"|"denied"|"withdrawn"} status
 * @param {{ by?: string, at?: number, name?: string }} [info] — who decided, when, final name
 * @returns {{ list: Array, history: Array, proposal: Object|null }}
 */
export function decideProposal(list = [], history = [], id, status, { by = "", at = Date.now(), name = null } = {}) {
  const proposal = list.find(p => p.id === id) ?? null;
  if (!proposal) return { list, history, proposal: null };
  const decided = { id: proposal.id, kind: proposal.kind, name: name ?? proposal.data?.name, type: proposal.data?.type, status, decidedBy: by, decidedAt: at, at: proposal.at };
  return {
    list: list.filter(p => p.id !== id),
    history: [decided, ...history].slice(0, HISTORY_SIZE),
    proposal,
  };
}

/** Every pending proposal stored on an actor's flags (map + first-version array), oldest first. */
export function storedProposals(wodFlags = {}) {
  const map = wodFlags?.[PROPOSAL_MAP_FLAG];
  const fromMap = map && typeof map === "object" ? Object.values(map) : [];
  const legacy = Array.isArray(wodFlags?.[PROPOSALS_FLAG]) ? wodFlags[PROPOSALS_FLAG] : [];
  return [...fromMap, ...legacy].filter(p => p && p.id).sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
}

/**
 * Fields a player's proposal never brings into the library: effects (the GM's preview doesn't
 * show them — the GM adds effects themselves) and per-character state.
 */
const PLAYER_STRIPPED = ["grantsEffects", "equipmentEffects", "equipped", "ammo", "spent_clips", "loaded_ammo"];

/** Per-character state cleared on every mode of a library item. */
const MODE_STATE = ["ammo", "spent_clips", "loaded_ammo"];

function cleanSystem(system = {}, { fromPlayer }) {
  const out = structuredClone(system ?? {});
  if (fromPlayer) for (const k of PLAYER_STRIPPED) delete out[k];
  for (const key of ["profiles", "modes"]) {
    if (Array.isArray(out[key])) out[key] = out[key].map(m => { const c = { ...m }; for (const k of MODE_STATE) delete c[k]; return c; });
  }
  out.equipped = false;
  out.resource_tier = Number(out.resource_tier) || 0; // every library item has one (13-1 AC4)
  return out;
}

/**
 * Library item data for an approved "new" proposal (with the GM's edits, if any): tagged as a
 * custom entry, so the M20 import never touches it. A player's proposal loses its effects and
 * per-character state — fields the GM's preview doesn't show.
 */
export function approvedLibraryData(proposal, edits = null, { fromPlayer = true } = {}) {
  const data = structuredClone(edits ?? proposal.data);
  return {
    name: data.name,
    type: data.type,
    system: cleanSystem(data.system, { fromPlayer }),
    flags: { wodsystem: { library: { source: CUSTOM_SOURCE, group: "Custom", proposedBy: proposal.byName || proposal.by } } },
  };
}

/** Item data for a library entry the GM creates directly (no proposal) — kept as the GM made it. */
export function gmLibraryData(data, gmName = "GM") {
  return approvedLibraryData({ data, by: gmName, byName: gmName }, data, { fromPlayer: false });
}

/** Is this library entry one the M20 import manages? (custom ones are never touched) */
export const isM20Entry = (item) => item?.flags?.wodsystem?.library?.source === M20_SOURCE;
