/**
 * mortal-sheet.runtime.js — Foundry-runtime-bound wiring for WodMortalSheetV2.
 *
 * Separated from mortal-sheet.js so the main module's pure data-shapers can be
 * unit tested in node without dragging in DOM/Foundry imports.
 *
 * After Foundry renders the sheet, this module:
 *   - Instantiates WodStatRow components into [data-stat-row] placeholders
 *   - Instantiates WodSectionHeader components into [data-section-header] placeholders
 *   - Wires keyboard nav on the tab strip (ArrowLeft/Right/Home/End)
 *   - Wires health-box clicks (cycle damage type when edit mode on)
 *   - Wires merit/flaw add/remove buttons
 *   - Mounts component teardown function on the sheet for _preClose to call
 */
import { WodStatRow } from "../components/stat-row.js";
import { WodSectionHeader } from "../components/section-header.js";
import { preserveScroll } from "./scroll-preserve.js";

const TAB_IDS = ["identity", "traits", "powerEquipment"];

export function attachMortalSheetRuntime(sheet) {
  const root = sheet.element;
  if (!root) return;

  const components = [];
  const cleanups = [];

  // 1. Instantiate stat rows from placeholder divs
  for (const slot of root.querySelectorAll("[data-stat-row]")) {
    const path = slot.dataset.path;
    const value = Number(slot.dataset.value || 0);
    const max = Number(slot.dataset.max || 5);
    const label = slot.dataset.label || "";
    const required = slot.dataset.required === "true";
    const specsAttr = slot.dataset.specialties || "[]";
    let specialties = [];
    try { specialties = JSON.parse(specsAttr); } catch (_e) { specialties = []; }

    const row = new WodStatRow(slot, {
      label,
      value,
      max,
      specialties,
      specialtyRequired: required,
      onChange: (v) => onTraitDotChange(sheet, path, v),
      onSpecialtyChange: (specs) => onTraitSpecialtyChange(sheet, path, specs),
    });
    row.mount();
    components.push(row);
  }

  // 2. Instantiate section headers
  for (const slot of root.querySelectorAll("[data-section-header]")) {
    const title = slot.dataset.title || "";
    const count = slot.dataset.count !== undefined ? Number(slot.dataset.count) : undefined;
    const collapsed = slot.dataset.collapsed === "true";
    const onToggleKey = slot.dataset.onToggle; // optional flag-key persistence

    const hdr = new WodSectionHeader(slot, {
      title,
      count,
      collapsed,
      onToggle: onToggleKey
        ? (next) => sheet.actor.setFlag("wodsystem", `uiV2.sections.${onToggleKey}`, next)
        : undefined,
    });
    hdr.mount();
    components.push(hdr);
  }

  // 3. Tab strip keyboard nav
  const tabStrip = root.querySelector("[role='tablist']");
  if (tabStrip) {
    const tabs = Array.from(tabStrip.querySelectorAll("[role='tab']"));
    const tabKeyHandler = (ev) => onTabKey(sheet, tabs, ev);
    tabStrip.addEventListener("keydown", tabKeyHandler);
    cleanups.push(() => tabStrip.removeEventListener("keydown", tabKeyHandler));
  }

  // 4. Health box clicks
  for (const box of root.querySelectorAll("[data-health-box]")) {
    const handler = () => onHealthBoxClick(sheet, Number(box.dataset.healthBox));
    box.addEventListener("click", handler);
    cleanups.push(() => box.removeEventListener("click", handler));
  }

  // 5. Willpower box clicks
  for (const box of root.querySelectorAll("[data-willpower-box]")) {
    const handler = () => onWillpowerBoxClick(sheet, Number(box.dataset.willpowerBox));
    box.addEventListener("click", handler);
    cleanups.push(() => box.removeEventListener("click", handler));
  }

  // 6. Merit/flaw add/remove buttons
  for (const btn of root.querySelectorAll("[data-mf-add]")) {
    const handler = () => onMfAdd(sheet, btn.dataset.mfAdd);
    btn.addEventListener("click", handler);
    cleanups.push(() => btn.removeEventListener("click", handler));
  }
  for (const btn of root.querySelectorAll("[data-mf-remove]")) {
    const handler = () => onMfRemove(sheet, btn.dataset.mfRemove, Number(btn.dataset.index));
    btn.addEventListener("click", handler);
    cleanups.push(() => btn.removeEventListener("click", handler));
  }

  // 7. "Manage Inventory" → opens the legacy items modal (NOT redesigned in 12-4)
  const inv = root.querySelector("[data-manage-inventory]");
  if (inv) {
    const handler = () => openLegacyInventoryModal(sheet);
    inv.addEventListener("click", handler);
    cleanups.push(() => inv.removeEventListener("click", handler));
  }

  sheet._v2RuntimeTeardown = () => {
    for (const c of components) {
      try { c.unmount(); } catch (_e) { /* noop */ }
    }
    for (const fn of cleanups) {
      try { fn(); } catch (_e) { /* noop */ }
    }
  };
}

