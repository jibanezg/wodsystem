/**
 * Puzzle window (STORY-15.2, PROP-012): the board on a player's screen, and the GM's control view
 * of the same board (looks, show / hide, per-player changes, requests, narration, see-as, reveal,
 * reset, close, log). One window per running puzzle per screen; it re-renders whenever the run
 * changes (world setting).
 */
import { Puzzles } from "./puzzles.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const t = (key, data) => {
  const full = `WODSYSTEM.Puzzle.${key}`;
  const out = data ? game.i18n?.format?.(full, data) : game.i18n?.localize?.(full);
  return out && out !== full ? out : key;
};
const loc = (key) => { const out = game.i18n?.localize?.(key); return out ?? key; };
const userName = (id) => game.users?.get?.(id)?.name ?? id;
const players = () => (game.users?.contents ?? [...(game.users ?? [])]).filter((u) => !u.isGM);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** CSS for one piece on the board (percent positions, look colour / glow). */
export function pieceStyle(p) {
  const parts = [`left:${p.x}%`, `top:${p.y}%`, `width:${p.w}%`, `height:${p.h}%`];
  if (p.color && p.type !== "text") parts.push(`--pz-color:${p.color}`);
  if (p.color && p.type === "text") parts.push(`color:${p.color}`);
  return parts.join(";");
}

/** A log line in plain words, for the GM. */
export function logLine(entry, pieces) {
  const name = (id) => pieces.find((p) => p.id === id)?.name || id;
  const who = entry.userId ? userName(entry.userId) : "GM";
  switch (entry.type) {
    case "click": return t("LogEntry.Click", { who, piece: name(entry.pieceId) });
    case "submit": return t("LogEntry.Submit", { who, piece: name(entry.pieceId), value: entry.value ?? "" });
    case "check": return t("LogEntry.Check", { piece: name(entry.pieceId), result: t(`LogEntry.Result.${entry.result}`) });
    case "approved": return t("LogEntry.Approved", { who, piece: name(entry.pieceId) });
    case "rejected": return t("LogEntry.Rejected", { who, piece: name(entry.pieceId) });
    case "revealed": return t("LogEntry.Revealed");
    case "gm-action": return t("LogEntry.GmAction", { action: entry.action });
    default: return entry.type;
  }
}

