/**
 * Puzzle editor (STORY-15.3, PROP-012) — GM only. Build a board: background, pieces (picture,
 * text, button, code entry, narration box) placed by dragging, their looks, who sees them, who can
 * click them, partial / final, automatic or GM-applied reaction, per-player looks, prepared
 * narration lines, the solution (kept on the GM's computer), and a kind's settings.
 */
import { Puzzles } from "./puzzles.js";
import { newPiece, newLook, normalizeDefinition, PIECE_TYPES, REACTIONS, makeId } from "./puzzle-model.js";
import { pieceStyle } from "./wod-puzzle-window.js";
import { montyHallPuzzle } from "./puzzle-templates.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const t = (key, data) => {
  const full = `WODSYSTEM.Puzzle.${key}`;
  const out = data ? game.i18n?.format?.(full, data) : game.i18n?.localize?.(full);
  return out && out !== full ? out : key;
};
const loc = (key) => game.i18n?.localize?.(key) ?? key;
const players = () => (game.users?.contents ?? [...(game.users ?? [])]).filter((u) => !u.isGM);
const clone = (v) => JSON.parse(JSON.stringify(v ?? null));
export const TYPE_ICONS = { picture: "fa-image", text: "fa-font", button: "fa-circle-dot", code: "fa-keyboard", narration: "fa-terminal" };

/** Set `value` at a dotted path inside `obj` (creates objects / array slots as needed). */
export function setPath(obj, path, value) {
  const keys = String(path).split(".");
  let o = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i];
    if (o[k] === undefined || o[k] === null || typeof o[k] !== "object") o[k] = /^\d+$/.test(keys[i + 1]) ? [] : {};
    o = o[k];
  }
  o[keys.at(-1)] = value;
  return obj;
}

/** Read an input's value with its type (checkbox → boolean, number → number). */
export function inputValue(el) {
  if (el.type === "checkbox") return !!el.checked;
  if (el.type === "number" || el.dataset?.type === "number") { const n = Number(el.value); return Number.isFinite(n) ? n : 0; }
  return el.value;
}

/**
 * Apply one form field to the editor's draft. Exported for tests.
 * @param {{def, secrets, selected}} state
 */
export function applyField(state, name, value) {
  const { def, secrets } = state;
  const piece = def.pieces.find((p) => p.id === state.selected) ?? null;
  const [head, ...rest] = String(name).split(".");
  const path = rest.join(".");
  switch (head) {
    case "def": setPath(def, path, value); break;
    case "kind": setPath(def.kindConfig ??= {}, path, value); break;
    case "piece": if (piece) setPath(piece, path, value); break;
    case "look": if (piece) setPath(piece.looks, path, value); break;
    case "line": setPath(def.lines, path, value); break;
    case "pieceUser": {
      // pieceUser.<users|clickUsers>.<userId> = checked
      if (!piece) break;
      const [list, uid] = rest;
      const set = new Set(piece[list] ?? []);
      if (value) set.add(uid); else set.delete(uid);
      piece[list] = [...set];
      break;
    }
    case "playerLook": {
      if (!piece) break;
      const uid = path;
      if (value) piece.playerLooks[uid] = value; else delete piece.playerLooks[uid];
      break;
    }
    case "secret": {
      if (path === "notes") secrets.notes = value;
      else if (path === "release") setPath(secrets, "kind.release", value || "random");
      else if (piece && path === "answer") { secrets.answers ??= {}; if (value) secrets.answers[piece.id] = value; else delete secrets.answers[piece.id]; }
      else if (piece && path === "solutionLook") { secrets.solutionLooks ??= {}; if (value) secrets.solutionLooks[piece.id] = value; else delete secrets.solutionLooks[piece.id]; }
      break;
    }
    default: return false;
  }
  return true;
}

/**
 * Choosing a kind with built-in rules on a board that doesn't have its pieces yet sets them up
 * (Monty Hall: three controls, Confirm, console, texts). Existing pieces stay.
 */
export function applyKindDefaults(state, tr = (k) => k) {
  const { def, secrets } = state;
  if (def.kind !== "monty-hall") return false;
  if (!validate(def).includes("MH.NeedThreeControls")) return false;
  const tpl = montyHallPuzzle(tr);
  def.pieces.push(...tpl.pieces);
  def.kindConfig = { ...tpl.kindConfig, ...(def.kindConfig ?? {}), controls: tpl.kindConfig.controls, confirm: tpl.kindConfig.confirm, texts: { ...tpl.kindConfig.texts, ...(def.kindConfig?.texts ?? {}) } };
  if (def.board.width === 800 && def.board.height === 500) { def.board.width = tpl.board.width; def.board.height = tpl.board.height; }
  secrets.kind = { release: "random", ...(secrets.kind ?? {}) };
  state.selected = tpl.pieces[0].id;
  return true;
}