// --- Handlers ---------------------------------------------------------------

async function onTraitDotChange(sheet, path, value) {
  await preserveScroll(sheet, () => sheet.actor.update({ [`${path}.value`]: value }));
}

async function onTraitSpecialtyChange(sheet, path, specialties) {
  await preserveScroll(sheet, () =>
    sheet.actor.update({ [`${path}.specialties`]: specialties })
  );
}

function onTabKey(sheet, tabs, ev) {
  const i = tabs.indexOf(document.activeElement);
  if (i < 0) return;
  let next = i;
  if (ev.key === "ArrowRight") next = (i + 1) % tabs.length;
  else if (ev.key === "ArrowLeft") next = (i - 1 + tabs.length) % tabs.length;
  else if (ev.key === "Home") next = 0;
  else if (ev.key === "End") next = tabs.length - 1;
  else return;
  ev.preventDefault();
  tabs[next].focus();
  const tabId = tabs[next].dataset.tab;
  if (TAB_IDS.includes(tabId)) {
    sheet.actor.setFlag("wodsystem", "uiV2.activeTab", tabId);
  }
}

async function onHealthBoxClick(sheet, index) {
  const editMode = !!sheet.actor.flags?.wodsystem?.healthEditMode;
  const levels = [...(sheet.actor.system?.health?.levels ?? [])];
  while (levels.length <= index) levels.push({ damage: "none" });
  const cur = levels[index].damage ?? "none";

  if (editMode) {
    const cycle = { none: "bashing", bashing: "lethal", lethal: "aggravated", aggravated: "none" };
    levels[index] = { ...levels[index], damage: cycle[cur] ?? "none" };
    await preserveScroll(sheet, () => sheet.actor.update({ "system.health.levels": levels }));
  } else {
    // Normal mode: take one bashing at the next-empty position (legacy default behavior).
    const firstEmpty = levels.findIndex((b) => (b?.damage ?? "none") === "none");
    if (firstEmpty < 0) return;
    levels[firstEmpty] = { ...levels[firstEmpty], damage: "bashing" };
    await preserveScroll(sheet, () => sheet.actor.update({ "system.health.levels": levels }));
  }
}

async function onWillpowerBoxClick(sheet, index) {
  const cur = sheet.actor.system?.willpower?.temporary ?? 0;
  // Click an unspent box (index < cur) -> spend down to that index
  // Click a spent box (index >= cur) -> regain up to that index + 1
  const next = index < cur ? index : Math.min(10, index + 1);
  await preserveScroll(sheet, () =>
    sheet.actor.update({ "system.willpower.temporary": next })
  );
}

async function onMfAdd(sheet, kind) {
  if (kind !== "merits" && kind !== "flaws") return;
  const list = [...(sheet.actor.system?.[kind] ?? [])];
  list.push({ name: "", value: 0 });
  await preserveScroll(sheet, () =>
    sheet.actor.update({ [`system.${kind}`]: list })
  );
}

async function onMfRemove(sheet, kind, index) {
  if (kind !== "merits" && kind !== "flaws") return;
  const list = [...(sheet.actor.system?.[kind] ?? [])];
  if (index < 0 || index >= list.length) return;
  list.splice(index, 1);
  await preserveScroll(sheet, () =>
    sheet.actor.update({ [`system.${kind}`]: list })
  );
}

function openLegacyInventoryModal(sheet) {
  // Legacy path — the items modal still belongs to v1. Reach for it via the
  // existing pathway (typically a static method exposed on a global). If the
  // legacy module is missing, log and bail.
  const ItemsModal = globalThis.game?.wod?.itemsModal
    ?? globalThis.WodItemsModal
    ?? null;
  if (ItemsModal && typeof ItemsModal.open === "function") {
    ItemsModal.open({ actor: sheet.actor });
  } else {
    console.warn("[WoD] Legacy items modal not available; STORY-12-15 will redesign this surface.");
  }
}
