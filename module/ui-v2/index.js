/**
 * ui-v2 — Public surface for the v2 UI overhaul (Epic 12 / STORY-12.3).
 *
 * This module is dynamically imported from wodsystem.js init hook ONLY when
 * `WodSettings.useNewUI === true`. When the flag is off, none of these imports
 * happen and the legacy UI is unaffected.
 *
 * Subsequent stories (12-4 onward) extend this surface by exporting their
 * sheet/dialog/palette classes from here.
 */

export { WodComponent, makeMockNode } from "./wod-component.js";
export { WodDotTracker } from "./components/dot-tracker.js";
export { WodPopoverButton } from "./components/popover-button.js";
export { WodStatRow } from "./components/stat-row.js";
export { WodSectionHeader } from "./components/section-header.js";
export {
  WodModalShellBase,
  composeModalShell,
  shapeModalData,
  resolveTheme,
  MODAL_SHELL_TEMPLATE,
} from "./components/modal-shell.js";

// Sheets (Story 12-4 onward)
export {
  WodMortalSheetV2,
  composeMortalSheetV2,
  shapeContext as shapeMortalContext,
  shapeIdentity as shapeMortalIdentity,
  shapeTraits as shapeMortalTraits,
  shapePowerEquipment as shapeMortalPowerEquipment,
  resolveActiveTab as resolveMortalActiveTab,
  MORTAL_SHEET_TEMPLATE,
} from "./sheets/mortal-sheet.js";
export { preserveScroll, captureScrollPositions, restoreScrollPositions } from "./sheets/scroll-preserve.js";

/**
 * Inject v2 stylesheets at <head> level.
 * Mirrors the useLegacyStylesheets pattern in wodsystem.js — the link tags
 * stay on the page until the user toggles the flag off and refreshes.
 */
export function injectV2Stylesheets() {
  // Tokens + themes loaded via system.json (always-load, even when useNewUI=false)
  // so legacy CSS can consume `--wod-*` tokens during the gradual restyle (Story 12-4b).
  // Only sheet-specific v2 stylesheets are dynamically injected — and right now the v2
  // sheet itself isn't registered, so this list is empty. Future v2-only experiments
  // (e.g. component playgrounds) would inject their CSS here.
  const V2_FILES = [];

  for (const file of V2_FILES) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = `systems/wodsystem/styles/v2/${file}`;
    link.dataset.wodV2 = "1";
    document.head.appendChild(link);
  }
}

/**
 * Pre-load Handlebars partials so Foundry caches them before any v2 sheet renders.
 * Called from wodsystem.js init hook when useNewUI === true.
 */
export async function loadV2Partials() {
  const PARTIALS = [
    "systems/wodsystem/templates/v2/sheets/mortal-sheet.hbs",
    "systems/wodsystem/templates/v2/sheets/partials/mortal-identity.hbs",
    "systems/wodsystem/templates/v2/sheets/partials/mortal-traits.hbs",
    "systems/wodsystem/templates/v2/sheets/partials/mortal-power-equipment.hbs",
    "systems/wodsystem/templates/v2/components/dot-tracker.hbs",
    "systems/wodsystem/templates/v2/components/popover-button.hbs",
    "systems/wodsystem/templates/v2/components/stat-row.hbs",
    "systems/wodsystem/templates/v2/components/section-header.hbs",
    "systems/wodsystem/templates/v2/components/modal-shell.hbs",
  ];
  const loadFn = globalThis.loadTemplates
    ?? globalThis.foundry?.applications?.handlebars?.loadTemplates;
  if (typeof loadFn === "function") return await loadFn(PARTIALS);
}

/**
 * Sheet registration — INTENTIONALLY EMPTY (Epic 12 pivot 2026-04-27).
 *
 * Original Story 12-4 rebuilt the Mortal sheet under v2's design system with a
 * 3-tab progressive-disclosure layout. User feedback: the structural change was
 * too disruptive — players would have to relearn where every field lives, and
 * the rebuild dropped/reorganized too many sections.
 *
 * Pivot: keep the legacy sheet templates and JS exactly as they are. Apply the
 * v2 design tokens (`--wod-*` variables, per-creature themes) to the legacy CSS
 * files file by file. Visual refresh, NO structural changes. See Story 12-4b.
 *
 * The WodMortalSheetV2 class and its templates remain in the repo as a reference
 * implementation but are not registered with Foundry — users always see the
 * legacy sheet.
 */
export function registerV2Sheets() {
  // Intentionally no-op — see comment above.
  console.info("[WoD] Epic 12 pivot: legacy sheets remain default; v2 design tokens apply via CSS only.");
}

/**
 * Apply per-user accent override on the body element.
 * Reads `user.flags.wodsystem.uiPrefs.accentColor`. No-op if absent.
 */
export function applyUserAccent() {
  const accent = game.user?.flags?.wodsystem?.uiPrefs?.accentColor;
  if (!accent) return;
  document.body.dataset.userAccent = "1";
  document.body.style.setProperty("--wod-user-accent", accent);
}

/**
 * Apply world theme override (registered as a world setting).
 * Reads `wodsystem.worldUiTheme` (JSON: `{ accentBase, accentHover, fontFamily }`).
 * No-op if not set.
 */
export function applyWorldTheme() {
  let cfg;
  try {
    const raw = game.settings.get("wodsystem", "worldUiTheme");
    if (!raw || raw === "{}") return;
    cfg = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch (_e) {
    return; // setting not registered yet — Story 12-19 adds the world setting
  }
  if (!cfg) return;
  if (cfg.accentBase)  document.body.style.setProperty("--wod-color-accent-base", cfg.accentBase);
  if (cfg.accentHover) document.body.style.setProperty("--wod-color-accent-hover", cfg.accentHover);
  if (cfg.fontFamily)  document.body.style.setProperty("--wod-font-sans", cfg.fontFamily);
}