/**
 * What a piece will do, in plain sentences, from its settings (shown live in the editor).
 * @param {object} piece
 * @param {object} def        the puzzle (for kind roles)
 * @param {(id) => string} nameOf  user id → name
 * @param {(key, data?) => string} tr  translate a WODSYSTEM.Puzzle.Explain.* key
 */
export function describePiece(piece, def, nameOf = (id) => id, tr = (k) => k) {
  if (!piece) return [];
  const out = [];
  const names = (ids) => ids.map(nameOf).join(", ") || "—";
  const lookName = (id) => piece.looks.find((l) => l.id === id)?.name || "—";
  const kc = def?.kindConfig ?? {};
  const isMhControl = def?.kind === "monty-hall" && (kc.controls ?? []).includes(piece.id);
  const isMhConfirm = def?.kind === "monty-hall" && kc.confirm === piece.id;

  if (piece.visibleTo === "gm") out.push(tr("SeeGm"));
  else if (piece.visibleTo === "users") out.push(tr("SeeUsers", { names: names(piece.users) }));
  else out.push(tr("SeeAll"));
  if (piece.hidden && piece.visibleTo !== "gm") out.push(tr("StartsHidden"));
  const own = Object.keys(piece.playerLooks ?? {}).length;
  if (own) out.push(tr("OwnLooks", { n: own }));

  if (isMhControl) { out.push(tr("MhControl")); return out; }
  if (isMhConfirm) { out.push(tr(kc.rule === "classic" ? "MhConfirm" : "MhConfirmSwitch")); return out; }
  if (piece.type === "narration") { out.push(tr("Narration")); return out; }
  if (piece.clickable === "none" || piece.type === "text") { out.push(tr("NoClick")); return out; }

  out.push(piece.clickable === "users" ? tr("ClickUsers", { names: names(piece.clickUsers) }) : tr("ClickAll"));
  const a = piece.action ?? {};
  if (a.mode === "final") out.push(tr("Final"));
  else if (a.auto === false) out.push(tr("GmApplies"));
  else out.push(tr("Instant"));
  switch (a.reaction) {
    case "cycle": out.push(piece.looks.length > 1 ? tr("Cycle", { looks: piece.looks.map((l) => l.name || "—").join(" → ") }) : tr("CycleNoLooks")); break;
    case "set": out.push(tr("Set", { look: lookName(a.setLook) })); break;
    case "check": out.push(tr("Check", { right: lookName(a.correctLook), wrong: lookName(a.wrongLook) })); break;
    default: out.push(tr("Nothing"));
  }
  return out;
}

/** Problems that would stop a puzzle from running as built. */
export function validate(def) {
  const issues = [];
  if (def.kind === "monty-hall") {
    const c = def.kindConfig?.controls ?? [];
    const ids = new Set(def.pieces.map((p) => p.id));
    if (c.length !== 3 || new Set(c).size !== 3 || !c.every((id) => ids.has(id))) issues.push("MH.NeedThreeControls");
    if (!ids.has(def.kindConfig?.confirm) || c.includes(def.kindConfig?.confirm)) issues.push("MH.NeedConfirm");
    for (const id of c) {
      const p = def.pieces.find((x) => x.id === id);
      const looks = new Set((p?.looks ?? []).map((l) => l.id));
      if (p && !["unlit", "selected", "withdrawn"].every((l) => looks.has(l))) { issues.push("MH.NeedLooks"); break; }
    }
  }
  // A piece lying on top of a clickable one (later in the list = drawn above it).
  const clickable = (p) => p.clickable !== "none" && ["button", "picture", "code"].includes(p.type);
  const overlap = (a, b) => {
    const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return w > 0 && h > 0 ? (w * h) / Math.max(1, b.w * b.h) : 0;
  };
  def.pieces.forEach((top, i) => {
    for (const under of def.pieces.slice(0, i)) {
      if (clickable(under) && !clickable(top) && overlap(top, under) > 0.25) {
        issues.push({ key: "Covers", data: { top: top.name || top.id, under: under.name || under.id } });
      }
    }
  });
  return issues;
}

const issueText = (k) => (typeof k === "string" ? t(k) : t(k.key, k.data));

