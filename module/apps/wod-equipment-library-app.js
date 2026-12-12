/**
 * WodEquipmentLibraryApp (STORY-13.3, PROP-010) — browse the shared Equipment Library.
 *
 * Opened from:
 *  - the "Equipment Library" button in the Token controls (everyone);
 *  - the "Library" button in a character sheet's Equipment tab (opens on that tab's type, and
 *    offers "Add to <character>" — STORY-13.5 also puts the library in the "+" pickers).
 *
 * Left: search + type filter + grouped list. Right: the selected item's details.
 * GM: Edit (simple stats, name, description), Delete, Import M20 equipment.
 * STORY-13.4 — Proposals: "New item" (players: a proposal stored on their character; GM: straight
 * into the library), "Copy as new", and a Proposals view (GM: every pending request with
 * Approve / Edit / Deny; players: their own requests and the GM's decisions).
 * STORY-13.10 — the Modes & features editor in the GM's Edit form and in the new item / proposal
 * form (the same editor as the sheet's item rows).
 * One window at a time (singleton); opening it again just switches actor / type.
 */
import { CATALOGS } from "../items/equipment-catalog.js";
import { EquipmentLibrary } from "../items/equipment-library-service.js";
import {
  LIBRARY_PACK_ID, LIBRARY_TYPES, groupLibrary, libraryInfo, libraryStats, libraryExtras,
  parseLibraryField, libraryItemToActorData,
} from "../items/equipment-library.js";
import { EquipmentProposals } from "../items/equipment-proposals-service.js";
import { blankItemData, PROPOSAL_TYPES, GEAR_KINDS } from "../items/equipment-proposals.js";
import { applyEdit, describeChange, EDITOR_OWNED, EDITOR_SCALARS } from "../items/modes-editor.js"; // STORY-13.10
import { bindModesEditor, editorContext } from "../items/modes-editor-ui.js";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

const t = (key, data) => {
  const full = `WODSYSTEM.EquipmentLibrary.${key}`;
  const text = data ? game.i18n.format(full, data) : game.i18n.localize(full);
  return text !== full ? text : key;
};

/** A localized label, or the fallback (English from the pure helpers) when en.json has none. */
const tOr = (key, fallback, data) => {
  const full = `WODSYSTEM.EquipmentLibrary.${key}`;
  const text = data ? game.i18n.format(full, data) : game.i18n.localize(full);
  return text && text !== full ? text : fallback;
};
const TYPE_FALLBACK = { all: "All", weapon: "Weapons", armor: "Armor", gear: "Gear" };
const typeLabel = (type) => tOr(`Type.${type}`, TYPE_FALLBACK[type] ?? type);
/** The "Custom" group name stored on items, shown in the user's language. */
const groupLabel = (group) => (group === "Custom" ? t("Custom") : group);
/** Stat / extra labels from en.json when present. */
const localizeStats = (stats) => stats.map(st => ({ ...st, label: tOr(`Field.${st.key}`, st.label) }));
const localizeExtras = (extras) => extras.map(e => ({ ...e, label: e.key ? tOr(`Extra.${e.key}`, e.label, e.key === "mode" ? { name: e.name } : undefined) : e.label }));


/** Stat boxes of an edit form: what the Modes & features editor owns isn't repeated (one place to edit). */
const editStats = (system) => libraryStats({ system }, { forEdit: true }).filter(st => !EDITOR_SCALARS.includes(st.key));

/** The actor a pending proposal sits on (world actor by id, unlinked token by UUID). */
const proposalActor = (key) => game.actors?.get?.(key) ?? (String(key ?? "").includes(".") ? globalThis.fromUuidSync?.(key) ?? null : null);

/** For a "change": the player's item as it would be — the item now with the proposed modes / features. */
function changedItemData(actorId, proposal) {
  const item = proposalActor(actorId)?.items?.get?.(proposal.itemId);
  return { name: proposal.data?.name, type: proposal.data?.type,
    system: { ...(structuredClone(item?.system ?? {})), ...(structuredClone(proposal.data?.system ?? {})) } };
}

