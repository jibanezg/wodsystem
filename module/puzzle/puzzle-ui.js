/**
 * Puzzle Table wiring (STORY-15.2 / 15.3): the toolbar button, windows following the runs,
 * re-opening on reload.
 */
import { Puzzles } from "./puzzles.js";
import { MontyHallKind } from "./kinds/monty-hall.js";
import { WodPuzzleWindow } from "./wod-puzzle-window.js";
import { WodPuzzleLibrary } from "./wod-puzzle-library.js";
import { WodPuzzleEditor } from "./wod-puzzle-editor.js";

const t = (key) => {
  const full = `WODSYSTEM.Puzzle.${key}`;
  const out = game.i18n?.localize?.(full);
  return out && out !== full ? out : key;
};

/** The toolbar button: the GM gets the library, a player re-opens their puzzle(s). */
export function onToolbarButton() {
  if (game.user?.isGM) return WodPuzzleLibrary.open();
  const mine = Puzzles.openRunsForMe();
  if (!mine.length) { ui.notifications?.info?.(t("NoneOpen")); return null; }
  for (const r of mine) WodPuzzleWindow.open(r.id);
  return mine.length;
}

/** The puzzle stylesheet, injected so a browser reload is enough (no system.json change). */
function injectStyles() {
  const doc = globalThis.document;
  if (!doc?.head || doc.querySelector?.('link[data-wod-puzzle]')) return;
  const link = doc.createElement("link");
  link.rel = "stylesheet";
  link.href = "systems/wodsystem/styles/puzzle.css";
  link.dataset.wodPuzzle = "1";
  doc.head.appendChild(link);
}

export function registerPuzzleTable() {
  injectStyles();
  Puzzles.registerKind(MontyHallKind);
  Puzzles.registerHooks();
  Object.assign(Puzzles, { Window: WodPuzzleWindow, Library: WodPuzzleLibrary, Editor: WodPuzzleEditor, openLibrary: () => WodPuzzleLibrary.open() });

  Puzzles.onChange((what) => {
    if (what === "runs") WodPuzzleWindow.sync();
    const lib = WodPuzzleLibrary.instance();
    if (lib?.rendered) lib.render();
  });

  Hooks.once("ready", () => WodPuzzleWindow.sync({ openAll: true }));

  Hooks.on("getSceneControlButtons", (controls) => {
    const tokens = controls?.tokens;
    if (!tokens?.tools || tokens.tools["wod-puzzles"]) return;
    tokens.tools["wod-puzzles"] = {
      name: "wod-puzzles",
      title: game.user?.isGM ? "WODSYSTEM.Puzzle.ToolGm" : "WODSYSTEM.Puzzle.ToolPlayer",
      icon: "fa-solid fa-puzzle-piece",
      order: 53,
      visible: true,
      button: true,
      onChange: () => onToolbarButton(),
    };
  });
}
