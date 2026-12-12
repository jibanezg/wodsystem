/**
 * EquipmentProposals (STORY-13.4) — Foundry side of equipment proposals. Pure rules live in
 * equipment-proposals.js. Exposed as game.wod.equipmentProposals.
 *
 * Players write proposals onto their own actor (ADR-024); the GM reads every actor's pending
 * list and approves (→ library, or → the player's item for a "change") or denies.
 *
 * Code review 2026-12-11:
 *  - one flag key per proposal (no lost proposals when a player and the GM write at once);
 *  - unlinked token actors count too (their proposals are found by actor UUID);
 *  - Approve / Deny can't run twice for the same proposal at once;
 *  - a new "change" proposal for an item replaces the one still waiting for it;
 *  - the GM is told only about proposals that really arrived.
 */
import { EquipmentLibrary } from "./equipment-library-service.js";
import { LIBRARY_PACK_ID } from "./equipment-library.js";
import {
  PROPOSALS_FLAG, PROPOSAL_MAP_FLAG, HISTORY_FLAG, makeProposal, proposalProblem, pendingProposals,
  decideProposal, approvedLibraryData, gmLibraryData, storedProposals,
} from "./equipment-proposals.js";
import { changeProposalPatch } from "./modes-editor.js";

const t = (key, data) => {
  const full = `WODSYSTEM.EquipmentLibrary.${key}`;
  const text = data ? game.i18n?.format?.(full, data) : game.i18n?.localize?.(full);
  return text && text !== full ? text : key;
};

const wodFlags = (actor) => actor?.flags?.wodsystem ?? {};
const flagList = (actor, key) => {
  const v = actor?.getFlag?.("wodsystem", key) ?? actor?.flags?.wodsystem?.[key];
  return Array.isArray(v) ? v : [];
};

/** How the GM's side addresses an actor: a world actor by id, an unlinked token's by UUID. */
const actorKey = (actor) => (actor?.isToken ? actor.uuid : actor?.id);

/** Every actor that can hold proposals: world actors and unlinked tokens' actors on any scene. */
function proposalActors() {
  const world = game.actors?.contents ?? [...(game.actors ?? [])];
  const tokens = (game.scenes?.contents ?? [])
    .flatMap(scene => scene.tokens?.contents ?? [])
    .filter(tok => !tok.actorLink && tok.actor)
    .map(tok => tok.actor);
  return [...world, ...tokens];
}

function resolveActor(key) {
  if (!key) return null;
  return game.actors?.get?.(key)
    ?? (key.includes(".") ? globalThis.fromUuidSync?.(key) ?? null : null);
}

export class EquipmentProposals {
  /** Proposals being decided right now ("actorKey:id"): a second click is refused. */
  static #busy = new Set();
  /** Proposal ids the GM has already been told about. */
  static #announced = new Set();

  /**
   * The actor a player's proposal is stored on: the one they opened the library for (if they
   * own it), else their assigned character.
   */
  static proposerActor(preferred = null) {
    if (preferred?.isOwner) return preferred;
    const own = game.user?.character;
    return own?.isOwner ? own : null;
  }

  /**
   * Send a proposal. A "change" for an item that already has one waiting replaces it.
   * @returns {Promise<{ proposal?: Object, error?: string }>}
   */
  static async propose(actor, data, { kind = "new", itemId = null, base = null } = {}) {
    if (!actor?.isOwner) return { error: t("NeedCharacter") };
    const problem = proposalProblem(data);
    if (problem) return { error: t(problem) };
    const proposal = makeProposal({ kind, data, itemId, base, by: game.user?.id ?? "", byName: game.user?.name ?? "" });
    const update = { [`flags.wodsystem.${PROPOSAL_MAP_FLAG}.${proposal.id}`]: proposal };
    if (kind === "change") {
      const map = wodFlags(actor)[PROPOSAL_MAP_FLAG] ?? {};
      for (const old of Object.values(map)) {
        if (old?.kind === "change" && old.itemId === itemId) update[`flags.wodsystem.${PROPOSAL_MAP_FLAG}.-=${old.id}`] = null;
      }
    }
    await actor.update(update);
    return { proposal };
  }

  /** The player takes back a pending proposal. */
  static async withdraw(actor, id) {
    if (!actor?.isOwner) return;
    await EquipmentProposals.#decide(actor, id, "withdrawn");
  }

  /** Every pending proposal in the world (GM view), oldest first. `actorId` is the actor's key. */
  static pending() {
    const actors = proposalActors()
      .map(a => ({ id: actorKey(a), name: a.name, proposals: storedProposals(wodFlags(a)) }))
      .filter(a => a.proposals.length);
    return pendingProposals(actors);
  }

  /** A player's own proposals: pending + recent decisions. */
  static mine(actor) {
    return { pending: storedProposals(wodFlags(actor)), history: flagList(actor, HISTORY_FLAG) };
  }

  /** Run a decision once per proposal at a time. */
  static async #once(actorId, id, fn) {
    const key = `${actorId}:${id}`;
    if (EquipmentProposals.#busy.has(key)) return { error: t("ProposalBusy") };
    EquipmentProposals.#busy.add(key);
    try {
      return await fn();
    } finally {
      EquipmentProposals.#busy.delete(key);
    }
  }

