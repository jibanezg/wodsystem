/**
 * Puzzle library (STORY-15.3, PROP-012) — GM only. An inventory of every saved puzzle (cards with a
 * small preview of the board), the usual Add / Edit / Duplicate / Remove on the selected one,
 * Import / Export, a search box, and START for all or some players. Also lists the puzzles
 * running now.
 */
import { Puzzles } from "./puzzles.js";
import { blankPuzzle } from "./puzzle-templates.js";
import { WodPuzzleEditor } from "./wod-puzzle-editor.js";
import { WodPuzzleWindow, pieceStyle } from "./wod-puzzle-window.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const t = (key, data) => {
  const full = `WODSYSTEM.Puzzle.${key}`;
  const out = data ? game.i18n?.format?.(full, data) : game.i18n?.localize?.(full);
  return out && out !== full ? out : key;
};
const loc = (key) => game.i18n?.localize?.(key) ?? key;
const players = () => (game.users?.contents ?? [...(game.users ?? [])]).filter((u) => !u.isGM);

/** A small preview of a board: its background and coloured boxes where the pieces are. */
export function boardPreview(def) {
  const W = def.board?.width ?? 800, H = def.board?.height ?? 500;
  return {
    style: [`aspect-ratio:${W} / ${H}`, def.board?.color ? `background-color:${def.board.color}` : "", def.board?.img ? `background-image:url('${def.board.img}')` : ""].filter(Boolean).join(";"),
    pieces: (def.pieces ?? []).filter((p) => p.visibleTo !== "gm").map((p) => {
      const look = (p.looks ?? []).find((l) => l.id === p.look);
      return { type: p.type, style: pieceStyle({ ...p, color: look?.color ?? "" }), img: look?.img || p.img || "" };
    }),
  };
}