export class WodEquipmentLibraryApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "wod-equipment-library",
    classes: ["wod", "wod-equipment-library"],
    window: { title: "WODSYSTEM.EquipmentLibrary.Title", icon: "fa-solid fa-boxes-stacked", resizable: true },
    position: { width: 760, height: 600 },
    actions: {
      setType: WodEquipmentLibraryApp.#onSetType,
      select: WodEquipmentLibraryApp.#onSelect,
      edit: WodEquipmentLibraryApp.#onEdit,
      cancelEdit: WodEquipmentLibraryApp.#onCancelEdit,
      save: WodEquipmentLibraryApp.#onSave,
      delete: WodEquipmentLibraryApp.#onDelete,
      importM20: WodEquipmentLibraryApp.#onImport,
      addToActor: WodEquipmentLibraryApp.#onAddToActor,
      setView: WodEquipmentLibraryApp.#onSetView,
      newItem: WodEquipmentLibraryApp.#onNewItem,
      copyAsNew: WodEquipmentLibraryApp.#onCopyAsNew,
      submitDraft: WodEquipmentLibraryApp.#onSubmitDraft,
      cancelDraft: WodEquipmentLibraryApp.#onCancelDraft,
      selectProposal: WodEquipmentLibraryApp.#onSelectProposal,
      approveProposal: WodEquipmentLibraryApp.#onApproveProposal,
      editProposal: WodEquipmentLibraryApp.#onEditProposal,
      denyProposal: WodEquipmentLibraryApp.#onDenyProposal,
      withdrawProposal: WodEquipmentLibraryApp.#onWithdrawProposal,
    },
  };

  static PARTS = {
    body: { template: "systems/wodsystem/templates/apps/equipment-library.hbs" },
  };

  /** The one open window. */
  static #instance = null;

  /**
   * Open (or bring forward) the library.
   * @param {{ actor?: Actor, type?: "all"|"weapon"|"armor"|"gear" }} [opts]
   */
  static open({ actor = null, type = null } = {}) {
    const app = WodEquipmentLibraryApp.#instance ??= new WodEquipmentLibraryApp();
    // A player's half-written proposal belongs to the character it was started for
    if ((actor ?? null) !== app._actor && app._draft?.mode === "propose") app._draft = null;
    app._actor = actor ?? null;
    if (type && LIBRARY_TYPES.includes(type)) app._type = type;
    app.render({ force: true });
    if (app.rendered) app.bringToFront?.();
    return app;
  }

  /**
   * Ways in (STORY-13.3): Token controls button (everyone) and the Items sidebar header (GM).
   * The character sheet's Equipment tab has its own "Library" button (wod-actor-sheet).
   */
  static registerAccessPoints() {
    Hooks.on("getSceneControlButtons", (controls) => {
      const tokens = controls?.tokens;
      if (!tokens?.tools || tokens.tools["wod-equipment-library"]) return;
      // GM: proposals waiting shown on the button (code review 2026-12-11; refreshed when they change)
      const waiting = game.user?.isGM ? EquipmentProposals.pending().length : 0;
      tokens.tools["wod-equipment-library"] = {
        name: "wod-equipment-library",
        title: game.i18n.localize("WODSYSTEM.EquipmentLibrary.Title") + (waiting ? ` (${tOr("WaitingCount", `${waiting} waiting`, { count: waiting })})` : ""),
        icon: "fa-solid fa-boxes-stacked",
        order: 51,
        visible: true,
        button: true,
        onChange: () => WodEquipmentLibraryApp.open({ actor: canvas?.tokens?.controlled?.[0]?.actor ?? game.user?.character ?? null }),
      };
    });

    Hooks.on("renderItemDirectory", (app, html) => {
      if (!game.user?.isGM) return;
      const root = html instanceof HTMLElement ? html : html?.[0];
      const target = root?.querySelector(".header-actions") ?? root?.querySelector(".directory-header");
      if (!target || target.querySelector(".wod-library-open")) return;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "wod-library-open";
      const waiting = EquipmentProposals.pending().length; // STORY-13.4: proposals waiting for the GM
      btn.innerHTML = `<i class="fa-solid fa-boxes-stacked"></i> ${game.i18n.localize("WODSYSTEM.EquipmentLibrary.Title")}`
        + (waiting ? ` <span class="wod-lib-badge">${waiting}</span>` : "");
      btn.addEventListener("click", (ev) => { ev.preventDefault(); WodEquipmentLibraryApp.open(); });
      target.appendChild(btn);
    });
  }

  _type = "all";
  /** "library" | "proposals" */
  _view = "library";
  /**
   * The "new item" form, or null: { mode: "propose" | "gmNew" | "approveEdit", data: { name,
   * type, system }, gearKind, target?: { actorId, id } }.
   */
  _draft = null;
  /** Numbers each form opened, so a re-render only reads back the form it belongs to. */
  _formSeq = 0;
  /** The last action already read the form (and may have changed values since): don't read again. */
  _skipRead = false;
  /** GM: the proposal open on the right: { actorId, id }. */
  _proposalSel = null;
  _query = "";
  _selectedId = null;
  _editing = false;
  /** GM edit form's working copy: { name, type, system } (STORY-13.10 — editor edits land here first). */
  _editData = null;
  _actor = null;
  /** Library items as plain data ({ _id, name, type, img, system, flags }); null = not loaded. */
  _items = null;
  _hooks = [];

  /** Reload the item list (after an import, or when a library item changes anywhere). */
  async reload() {
    const docs = await EquipmentLibrary.items();
    this._items = docs.map(d => ({ ...d.toObject(), _id: d.id ?? d._id }));
    if (this._selectedId && !this._items.some(i => i._id === this._selectedId)) this._selectedId = null;
  }

  /** @override */
  async _prepareContext() {
    // Whatever was typed in an open form survives any re-render (a list refresh, search, filter)
    if (this._skipRead) this._skipRead = false;
    else { this.#readDraft(); this.#readEdit(); }
    if (!this._items) await this.reload();
    const items = this._items;
    const groups = groupLibrary(items, { query: this._query, type: this._type === "all" ? null : this._type });
    const summaryOf = (item) => CATALOGS[item.type]?.summary?.({ system: item.system }) ?? "";
    const listGroups = groups.map(g => ({
      group: groupLabel(g.group),
      items: g.items.map(i => ({ id: i._id, name: i.name, summary: summaryOf(i), selected: i._id === this._selectedId })),
    }));
    const shown = groups.reduce((n, g) => n + g.items.length, 0);

    const sel = items.find(i => i._id === this._selectedId) ?? null;
    let selected = null;
    if (sel) {
      const info = libraryInfo(sel);
      const editData = this._editing && this._editData?.id === sel._id ? this._editData : null;
      const shown = editData ?? sel;
      selected = {
        id: sel._id,
        name: shown.name,
        img: sel.img,
        typeLabel: typeLabel(sel.type),
        group: groupLabel(info.group ?? ""),
        source: info.source === "M20" ? (info.edited ? tOr("M20Edited", "M20 (edited)") : "M20") : t("Custom"),
        editKey: editData ? `edit:${sel._id}` : "",
        summary: summaryOf(sel),
        stats: localizeStats(this._editing ? editStats(shown.system ?? {}) : libraryStats(shown)),
        extras: localizeExtras(libraryExtras(sel)),
        description: shown.system?.description ?? "",
        modesEditor: editData ? editorContext(sel._id, editData.system, { itemType: sel.type, showModeStats: "all" }) : null,
      };
    }

    const isGM = !!game.user?.isGM;
    const actor = this._actor;
    const proposals = this.#proposalsContext(isGM, summaryOf);
    return {
      ...proposals,
      draft: this.#draftContext(),
      libraryView: this._view === "library",
      isGM,
      hasLibrary: !!EquipmentLibrary.pack,
      empty: items.length === 0,
      query: this._query,
      types: LIBRARY_TYPES.map(type => ({ type, label: typeLabel(type), active: type === this._type })),
      groups: listGroups,
      shown,
      total: items.length,
      selected,
      editing: this._editing && isGM && !!selected,
      canImport: isGM && (await EquipmentLibrary.m20Available()),
      actorName: actor?.isOwner ? actor.name : null,
    };
  }

  /** Proposals view: GM — every pending request; player — their own + recent decisions. */
  #proposalsContext(isGM, summaryOf) {
    if (isGM) {
      const pending = EquipmentProposals.pending();
      const rows = pending.map(({ actorId, actorName, proposal: p }) => ({
        actorId, id: p.id, name: p.data?.name, typeLabel: typeLabel(p.data?.type), kind: p.kind,
        who: `${p.byName || "?"} (${actorName})`, summary: summaryOf(p.data ?? {}),
        selected: this._proposalSel?.actorId === actorId && this._proposalSel?.id === p.id,
      }));
      const sel = pending.find(x => x.actorId === this._proposalSel?.actorId && x.proposal.id === this._proposalSel?.id);
      let proposal = null;
      if (sel) {
        const p = sel.proposal;
        const isChange = p.kind === "change";
        // A change shows the player's item as it would be, and what changed
        const item = isChange ? changedItemData(sel.actorId, p) : { type: p.data?.type, system: p.data?.system ?? {} };
        proposal = {
          actorId: sel.actorId, id: p.id, name: p.data?.name, typeLabel: typeLabel(p.data?.type),
          isChange, changes: isChange ? describeChange(p.data?.system ?? {}, p.base ?? null) : null, who: `${p.byName || "?"} (${sel.actorName})`,
          summary: summaryOf(item), stats: localizeStats(libraryStats(item)), extras: localizeExtras(libraryExtras(item)),
          description: p.data?.system?.description ?? "",
        };
      }
      return { pendingCount: pending.length, gmProposals: rows, proposal, myProposals: null };
    }
    const owner = EquipmentProposals.proposerActor(this._actor);
    const mine = owner ? EquipmentProposals.mine(owner) : { pending: [], history: [] };
    return {
      pendingCount: mine.pending.length,
      gmProposals: null,
      proposal: null,
      myProposals: {
        actorName: owner?.name ?? null,
        pending: mine.pending.map(p => ({ id: p.id, name: p.data?.name, typeLabel: typeLabel(p.data?.type), summary: summaryOf(p.data ?? {}) })),
        history: mine.history.map(h => ({ name: h.name, typeLabel: typeLabel(h.type), status: h.status, statusLabel: t(`Status.${h.status}`), approved: h.status === "approved" })),
      },
    };
  }

  /** The "new item" / proposal form. */
  #draftContext() {
    const d = this._draft;
    if (!d) return null;
    // Every library item has a Resources rating; the GM sets it (players' proposals don't)
    if (d.mode !== "propose" && d.data.system && d.data.system.resource_tier === undefined) d.data.system.resource_tier = 0;
    const titles = { propose: "ProposeTitle", gmNew: "NewTitle", approveEdit: "ApproveEditTitle" };
    const submit = { propose: "SendProposal", gmNew: "AddToLibrary", approveEdit: "ApproveWithEdits" };
    return {
      key: d.key ?? "",
      title: t(titles[d.mode]),
      submitLabel: t(submit[d.mode]),
      name: d.data.name,
      description: d.data.system?.description ?? "",
      types: PROPOSAL_TYPES.map(type => ({ value: type, label: typeLabel(type), selected: type === d.data.type })),
      isGear: d.data.type === "gear",
      gearKinds: GEAR_KINDS.map(k => ({ value: k, label: t(`GearKind.${k}`), selected: k === (d.data.system?.subtype ?? "gear") })),
      // A change proposal applies only modes / features: no stat boxes to mislead the GM
      stats: d.isChange ? [] : localizeStats(editStats(d.data.system)
        .filter(st => st.key !== "subtype" && (d.mode !== "propose" || st.key !== "resource_tier"))),
      isChange: !!d.isChange,
      changes: d.isChange ? describeChange(d.data.system ?? {}, d.base ?? null) : null,
      lockType: d.mode === "approveEdit",
      modesEditor: editorContext("draft", d.data.system ?? {}, { itemType: d.data.type, showModeStats: "all" }),
      proposerName: d.mode === "propose" ? EquipmentProposals.proposerActor(this._actor)?.name ?? null : null,
    };
  }

  /** Pull the form's current values into the draft (before a re-render or submit). */
  #readDraft() {
    if (this._draft) this.#readForm(this.element?.querySelector?.(".wod-lib-draft"), this._draft.data, String(this._draft.key ?? ""));
  }

  /** Pull the GM's edit form into its working copy (STORY-13.10). */
  #readEdit() {
    if (this._editing && this._editData) this.#readForm(this.element?.querySelector?.(".wod-lib-edit:not(.wod-lib-draft)"), this._editData, `edit:${this._editData.id}`);
  }

  /** Read name, description and stat inputs of a form into { name, system } — only from the form it belongs to. */
  #readForm(form, data, key = null) {
    if (!form || !data) return;
    const formKey = form.dataset?.formKey;
    if (key !== null && formKey !== undefined && formKey !== key) return;
    const name = form.querySelector('[name="name"]');
    if (name) data.name = name.value;
    const desc = form.querySelector('[name="description"]');
    if (desc) data.system.description = desc.value;
    for (const st of editStats(data.system)) {
      const input = form.querySelector(`[name="system.${st.key}"]`);
      if (!input) continue;
      data.system[st.key] = parseLibraryField(st.kind, st.kind === "boolean" ? input.checked : input.value, st.value);
    }
  }

  /** An edit in the Modes & features editor: lands in the open form's working copy (STORY-13.10). */
  #onModesEdit(edit) {
    let target = null;
    if (this._draft) { this.#readDraft(); target = this._draft.data; }
    else if (this._editing && this._editData) { this.#readEdit(); target = this._editData; }
    if (!target) return;
    const patch = applyEdit(target.system, edit, {
      itemType: target.type,
      newId: () => foundry.utils.randomID(),
      modeName: (n) => `${t("ModeDefault")} ${n}`,
    });
    if (!Object.keys(patch).length) return;
    Object.assign(target.system, patch);
    this._focusSearch = false;
    this._skipRead = true; // the form was just read; the patch may have changed values it shows
    this.render();
  }

  /** Type / gear-kind change in the form: fresh blank stats of that kind, name and description kept. */
  #changeDraftKind(type, gearKind) {
    const d = this._draft;
    if (!d) return;
    this.#readDraft();
    const fresh = blankItemData(type, gearKind);
    fresh.name = d.data.name;
    fresh.system.description = d.data.system?.description ?? "";
    d.data = fresh;
    d.key = ++this._formSeq; // a new form: the old one's boxes aren't read into it
    this._focusSearch = false;
    this._skipRead = true;
    this.render();
  }

  /** @override — the search box keeps focus while the list re-renders. */
  _onRender(context, options) {
    super._onRender?.(context, options);
    const search = this.element.querySelector(".wod-lib-search");
    const typeSel = this.element.querySelector('.wod-lib-draft [name="draftType"]');
    typeSel?.addEventListener("change", () => this.#changeDraftKind(typeSel.value, "gear"));
    const kindSel = this.element.querySelector('.wod-lib-draft [name="gearKind"]');
    kindSel?.addEventListener("change", () => this.#changeDraftKind("gear", kindSel.value));
    if (search && this._view === "library") {
      search.addEventListener("input", () => {
        this._query = search.value;
        clearTimeout(this._searchTimer);
        this._searchTimer = setTimeout(() => this.render(), 150);
      });
      search.addEventListener("keydown", (ev) => {
        if (ev.key !== "Enter") return;
        ev.preventDefault();
        const first = this.element.querySelector(".wod-lib-entry");
        if (first) { this._selectedId = first.dataset.id; this._editing = false; this.render(); }
      });
      if (this._focusSearch !== false) {
        search.focus();
        search.setSelectionRange(search.value.length, search.value.length);
      }
    }
    this._focusSearch = true;
    bindModesEditor(this.element, (itemId, edit) => this.#onModesEdit(edit)); // STORY-13.10 (binds once)
    this.element.querySelector(".wod-lib-entry.selected")?.scrollIntoView({ block: "nearest" });
    if (!this._hooks.length) this.#watchLibrary();
  }

  /** Keep the list current when library items change (another GM edit, an import). */
  #watchLibrary() {
    // A form being filled in isn't re-rendered under the user (focus, caret): the list reloads and
    // shows on the next render. Background renders never take focus to the search box.
    const formOpen = () => !!(this._draft || this._editing);
    const refresh = (doc) => {
      if (doc?.pack !== LIBRARY_PACK_ID || !this.rendered) return;
      clearTimeout(this._reloadTimer);
      this._reloadTimer = setTimeout(async () => {
        if (!this.rendered) return;
        await this.reload();
        if (!this.rendered || formOpen()) return;
        this._focusSearch = false;
        this.render();
      }, 200);
    };
    for (const hook of ["createItem", "updateItem", "deleteItem"]) this._hooks.push([hook, Hooks.on(hook, refresh)]);
    // STORY-13.4: proposals changed on some actor
    this._hooks.push(["wodEquipmentProposalsChanged", Hooks.on("wodEquipmentProposalsChanged", () => {
      if (!this.rendered || formOpen()) return;
      this._focusSearch = false;
      this.render();
    })]);
  }

  /** @override */
  async _onClose(options) {
    for (const [hook, id] of this._hooks) Hooks.off(hook, id);
    this._hooks = [];
    clearTimeout(this._reloadTimer);
    clearTimeout(this._searchTimer);
    this._items = null; // fresh list next time it opens
    return super._onClose?.(options);
  }

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------

  static #onSetType(event, target) {
    this._type = target.dataset.type ?? "all";
    this.render();
  }

  static #onSelect(event, target) {
    this._selectedId = target.dataset.id;
    this._editing = false;
    this._draft = null;
    this._focusSearch = false;
    this.render();
  }

  static #onEdit() {
    if (!game.user?.isGM) return;
    const item = this._items?.find(i => i._id === this._selectedId);
    if (!item) return;
    this._editData = { id: item._id, name: item.name, type: item.type, system: structuredClone(item.system ?? {}) };
    this._editing = true;
    this._skipRead = true;
    this._focusSearch = false;
    this.render();
  }

  static #onCancelEdit() {
    this._editing = false;
    this._editData = null;
    this._focusSearch = false;
    this.render();
  }

  static async #onSave() {
    if (!game.user?.isGM) return;
    const item = this._items?.find(i => i._id === this._selectedId);
    if (!item || this._editData?.id !== item._id) return;
    this.#readEdit();
    const data = this._editData;
    const update = { _id: item._id };
    const name = String(data.name ?? "").trim();
    if (name) update.name = name;
    update["system.description"] = data.system.description ?? "";
    for (const stat of editStats(data.system)) update[`system.${stat.key}`] = data.system[stat.key];
    // STORY-13.10: what the Modes & features editor owns (modes, features, a round's own fields)
    for (const key of EDITOR_OWNED) if (key in data.system) update[`system.${key}`] = data.system[key];
    // An edited M20 entry is left alone by later imports (code review decision 2026-12-11)
    if (libraryInfo(item).source === "M20") update["flags.wodsystem.library.edited"] = true;
    const ItemClass = CONFIG.Item.documentClass;
    const result = await EquipmentLibrary.write(() => ItemClass.updateDocuments([update], { pack: LIBRARY_PACK_ID }));
    if (result?.error) { ui.notifications?.warn?.(result.error); return; }
    this._editing = false;
    this._editData = null;
    this._focusSearch = false;
    await this.reload();
    this.render();
  }

  static async #onDelete() {
    if (!game.user?.isGM) return;
    const item = this._items?.find(i => i._id === this._selectedId);
    if (!item) return;
    const ok = await DialogV2.confirm({
      window: { title: t("DeleteTitle") },
      content: `<p>${t("DeleteConfirm", { name: String(item.name).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") })}</p>`,
    });
    if (!ok) return;
    await EquipmentLibrary.rememberDeleted([item]); // an M20 entry stays deleted on the next import
    await EquipmentLibrary.write(() => CONFIG.Item.documentClass.deleteDocuments([item._id], { pack: LIBRARY_PACK_ID }));
    this._selectedId = null;
    await this.reload();
    this.render();
  }

  static async #onImport(event, target) {
    if (!game.user?.isGM) return;
    target.disabled = true;
    try {
      await EquipmentLibrary.importM20WithFeedback();
      await this.reload();
    } finally {
      this.render();
    }
  }

  // ── STORY-13.4: proposals ──

  static #onSetView(event, target) {
    this._view = target.dataset.view === "proposals" ? "proposals" : "library";
    this._draft = null;
    this._editing = false;
    this.render();
  }

  static #onNewItem() {
    const type = this._type !== "all" ? this._type : "weapon";
    this._draft = { mode: game.user?.isGM ? "gmNew" : "propose", data: blankItemData(type), key: ++this._formSeq };
    this._skipRead = true;
    this._editing = false;
    this._focusSearch = false;
    this.render();
  }

  static #onCopyAsNew() {
    const item = this._items?.find(i => i._id === this._selectedId);
    if (!item) return;
    const data = { name: `${item.name} (${t("Variant")})`, type: item.type, system: structuredClone(item.system ?? {}) };
    data.system.equipped = false;
    this._draft = { mode: game.user?.isGM ? "gmNew" : "propose", data, key: ++this._formSeq };
    this._skipRead = true;
    this._editing = false;
    this._focusSearch = false;
    this.render();
  }

  static #onCancelDraft() {
    this._draft = null;
    this._focusSearch = false;
    this.render();
  }

  static async #onSubmitDraft() {
    const d = this._draft;
    if (!d || this._submitting) return; // a double click sends once
    this.#readDraft();
    let result;
    this._submitting = true;
    try {
      if (d.mode === "approveEdit") result = await EquipmentProposals.approve(d.target.actorId, d.target.id, d.data);
      else if (d.mode === "gmNew") result = await EquipmentProposals.createInLibrary(d.data);
      else result = await EquipmentProposals.propose(EquipmentProposals.proposerActor(this._actor), d.data);
    } finally {
      this._submitting = false;
    }
    if (result?.error) { ui.notifications?.warn?.(result.error); return; }
    if (d.mode === "propose") ui.notifications?.info?.(t("ProposalSent", { name: d.data.name }));
    if (d.mode === "gmNew" && result?.id) this._selectedId = result.id;
    if (d.mode === "approveEdit") this._proposalSel = null;
    this._draft = null;
    this._focusSearch = false;
    await this.reload();
    this.render();
  }

  static #onSelectProposal(event, target) {
    this._proposalSel = { actorId: target.dataset.actorId, id: target.dataset.id };
    this._draft = null;
    this._focusSearch = false;
    this.render();
  }

  static async #onApproveProposal(event, target) {
    if (target) target.disabled = true; // one click, one approval
    const result = await EquipmentProposals.approve(target.dataset.actorId, target.dataset.id);
    if (target) target.disabled = false;
    if (result?.error) { ui.notifications?.warn?.(result.error); return; }
    this._proposalSel = null;
    await this.reload();
    this.render();
  }

  static #onEditProposal(event, target) {
    const { actorId, id } = target.dataset;
    const entry = EquipmentProposals.pending().find(x => x.actorId === actorId && x.proposal.id === id);
    if (!entry) return;
    const isChange = entry.proposal.kind === "change";
    // A change: the GM edits the player's item as it would be (the item now + the proposal)
    const data = isChange ? changedItemData(actorId, entry.proposal) : structuredClone(entry.proposal.data);
    this._draft = { mode: "approveEdit", data, target: { actorId, id }, key: ++this._formSeq, isChange, base: entry.proposal.base ?? null };
    this._skipRead = true;
    this._focusSearch = false;
    this.render();
  }

  static async #onDenyProposal(event, target) {
    if (target) target.disabled = true;
    const result = await EquipmentProposals.deny(target.dataset.actorId, target.dataset.id);
    if (target) target.disabled = false;
    if (result?.error) { ui.notifications?.warn?.(result.error); return; }
    this._proposalSel = null;
    this.render();
  }

  static async #onWithdrawProposal(event, target) {
    await EquipmentProposals.withdraw(EquipmentProposals.proposerActor(this._actor), target.dataset.id);
    this.render();
  }

  static async #onAddToActor() {
    const actor = this._actor;
    const item = this._items?.find(i => i._id === this._selectedId);
    if (!actor?.isOwner || !item) return;
    await actor.createEmbeddedDocuments("Item", [libraryItemToActorData(item)]);
    ui.notifications?.info?.(t("Added", { name: item.name, actor: actor.name }));
  }
}