  /**
   * GM approves (optionally with edits): "new" → into the library; "change" → applied to the
   * player's item (modes / features only; the item keeps its current name and clips).
   * @returns {Promise<{ ok?: true, error?: string }>}
   */
  static async approve(actorId, id, edits = null) {
    if (!game.user?.isGM) return { error: t("GmOnly") };
    return EquipmentProposals.#once(actorId, id, async () => {
      const actor = resolveActor(actorId);
      const proposal = storedProposals(wodFlags(actor)).find(p => p.id === id);
      if (!actor || !proposal) return { error: t("ProposalGone") };
      const data = edits ?? proposal.data;
      const problem = proposalProblem(data);
      if (problem) return { error: t(problem) };

      if (proposal.kind === "change") {
        const item = actor.items?.get(proposal.itemId);
        if (!item) return { error: t("ProposalItemGone") };
        // Only what the player changed (proposal.base) — the item's own changes since stay
        const patch = changeProposalPatch(item.system, data.system ?? {}, proposal.base ?? null);
        if (Object.keys(patch).length) await item.update({ system: patch });
      } else {
        const result = await EquipmentLibrary.write(pack =>
          CONFIG.Item.documentClass.createDocuments([approvedLibraryData(proposal, data)], { pack: pack.collection ?? LIBRARY_PACK_ID }));
        if (result?.error) return result;
      }
      await EquipmentProposals.#decide(actor, id, "approved", data.name);
      return { ok: true };
    });
  }

  /** GM denies. */
  static async deny(actorId, id) {
    if (!game.user?.isGM) return { error: t("GmOnly") };
    return EquipmentProposals.#once(actorId, id, async () => {
      const actor = resolveActor(actorId);
      if (!actor) return { error: t("ProposalGone") };
      await EquipmentProposals.#decide(actor, id, "denied");
      return { ok: true };
    });
  }

  /** GM adds a custom item to the library directly. */
  static async createInLibrary(data) {
    if (!game.user?.isGM) return { error: t("GmOnly") };
    const problem = proposalProblem(data);
    if (problem) return { error: t(problem) };
    const result = await EquipmentLibrary.write(pack =>
      CONFIG.Item.documentClass.createDocuments([gmLibraryData(data, game.user?.name)], { pack: pack.collection ?? LIBRARY_PACK_ID }));
    if (result?.error) return result;
    const [created] = result ?? [];
    return { ok: true, id: created?.id ?? created?._id ?? null };
  }

  /**
   * Take a proposal off the pending list (its own key, or the first-version array) and add the
   * decision to the history.
   */
  static async #decide(actor, id, status, name = null) {
    const map = wodFlags(actor)[PROPOSAL_MAP_FLAG] ?? {};
    const inMap = !!map[id];
    const pendingList = inMap ? [map[id]] : flagList(actor, PROPOSALS_FLAG);
    const { list, history, proposal } = decideProposal(pendingList, flagList(actor, HISTORY_FLAG), id, status, { by: game.user?.name, name });
    if (!proposal) return;
    const update = { [`flags.wodsystem.${HISTORY_FLAG}`]: history };
    if (inMap) update[`flags.wodsystem.${PROPOSAL_MAP_FLAG}.-=${id}`] = null;
    else update[`flags.wodsystem.${PROPOSALS_FLAG}`] = list;
    await actor.update(update);
  }

  /** Ids of proposals ADDED by an update (not removals). */
  static #addedIds(flags) {
    const map = flags?.[PROPOSAL_MAP_FLAG];
    if (!map || typeof map !== "object") return [];
    return Object.keys(map).filter(k => !k.startsWith("-=") && map[k]);
  }

  /** Anything about proposals in this update? */
  static #touchesProposals(flags) {
    if (!flags) return false;
    return PROPOSAL_MAP_FLAG in flags || PROPOSALS_FLAG in flags || HISTORY_FLAG in flags
      || `-=${PROPOSAL_MAP_FLAG}` in flags;
  }

  /**
   * Notifications: the GM hears about new proposals; the player hears the decision.
   * Fires "wodEquipmentProposalsChanged" so open windows refresh, and refreshes the GM's pending
   * counts on the Items sidebar and the Token controls button.
   */
  static registerHooks() {
    const onChange = (actor, changes, userId) => {
      const flags = changes?.flags?.wodsystem;
      if (!EquipmentProposals.#touchesProposals(flags)) return;
      Hooks.callAll("wodEquipmentProposalsChanged", actor);
      if (game.user?.isGM) {
        ui.items?.render?.();
        ui.controls?.render?.();
      }
      if (userId === game.user?.id) return; // the one who made the change already knows
      if (game.user?.isGM) {
        const fresh = EquipmentProposals.#addedIds(flags).filter(id => !EquipmentProposals.#announced.has(id));
        fresh.forEach(id => EquipmentProposals.#announced.add(id));
        if (fresh.length) ui.notifications?.info?.(t("ProposalArrived", { actor: actor.name, count: EquipmentProposals.pending().length }));
      } else if (actor?.isOwner && HISTORY_FLAG in (flags ?? {})) {
        const last = flagList(actor, HISTORY_FLAG)[0];
        if (last && (last.status === "approved" || last.status === "denied")) {
          ui.notifications?.info?.(t(last.status === "approved" ? "ProposalApproved" : "ProposalDenied", { name: last.name }));
        }
      }
    };
    Hooks.on("updateActor", (actor, changes, options, userId) => onChange(actor, changes, userId));
    // Unlinked tokens: their actor's changes are stored on the token's delta
    Hooks.on("updateActorDelta", (delta, changes, options, userId) => {
      const actor = delta?.syntheticActor ?? delta?.parent?.actor;
      if (actor) onChange(actor, changes, userId);
    });
  }
}