export class WodPuzzleWindow extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    classes: ["wod", "wod-puzzle", "wod-puzzle-window"],
    window: { title: "WODSYSTEM.Puzzle.WindowTitle", icon: "fa-solid fa-puzzle-piece", resizable: true },
    position: { width: 860, height: "auto" },
    actions: {
      piece: WodPuzzleWindow.#onPiece,
      submitCode: WodPuzzleWindow.#onSubmitCode,
      approve: WodPuzzleWindow.#onApprove,
      reject: WodPuzzleWindow.#onReject,
      setLookAll: WodPuzzleWindow.#onSetLookAll,
      toggleHidden: WodPuzzleWindow.#onToggleHidden,
      togglePlayerHidden: WodPuzzleWindow.#onTogglePlayerHidden,
      toggleLockPiece: WodPuzzleWindow.#onToggleLockPiece,
      setText: WodPuzzleWindow.#onSetText,
      sendLine: WodPuzzleWindow.#onSendLine,
      sendFree: WodPuzzleWindow.#onSendFree,
      kindAction: WodPuzzleWindow.#onKindAction,
      toggleLock: WodPuzzleWindow.#onToggleLock,
      reveal: WodPuzzleWindow.#onReveal,
      reset: WodPuzzleWindow.#onReset,
      closeRun: WodPuzzleWindow.#onCloseRun,
      toggleAudience: WodPuzzleWindow.#onToggleAudience,
    },
  };

  static PARTS = {
    body: { template: "systems/wodsystem/templates/apps/puzzle-window.hbs", scrollable: [".pz-inspector"] },
  };

  /** runId → window on this screen */
  static #windows = new Map();
  /** runs this screen has already popped open once (players can close and re-open by hand) */
  static #seen = new Set();

  static open(runId) {
    let app = WodPuzzleWindow.#windows.get(runId);
    if (!app) {
      app = new WodPuzzleWindow({ id: `wod-puzzle-${runId}`, position: { width: game.user?.isGM ? 1080 : 860, height: "auto" } }, runId);
      WodPuzzleWindow.#windows.set(runId, app);
    }
    WodPuzzleWindow.#seen.add(runId);
    app.render(true);
    return app;
  }

  static windows() { return WodPuzzleWindow.#windows; }

  /**
   * Bring this screen in line with the runs: new runs for me pop open (once), changed runs
   * re-render, closed / removed runs close.
   */
  static sync({ openAll = false } = {}) {
    const mine = Puzzles.openRunsForMe();
    const ids = new Set(mine.map((r) => r.id));
    for (const [id, app] of WodPuzzleWindow.#windows) {
      if (!ids.has(id)) app.close();
      else if (app.rendered) app.render();
    }
    if (game.user?.isGM && !openAll) return; // the GM opens control views from the library
    for (const r of mine) {
      if (!WodPuzzleWindow.#windows.has(r.id) && (openAll || !WodPuzzleWindow.#seen.has(r.id))) WodPuzzleWindow.open(r.id);
    }
  }

  constructor(options, runId) {
    super(options);
    this.runId = runId;
    this.selected = null; // GM: selected piece id
    this.seeAs = null;    // GM: preview a player's view
    this.drafts = {};     // code entry text typed but not sent
  }

  get title() {
    const run = Puzzles.run(this.runId);
    return run?.name ?? t("WindowTitle");
  }

  async _prepareContext() {
    const view = Puzzles.view(this.runId, { seeAs: this.seeAs });
    if (!view) return { missing: true };
    const W = view.board?.width ?? 800;
    const H = view.board?.height ?? 500;
    const boardStyle = [
      `aspect-ratio:${W} / ${H}`,
      view.board?.color ? `background-color:${view.board.color}` : "",
      view.board?.img ? `background-image:url('${view.board.img}')` : "",
    ].filter(Boolean).join(";");

    const narration = view.narration;
    const pieces = view.pieces.map((p) => ({
      ...p,
      style: pieceStyle(p),
      isPicture: p.type === "picture",
      isText: p.type === "text",
      isButton: p.type === "button",
      isCode: p.type === "code",
      isNarration: p.type === "narration",
      draft: this.drafts[p.id] ?? p.value ?? "",
      selected: view.isGM && this.selected === p.id,
      hiddenForPlayers: !!p.gm?.hidden,
      mark: p.gm?.mark ? t(`Mark.${p.gm.mark}`) : "",
      narration,
    }));

    const ctx = {
      view,
      isGM: view.isGM,
      gmScreen: !!game.user?.isGM,
      boardStyle,
      pieces,
      narration,
      closed: view.status !== "open",
      outcome: view.outcome ? t(`Outcome.${view.outcome}`) : "",
      waitingText: t("Waiting"),
      seeAsName: view.seeAs ? t("SeeAsBanner", { name: userName(view.seeAs) }) : "",
    };
    if (!game.user?.isGM) return ctx;

    // --- GM control panel ---
    const run = Puzzles.run(this.runId);
    const full = Puzzles.view(this.runId); // the GM's own view (see-as only changes the board)
    const audience = full.audience ?? [];
    ctx.seeAsOptions = [{ id: "", name: t("SeeAsGm"), selected: !this.seeAs }, ...audience.map((id) => ({ id, name: userName(id), selected: this.seeAs === id }))];
    ctx.requests = (full.requests ?? []).map((r) => ({
      id: r.id,
      who: userName(r.userId),
      piece: run.pieces.find((p) => p.id === r.pieceId)?.name || r.pieceId,
      value: r.input?.value ?? "",
      final: r.final,
    }));
    ctx.lines = full.lines ?? [];
    ctx.kindActions = (full.kindActions ?? []).map((a) => ({ ...a, label: loc(a.label) }));
    ctx.kindStatus = full.kindStatus ? t(`Status.${full.kindStatus}`) : "";
    ctx.locked = full.locked;
    ctx.revealed = full.revealed;
    ctx.log = (full.log ?? []).slice(-15).reverse().map((e) => logLine(e, run.pieces));
    ctx.audienceList = players().map((u) => ({ id: u.id, name: u.name, checked: audience.includes(u.id), active: !!u.active }));
    ctx.targets = [{ id: "", name: t("ToEveryone") }, ...audience.map((id) => ({ id, name: userName(id) }))];
    const sel = full.pieces.find((p) => p.id === this.selected);
    if (sel) {
      ctx.sel = {
        id: sel.id,
        name: sel.name || sel.id,
        type: t(`Type.${sel.type}`),
        isText: sel.type === "text" || sel.type === "button",
        text: run.pieces.find((p) => p.id === sel.id)?.text ?? "",
        hidden: sel.gm.hidden,
        locked: sel.gm.locked,
        solution: sel.gm.solution,
        answer: sel.gm.answer,
        looks: sel.gm.looks.map((l) => ({ ...l, current: l.id === sel.lookId })),
        hasLooks: sel.gm.looks.length > 0,
        perPlayer: audience.map((uid) => {
          const visible = Puzzles.model.isVisibleTo(run.pieces.find((p) => p.id === sel.id), { id: uid, isGM: false });
          const own = sel.gm.playerLooks?.[uid] ?? "";
          return {
            id: uid,
            name: userName(uid),
            visible,
            looks: [{ id: "", name: t("SameAsAll"), current: !own }, ...sel.gm.looks.map((l) => ({ ...l, current: l.id === own }))],
          };
        }),
      };
    }
    return ctx;
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const root = this.element;
    if (!root?.querySelectorAll) return;
    for (const input of root.querySelectorAll("input[data-code]")) {
      input.addEventListener("input", () => { this.drafts[input.dataset.code] = input.value; });
      input.addEventListener("keydown", (e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        WodPuzzleWindow.#sendCode(this, input.dataset.code);
      });
    }
    root.querySelector("select[data-see-as]")?.addEventListener("change", (e) => { this.seeAs = e.target.value || null; this.render(); });
    for (const sel of root.querySelectorAll("select[data-player-look]")) {
      sel.addEventListener("change", () => Puzzles.setLook(this.runId, this.selected, sel.value || null, { userId: sel.dataset.playerLook }));
    }
    const box = root.querySelector(".pz-narration-lines");
    if (box) box.scrollTop = box.scrollHeight;
  }

  async close(options) {
    WodPuzzleWindow.#windows.delete(this.runId);
    return super.close(options);
  }

  // ------------------------------------------------------------------------------------------
  // Actions
  // ------------------------------------------------------------------------------------------

  static async #onPiece(event, target) {
    const id = target.closest("[data-piece-id]")?.dataset.pieceId;
    if (!id) return;
    if (game.user?.isGM) { this.selected = this.selected === id ? null : id; this.render(); return; }
    if (!target.closest(".pz-piece")?.classList.contains("clickable")) return;
    await Puzzles.act(this.runId, id, "click");
  }

  static async #sendCode(app, id) {
    const value = app.drafts[id] ?? app.element?.querySelector?.(`input[data-code="${id}"]`)?.value ?? "";
    if (game.user?.isGM) return;
    await Puzzles.act(app.runId, id, "submit", value);
  }

  static async #onSubmitCode(event, target) {
    const id = target.closest("[data-piece-id]")?.dataset.pieceId;
    if (id) await WodPuzzleWindow.#sendCode(this, id);
  }

  static async #onApprove(event, target) { await Puzzles.approve(this.runId, target.dataset.request); }
  static async #onReject(event, target) { await Puzzles.reject(this.runId, target.dataset.request); }
  static async #onSetLookAll(event, target) { await Puzzles.setLook(this.runId, this.selected, target.dataset.look); }

  static async #onToggleHidden() {
    const v = Puzzles.view(this.runId)?.pieces.find((p) => p.id === this.selected);
    if (v) await Puzzles.setHidden(this.runId, this.selected, !v.gm.hidden);
  }

  static async #onTogglePlayerHidden(event, target) {
    const uid = target.dataset.user;
    const run = Puzzles.run(this.runId);
    const piece = run?.pieces.find((p) => p.id === this.selected);
    if (!piece) return;
    const visible = Puzzles.model.isVisibleTo(piece, { id: uid, isGM: false });
    await Puzzles.setHidden(this.runId, this.selected, visible, { userId: uid });
  }

  static async #onToggleLockPiece() {
    const v = Puzzles.view(this.runId)?.pieces.find((p) => p.id === this.selected);
    if (v) await Puzzles.setPieceLocked(this.runId, this.selected, !v.gm.locked);
  }

  static async #onSetText() {
    const input = this.element?.querySelector?.('[name="pzText"]');
    if (input) await Puzzles.setPieceText(this.runId, this.selected, input.value);
  }

  static async #onSendLine(event, target) {
    const line = Puzzles.run(this.runId)?.lines.find((l) => l.id === target.dataset.line);
    const to = this.element?.querySelector?.('[name="pzTo"]')?.value;
    if (line) await Puzzles.narrate(this.runId, line.text, to ? [to] : null);
  }

  static async #onSendFree() {
    const box = this.element?.querySelector?.('[name="pzFree"]');
    const to = this.element?.querySelector?.('[name="pzTo"]')?.value;
    if (!box?.value?.trim()) return;
    await Puzzles.narrate(this.runId, box.value, to ? [to] : null);
    box.value = "";
  }

  static async #onKindAction(event, target) {
    const name = target.dataset.kindAction;
    const def = Puzzles.view(this.runId)?.kindActions?.find((a) => a.name === name);
    if (def?.danger) {
      const ok = await foundry.applications.api.DialogV2?.confirm?.({ window: { title: loc(def.label) }, content: `<p>${esc(t("ConfirmDanger"))}</p>` });
      if (!ok) return;
    }
    await Puzzles.kindAction(this.runId, name);
  }

  static async #onToggleLock() { await Puzzles.setLocked(this.runId, !Puzzles.run(this.runId)?.locked); }
  static async #onReveal() { await Puzzles.reveal(this.runId); }

  static async #onReset() {
    const ok = await foundry.applications.api.DialogV2?.confirm?.({ window: { title: t("Reset") }, content: `<p>${esc(t("ConfirmReset"))}</p>` });
    if (ok) await Puzzles.reset(this.runId);
  }

  static async #onCloseRun() {
    const ok = await foundry.applications.api.DialogV2?.confirm?.({ window: { title: t("CloseForAll") }, content: `<p>${esc(t("ConfirmClose"))}</p>` });
    if (ok) await Puzzles.close(this.runId);
  }

  static async #onToggleAudience(event, target) {
    const run = Puzzles.run(this.runId);
    if (!run) return;
    const uid = target.dataset.user;
    const next = run.audience.includes(uid) ? run.audience.filter((x) => x !== uid) : [...run.audience, uid];
    await Puzzles.setAudience(this.runId, next);
  }
}