export class WodPuzzleLibrary extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "wod-puzzle-library",
    classes: ["wod", "wod-puzzle", "wod-puzzle-library"],
    window: { title: "WODSYSTEM.Puzzle.LibraryTitle", icon: "fa-solid fa-puzzle-piece", resizable: true },
    position: { width: 760, height: 640 },
    actions: {
      add: WodPuzzleLibrary.#onAdd,
      edit: WodPuzzleLibrary.#onEdit,
      duplicate: WodPuzzleLibrary.#onDuplicate,
      remove: WodPuzzleLibrary.#onRemove,
      exportDef: WodPuzzleLibrary.#onExport,
      importDef: WodPuzzleLibrary.#onImport,
      choose: WodPuzzleLibrary.#onChoose,
      togglePlayer: WodPuzzleLibrary.#onTogglePlayer,
      allPlayers: WodPuzzleLibrary.#onAllPlayers,
      start: WodPuzzleLibrary.#onStart,
      openRun: WodPuzzleLibrary.#onOpenRun,
      closeRun: WodPuzzleLibrary.#onCloseRun,
    },
  };

  static PARTS = {
    body: { template: "systems/wodsystem/templates/apps/puzzle-library.hbs", scrollable: [".pzl-grid"] },
  };

  static #instance = null;
  static open() {
    if (!game.user?.isGM) { ui.notifications?.warn?.(t("GmOnly")); return null; }
    WodPuzzleLibrary.#instance ??= new WodPuzzleLibrary();
    WodPuzzleLibrary.#instance.render(true);
    return WodPuzzleLibrary.#instance;
  }
  static instance() { return WodPuzzleLibrary.#instance; }

  constructor(options) {
    super(options);
    this.chosen = null;   // selected puzzle id
    this.audience = null; // Set of user ids (default: active players)
    this.search = "";
  }

  async _prepareContext() {
    const lib = Puzzles.library();
    if (this.chosen && !lib[this.chosen]) this.chosen = null;
    const kinds = new Map(Puzzles.kindList().map((k) => [k.id, loc(k.label)]));
    const q = this.search.trim().toLowerCase();
    const all = Object.values(lib).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    const defs = all.filter((d) => !q || String(d.name).toLowerCase().includes(q)).map((d) => ({
      id: d.id,
      name: d.name,
      kind: kinds.get(d.kind) ?? d.kind,
      automated: d.kind !== "manual",
      pieces: d.pieces?.length ?? 0,
      chosen: d.id === this.chosen,
      preview: boardPreview(d),
    }));
    if (!this.audience) this.audience = new Set(players().filter((u) => u.active).map((u) => u.id));
    const runs = Object.values(Puzzles.runs()).filter((r) => r.status === "open").map((r) => ({
      id: r.id,
      name: r.name,
      who: r.audience.map((id) => game.users?.get?.(id)?.name ?? id).join(", "),
    }));
    const chosen = this.chosen ? lib[this.chosen] : null;
    return {
      defs,
      total: all.length,
      search: this.search,
      runs,
      hasChosen: !!chosen,
      chosen: chosen ? { name: chosen.name, kind: kinds.get(chosen.kind) ?? chosen.kind, notes: chosen.notes ?? "", pieces: chosen.pieces?.length ?? 0 } : null,
      players: players().map((u) => ({ id: u.id, name: u.name, active: !!u.active, checked: this.audience.has(u.id), color: u.color?.css ?? u.color ?? "" })),
      chosenCount: this.audience.size,
    };
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const box = this.element?.querySelector?.('input[name="pzlSearch"]');
    if (box) {
      box.addEventListener("input", () => {
        this.search = box.value;
        const pos = box.selectionStart;
        this.render().then?.(() => {
          const again = this.element?.querySelector?.('input[name="pzlSearch"]');
          again?.focus(); again?.setSelectionRange?.(pos, pos);
        });
      });
    }
    for (const card of this.element?.querySelectorAll?.(".pzl-card") ?? []) {
      card.addEventListener("dblclick", () => { const def = Puzzles.definition(card.dataset.def); if (def) WodPuzzleEditor.open(def, Puzzles.defSecrets(def.id)); });
    }
  }

  // ---------------------------------------------------------------------------------------

  #selected() {
    const def = this.chosen && Puzzles.definition(this.chosen);
    if (!def) ui.notifications?.info?.(t("SelectFirst"));
    return def || null;
  }

  static async #onAdd() { WodPuzzleEditor.open(blankPuzzle((k) => t(k)), {}); }

  static async #onEdit() {
    const def = this.#selected();
    if (def) WodPuzzleEditor.open(def, Puzzles.defSecrets(def.id));
  }

  static async #onDuplicate() {
    const def = this.#selected();
    if (!def) return;
    const res = await Puzzles.duplicateDefinition(def.id);
    if (res?.def) this.chosen = res.def.id;
    this.render();
  }

  static async #onRemove() {
    const def = this.#selected();
    if (!def) return;
    const ok = await foundry.applications.api.DialogV2?.confirm?.({ window: { title: t("Remove") }, content: `<p>${t("ConfirmDelete", { name: def.name })}</p>` });
    if (!ok) return;
    await Puzzles.deleteDefinition(def.id);
    this.chosen = null;
    this.render();
  }

  static async #onExport() {
    const def = this.#selected();
    const data = def && Puzzles.exportDefinition(def.id);
    if (!data) return;
    const name = `${String(data.definition.name).slugify?.() ?? "puzzle"}.json`;
    const save = foundry.utils?.saveDataToFile ?? globalThis.saveDataToFile;
    save?.(JSON.stringify(data, null, 2), "application/json", name);
  }

  static async #onImport() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const res = await Puzzles.importDefinition(JSON.parse(await file.text()));
        if (res?.error) ui.notifications?.warn?.(t(res.error));
        else { ui.notifications?.info?.(t("Imported", { name: res.def.name })); this.chosen = res.def.id; }
      } catch { ui.notifications?.warn?.(t("BadImport")); }
      this.render();
    });
    input.click();
  }

  static #onChoose(event, target) {
    const id = target.closest("[data-def]")?.dataset.def;
    this.chosen = this.chosen === id ? null : id;
    this.render();
  }

  static #onTogglePlayer(event, target) {
    const uid = target.dataset.user;
    if (this.audience.has(uid)) this.audience.delete(uid); else this.audience.add(uid);
    this.render();
  }

  static #onAllPlayers() {
    const ids = players().map((u) => u.id);
    this.audience = this.audience.size === ids.length ? new Set() : new Set(ids);
    this.render();
  }

  static async #onStart() {
    const def = this.#selected();
    if (!def) return;
    if (!this.audience.size) { ui.notifications?.warn?.(t("NoPlayersChosen")); return; }
    const res = await Puzzles.start(def.id, [...this.audience]);
    if (res?.error) { ui.notifications?.warn?.(t(res.error)); return; }
    WodPuzzleWindow.open(res.run.id);
    this.render();
  }

  static #onOpenRun(event, target) { WodPuzzleWindow.open(target.dataset.run); }

  static async #onCloseRun(event, target) {
    await Puzzles.close(target.dataset.run);
    this.render();
  }

  async close(options) {
    WodPuzzleLibrary.#instance = null;
    return super.close(options);
  }
}