export class WodPuzzleEditor extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    classes: ["wod", "wod-puzzle", "wod-puzzle-editor"],
    window: { title: "WODSYSTEM.Puzzle.EditorTitle", icon: "fa-solid fa-pen-ruler", resizable: true },
    position: { width: 1180, height: 800 },
    actions: {
      addPiece: WodPuzzleEditor.#onAddPiece,
      selectPiece: WodPuzzleEditor.#onSelectPiece,
      deletePiece: WodPuzzleEditor.#onDeletePiece,
      raisePiece: WodPuzzleEditor.#onRaisePiece,
      lowerPiece: WodPuzzleEditor.#onLowerPiece,
      copyPiece: WodPuzzleEditor.#onCopyPiece,
      addLook: WodPuzzleEditor.#onAddLook,
      deleteLook: WodPuzzleEditor.#onDeleteLook,
      pickImage: WodPuzzleEditor.#onPickImage,
      addLine: WodPuzzleEditor.#onAddLine,
      deleteLine: WodPuzzleEditor.#onDeleteLine,
      save: WodPuzzleEditor.#onSave,
      cancel: WodPuzzleEditor.#onCancel,
    },
  };

  static PARTS = {
    body: { template: "systems/wodsystem/templates/apps/puzzle-editor.hbs", scrollable: [".pze-inspector", ".pze-canvas"] },
  };

  static #open = new Map();

  static open(def, secrets = {}) {
    const d = normalizeDefinition(def);
    let app = WodPuzzleEditor.#open.get(d.id);
    if (!app) {
      app = new WodPuzzleEditor({ id: `wod-puzzle-editor-${d.id}` }, d, secrets);
      WodPuzzleEditor.#open.set(d.id, app);
    }
    app.render(true);
    return app;
  }

  constructor(options, def, secrets) {
    super(options);
    this.def = clone(def);
    this.secrets = clone(secrets) ?? {};
    this.selected = this.def.pieces[0]?.id ?? null;
  }

  get title() { return `${t("EditorTitle")}: ${this.def?.name ?? ""}`; }

  get state() { return { def: this.def, secrets: this.secrets, selected: this.selected }; }

  async _prepareContext() {
    const def = this.def;
    const W = def.board.width, H = def.board.height;
    const boardStyle = [`aspect-ratio:${W} / ${H}`, def.board.color ? `background-color:${def.board.color}` : "", def.board.img ? `background-image:url('${def.board.img}')` : ""].filter(Boolean).join(";");
    const piece = def.pieces.find((p) => p.id === this.selected) ?? null;
    const lookOptions = (p, cur) => [{ id: "", name: "—", current: !cur }, ...(p?.looks ?? []).map((l) => ({ id: l.id, name: l.name || l.id, current: l.id === cur }))];
    const opt = (list, cur, prefix) => list.map((v) => ({ id: v, name: t(`${prefix}.${v}`), current: v === cur }));
    const ps = players();
    const buttons = def.pieces.filter((p) => p.type === "button");

    const ctx = {
      def,
      boardStyle,
      kinds: Puzzles.kindList().map((k) => ({ id: k.id, name: loc(k.label), current: k.id === def.kind })),
      types: PIECE_TYPES.map((ty) => ({ id: ty, name: t(`Type.${ty}`), icon: TYPE_ICONS[ty], help: t(`TypeHelp.${ty}`) })),
      pieces: def.pieces.map((p) => {
        const look = p.looks.find((l) => l.id === p.look);
        return {
          id: p.id,
          type: p.type,
          label: p.name || t(`Type.${p.type}`),
          icon: TYPE_ICONS[p.type],
          style: pieceStyle({ ...p, color: look?.color ?? "" }),
          text: look?.label || p.text,
          img: look?.img || p.img,
          glow: !!look?.glow,
          colored: !!look?.color,
          selected: p.id === this.selected,
          hidden: p.hidden || p.visibleTo === "gm",
          isPicture: p.type === "picture", isText: p.type === "text", isButton: p.type === "button", isCode: p.type === "code", isNarration: p.type === "narration",
        };
      }),
      lines: def.lines,
      notes: this.secrets.notes ?? "",
      issues: validate(def).map(issueText),
      isMontyHall: def.kind === "monty-hall",
      guide: ["1", "2", "3", "4", "5", "6"].map((n) => t(`Guide.${n}`)),
    };

    if (ctx.isMontyHall) {
      const kc = def.kindConfig ?? {};
      const pick = (cur) => [{ id: "", name: "—", current: !cur }, ...buttons.map((b) => ({ id: b.id, name: b.name || b.id, current: b.id === cur }))];
      ctx.mh = {
        controls: [0, 1, 2].map((i) => ({ index: i, options: pick(kc.controls?.[i]) })),
        confirm: pick(kc.confirm),
        autoWithdraw: kc.autoWithdraw !== false,
        classic: kc.rule === "classic",
        rules: ["switchWins", "classic"].map((id) => ({ id, name: t(`MH.Rule.${id}`), current: (kc.rule === "classic" ? "classic" : "switchWins") === id })),
        release: [{ id: "random", name: t("MH.ReleaseRandom"), current: !kc.controls?.includes(this.secrets.kind?.release) },
          ...(kc.controls ?? []).map((id) => ({ id, name: def.pieces.find((p) => p.id === id)?.name || id, current: this.secrets.kind?.release === id }))],
        texts: ["selected", "withdrawn", "offer", "released", "purged", "reveal"].map((k) => ({ key: k, label: t(`MH.TextLabel.${k}`), value: kc.texts?.[k] ?? "" })),
      };
    }

    if (piece) {
      ctx.piece = {
        ...piece,
        typeName: t(`Type.${piece.type}`),
        icon: TYPE_ICONS[piece.type],
        hasLooks: piece.looks.length > 0,
        canClick: piece.clickable !== "none",
        isCode: piece.type === "code",
        isNarration: piece.type === "narration",
        isText: piece.type === "text",
        visibleOptions: opt(["all", "gm", "users"], piece.visibleTo, "VisibleOpt"),
        clickOptions: opt(["none", "all", "users"], piece.clickable, "ClickOpt"),
        modeOptions: opt(["partial", "final"], piece.action.mode, "ModeOpt"),
        reactionOptions: opt(REACTIONS, piece.action.reaction, "ReactionOpt"),
        setLookOptions: lookOptions(piece, piece.action.setLook),
        correctOptions: lookOptions(piece, piece.action.correctLook),
        wrongOptions: lookOptions(piece, piece.action.wrongLook),
        startLookOptions: lookOptions(piece, piece.look),
        isSet: piece.action.reaction === "set",
        isCheck: piece.action.reaction === "check",
        showUsers: piece.visibleTo === "users",
        showClickUsers: piece.clickable === "users",
        users: ps.map((u) => ({ id: u.id, name: u.name, checked: piece.users.includes(u.id) })),
        clickUsers: ps.map((u) => ({ id: u.id, name: u.name, checked: piece.clickUsers.includes(u.id) })),
        playerLooks: ps.map((u) => ({ id: u.id, name: u.name, options: lookOptions(piece, piece.playerLooks?.[u.id]) })),
        looks: piece.looks.map((l, i) => ({ ...l, index: i })),
        solutionOptions: lookOptions(piece, this.secrets.solutionLooks?.[piece.id]),
        answer: this.secrets.answers?.[piece.id] ?? "",
        summary: describePiece(piece, def, (id) => game.users?.get?.(id)?.name ?? id, (k, d) => t(`Explain.${k}`, d)),
        typeHelp: t(`TypeHelp.${piece.type}`),
      };
    }
    return ctx;
  }

  /** One change listener for the whole window (the root element survives re-renders). */
  _onFirstRender(context, options) {
    super._onFirstRender?.(context, options);
    this.element?.addEventListener?.("change", (e) => {
      const el = e.target;
      if (!el?.name || !applyField(this.state, el.name, inputValue(el))) return;
      if (el.name === "def.kind") {
        const st = this.state;
        if (applyKindDefaults(st, (k) => t(k))) this.selected = st.selected;
      }
      if (!el.name.startsWith("line.") && el.name !== "def.name" && el.name !== "def.notes") this.render();
    });
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const root = this.element;
    if (root?.querySelectorAll) this.#wireDrag(root);
  }

  /** Drag pieces on the preview to move them; drag the corner to resize. */
  #wireDrag(root) {
    const board = root.querySelector(".pze-board");
    if (!board) return;
    for (const el of board.querySelectorAll(".pz-piece")) {
      el.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        const id = el.dataset.pieceId;
        const piece = this.def.pieces.find((p) => p.id === id);
        if (!piece) return;
        e.preventDefault();
        const resize = e.target.classList?.contains("pze-resize");
        const rect = board.getBoundingClientRect();
        const start = { x: e.clientX, y: e.clientY, px: piece.x, py: piece.y, pw: piece.w, ph: piece.h };
        let moved = false;
        const move = (ev) => {
          const dx = ((ev.clientX - start.x) / rect.width) * 100;
          const dy = ((ev.clientY - start.y) / rect.height) * 100;
          if (Math.abs(dx) + Math.abs(dy) > 0.3) moved = true;
          if (resize) {
            piece.w = Math.round(Math.max(1, Math.min(100 - piece.x, start.pw + dx)) * 10) / 10;
            piece.h = Math.round(Math.max(1, Math.min(100 - piece.y, start.ph + dy)) * 10) / 10;
            el.style.width = `${piece.w}%`; el.style.height = `${piece.h}%`;
          } else {
            piece.x = Math.round(Math.max(0, Math.min(100 - piece.w, start.px + dx)) * 10) / 10;
            piece.y = Math.round(Math.max(0, Math.min(100 - piece.h, start.py + dy)) * 10) / 10;
            el.style.left = `${piece.x}%`; el.style.top = `${piece.y}%`;
          }
        };
        const up = () => {
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
          this.selected = id;
          if (moved || this.selected === id) this.render();
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
      });
    }
  }

  async close(options) {
    WodPuzzleEditor.#open.delete(this.def?.id);
    return super.close(options);
  }

  // ------------------------------------------------------------------------------------------

  #piece() { return this.def.pieces.find((p) => p.id === this.selected) ?? null; }

  static #onAddPiece(event, target) {
    const p = newPiece(target.dataset.type, { name: `${t(`Type.${target.dataset.type}`)} ${this.def.pieces.length + 1}` });
    this.def.pieces.push(p);
    this.selected = p.id;
    this.render();
  }

  static #onSelectPiece(event, target) {
    this.selected = target.closest("[data-piece-id]")?.dataset.pieceId ?? null;
    this.render();
  }

  static #onDeletePiece() {
    const i = this.def.pieces.findIndex((p) => p.id === this.selected);
    if (i < 0) return;
    const [gone] = this.def.pieces.splice(i, 1);
    delete this.secrets.answers?.[gone.id];
    delete this.secrets.solutionLooks?.[gone.id];
    this.selected = this.def.pieces[Math.max(0, i - 1)]?.id ?? null;
    this.render();
  }

  static #move(app, delta) {
    const list = app.def.pieces;
    const i = list.findIndex((p) => p.id === app.selected);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    app.render();
  }
  static #onRaisePiece() { WodPuzzleEditor.#move(this, 1); }
  static #onLowerPiece() { WodPuzzleEditor.#move(this, -1); }

  static #onCopyPiece() {
    const p = this.#piece();
    if (!p) return;
    const copy = clone(p);
    copy.id = makeId("p");
    copy.name = `${p.name} (2)`;
    copy.x = Math.min(100 - copy.w, copy.x + 3);
    copy.y = Math.min(100 - copy.h, copy.y + 3);
    copy.looks = copy.looks.map((l) => ({ ...l }));
    this.def.pieces.push(copy);
    this.selected = copy.id;
    this.render();
  }

  static #onAddLook() {
    const p = this.#piece();
    if (!p) return;
    const l = newLook({ name: `${t("Look")} ${p.looks.length + 1}` });
    p.looks.push(l);
    if (!p.look) p.look = l.id;
    this.render();
  }

  static #onDeleteLook(event, target) {
    const p = this.#piece();
    const i = Number(target.dataset.index);
    if (!p || !Number.isInteger(i)) return;
    const [gone] = p.looks.splice(i, 1);
    if (p.look === gone?.id) p.look = p.looks[0]?.id ?? null;
    for (const [uid, lid] of Object.entries(p.playerLooks)) if (lid === gone?.id) delete p.playerLooks[uid];
    this.render();
  }

  static #onPickImage(event, target) {
    const FP = foundry.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
    if (!FP) return;
    const field = target.dataset.field;
    new FP({
      type: "image",
      callback: (path) => { applyField(this.state, field, path); this.render(); },
    }).render(true);
  }

  static #onAddLine() {
    this.def.lines.push({ id: makeId("n"), label: "", text: "", onStart: false });
    this.render();
  }

  static #onDeleteLine(event, target) {
    this.def.lines.splice(Number(target.dataset.index), 1);
    this.render();
  }

  static async #onSave() {
    // pick up a field still focused (change fires on blur)
    const active = this.element?.querySelector?.(":focus");
    if (active?.name) applyField(this.state, active.name, inputValue(active));
    const issues = validate(this.def);
    if (issues.length) ui.notifications?.warn?.(issues.map(issueText).join(" "));
    const res = await Puzzles.saveDefinition(this.def, this.secrets);
    if (res?.error) { ui.notifications?.warn?.(t(res.error)); return; }
    ui.notifications?.info?.(t("Saved", { name: res.def.name }));
    this.def = clone(res.def);
    this.render();
  }

  static #onCancel() { this.close(); }
}
