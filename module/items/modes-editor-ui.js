/**
 * Modes & features editor — DOM side (STORY-13.10). The template is
 * templates/items/modes-editor.hbs; every control carries `data-me-op`. This turns a click /
 * change into an edit object for `applyEdit` (modes-editor.js) and hands it to the host
 * (character sheet or library window), which decides where it goes: item update, player draft,
 * or library draft.
 */
import { editorView } from "./modes-editor.js";

export const MODES_EDITOR_TEMPLATE = "systems/wodsystem/templates/items/modes-editor.hbs";

/** The edit an editor control stands for. */
export function editFromElement(el) {
  const d = el.dataset;
  const edit = { op: d.meOp };
  if (d.modeId) edit.modeId = d.modeId;
  if (d.featureId) edit.featureId = d.featureId;
  if (d.index !== undefined) edit.index = Number(d.index);
  if (d.key) edit.key = d.key;
  if (d.field) edit.field = d.field;
  if (d.step !== undefined) edit.step = Number(d.step);
  if (d.list) edit.list = d.list;
  if (d.tag) edit.tag = d.tag;
  if (el.type === "checkbox") edit.value = el.checked === true;
  else if ("value" in el && el.tagName !== "BUTTON") edit.value = el.value;
  else if (d.value !== undefined) edit.value = d.value; // a button that sets a value (clear → "")
  return edit;
}

/**
 * Listen for editor controls under `root` (delegated, so re-renders need no re-binding — bind
 * once per root element).
 * @param {HTMLElement} root
 * @param {(itemId: string, edit: Object, el: HTMLElement) => void} onEdit
 */
export function bindModesEditor(root, onEdit) {
  if (!root || root.dataset?.wodMeBound) return;
  root.dataset.wodMeBound = "1";
  const handle = (ev, wanted) => {
    const el = ev.target?.closest?.("[data-me-op]");
    if (!el || !root.contains(el)) return;
    const isButton = el.tagName === "BUTTON";
    if (wanted === "click" ? !isButton : isButton) return;
    ev.preventDefault();
    ev.stopPropagation();
    const itemId = el.closest(".wod-modes-editor")?.dataset?.itemId ?? "";
    onEdit(itemId, editFromElement(el), el);
  };
  root.addEventListener("click", (ev) => handle(ev, "click"));
  root.addEventListener("change", (ev) => handle(ev, "change"));
}

/** The statuses an item can cause (the status-effect registry), sorted by name. */
export function statusChoices() {
  const asList = (v) => (Array.isArray(v) ? v : v && typeof v === "object" ? Object.values(v) : []);
  let all = asList(game.wod?.coreEffectsManager?.getAllCoreEffects?.());
  if (!all.length) all = asList(game.wod?.statusEffectManager?.getAllEffectTemplates?.());
  return all
    .filter(e => e?.id && e.role !== "consumable")
    .map(e => ({ id: String(e.id), name: String(e.name ?? e.id) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The editor's template data for an item (system data with any draft laid over it). */
export function editorContext(itemId, system, opts = {}) {
  return { itemId, ...editorView(system, { statuses: statusChoices(), ...opts }) };
}
