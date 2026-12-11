/**
 * Specialty popover — trait label button opens this to edit the trait's specialties.
 *
 * Architecture: pure state class `SpecialtyListEditor` handles add / remove / validation
 * (unit-testable without DOM). `openSpecialtyPopover()` mounts the editor to a DOM
 * element anchored to a trait button and wires persistence back to the actor.
 */

/**
 * Pure state class for managing a list of specialty strings.
 * Enforces: no empty strings, no duplicates (case-insensitive), max length 64.
 */
export class SpecialtyListEditor {
  constructor(initial = []) {
    this._items = Array.isArray(initial)
      ? [...initial].filter(s => typeof s === "string" && s.trim() !== "")
      : [];
  }

  /**
   * Add a specialty to the list.
   * @param {string} text
   * @returns {{ added: boolean, reason?: string }}
   */
  add(text) {
    if (typeof text !== "string") return { added: false, reason: "invalid" };
    const trimmed = text.trim();
    if (trimmed === "") return { added: false, reason: "empty" };
    if (trimmed.length > 64) return { added: false, reason: "too-long" };
    const lower = trimmed.toLowerCase();
    if (this._items.some(s => s.toLowerCase() === lower)) {
      return { added: false, reason: "duplicate" };
    }
    this._items.push(trimmed);
    return { added: true };
  }

  /**
   * Remove the specialty at the given index.
   * @param {number} idx
   * @returns {boolean} true if something was removed
   */
  remove(idx) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= this._items.length) return false;
    this._items.splice(idx, 1);
    return true;
  }

  /**
   * Return a fresh array of the current specialties.
   * @returns {string[]}
   */
  toArray() {
    return [...this._items];
  }

  get length() { return this._items.length; }
  get isEmpty() { return this._items.length === 0; }
}

/**
 * Resolve the actor.update() payload path for a given trait descriptor.
 *
 * @param {Object} opts
 * @param {"attribute"|"ability"} opts.traitType
 * @param {string} opts.category — e.g. "physical", "talents"
 * @param {string} opts.traitKey — e.g. "Dexterity", "Martial Arts"
 * @returns {string} dot-notation path for actor.update()
 */
export function buildPrimaryTraitPath({ traitType, category, traitKey }) {
  if (traitType === "attribute") return `system.attributes.${category}.${traitKey}.specialties`;
  if (traitType === "ability") return `system.abilities.${category}.${traitKey}.specialties`;
  throw new Error(`Unsupported traitType: ${traitType}`);
}

/**
 * Persist a specialties array back to the actor. Handles primary traits
 * (attribute/ability) via dot-notation and secondary abilities via whole-array
 * replacement (Foundry can't target array indices with dot-notation).
 *
 * @param {Object} opts
 * @param {Actor} opts.actor
 * @param {"attribute"|"ability"|"secondary"} opts.traitType
 * @param {string} opts.category
 * @param {string} opts.traitKey
 * @param {number} [opts.secondaryIndex]
 * @param {string[]} specialties
 */
export async function persistSpecialties(opts, specialties) {
  const { actor, traitType, category, traitKey, secondaryIndex } = opts;
  if (!actor) throw new Error("persistSpecialties: actor required");

  if (traitType === "secondary") {
    const entries = actor.system?.secondaryAbilities?.[category];
    if (!Array.isArray(entries)) return;
    const updated = entries.map((entry, i) =>
      i === secondaryIndex ? { ...entry, specialties: [...specialties] } : entry
    );
    await actor.update({ [`system.secondaryAbilities.${category}`]: updated });
    return;
  }

  const path = buildPrimaryTraitPath({ traitType, category, traitKey });
  // Unmigrated traits are flat numbers (template default, wizard output, actors created
  // mid-session). Writing ".specialties" onto a number replaces it with an object that
  // has no value — wiping the dots. Write the full { value, specialties } shape instead.
  const root = traitType === "attribute" ? "attributes" : "abilities";
  const current = actor.system?.[root]?.[category]?.[traitKey];
  if (typeof current === "number" || typeof current === "string") {
    const value = Number(current) || 0;
    await actor.update({
      [`system.${root}.${category}.${traitKey}`]: { value, specialties: [...specialties] },
    });
    return;
  }
  await actor.update({ [path]: [...specialties] });
}

/**
 * Read the current specialties for a trait from the actor, regardless of
 * storage shape (canonical, legacy, or flat with parallel map).
 */
export function readSpecialties({ actor, traitType, category, traitKey, secondaryIndex }) {
  if (!actor) return [];

  if (traitType === "secondary") {
    const entries = actor.system?.secondaryAbilities?.[category];
    const entry = Array.isArray(entries) ? entries[secondaryIndex] : null;
    if (!entry) return [];
    if (Array.isArray(entry.specialties)) return [...entry.specialties];
    if (typeof entry.specialty === "string" && entry.specialty !== "") return [entry.specialty];
    return [];
  }

  const root = traitType === "attribute"
    ? actor.system?.attributes?.[category]
    : actor.system?.abilities?.[category];
  const val = root?.[traitKey];

  if (val != null && typeof val === "object" && Array.isArray(val.specialties)) {
    return [...val.specialties];
  }
  if (val != null && typeof val === "object" && typeof val.specialty === "string" && val.specialty !== "") {
    return [val.specialty];
  }

  // Legacy parallel maps (fallback during migration window)
  const mapped = traitType === "attribute"
    ? actor.system?.attributeSpecialties?.[traitKey]
    : actor.system?.abilitySpecialties?.[traitKey];
  if (Array.isArray(mapped)) return [...mapped];
  if (typeof mapped === "string" && mapped !== "") return [mapped];
  return [];
}

// ── DOM mounting (skipped in unit tests — no jsdom) ────────────────────────

let _activePopover = null;

/**
 * Open a specialty popover anchored to a DOM element. Closes any previously
 * open popover before opening a new one.
 *
 * @param {Object} opts
 * @param {HTMLElement} opts.anchorEl
 * @param {Actor} opts.actor
 * @param {"attribute"|"ability"|"secondary"} opts.traitType
 * @param {string} opts.category
 * @param {string} opts.traitKey
 * @param {number} [opts.secondaryIndex]
 * @returns {{ close: () => void }}
 */
export function openSpecialtyPopover(opts) {
  if (_activePopover) _activePopover.close();
  const popover = _mountPopover(opts);
  _activePopover = popover;
  return popover;
}

function _mountPopover(opts) {
  const { anchorEl, traitKey } = opts;
  if (typeof document === "undefined") {
    // No DOM environment (tests) — no-op with a close stub
    return { close() {} };
  }

  const editor = new SpecialtyListEditor(readSpecialties(opts));
  const root = document.createElement("div");
  root.className = "wod-specialty-popover";
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label",
    (game?.i18n?.format?.("WODSYSTEM.CharacterSheet.SpecialtyPopover.OpenAriaLabel", { trait: traitKey })) || `Specialties: ${traitKey}`
  );

  const closeAndCleanup = () => {
    if (!root.isConnected) return;
    root.remove();
    document.removeEventListener("mousedown", onDocMouseDown, true);
    document.removeEventListener("keydown", onDocKeyDown, true);
    if (_activePopover === popover) _activePopover = null;
  };

  const onDocMouseDown = (ev) => {
    if (!root.contains(ev.target) && ev.target !== anchorEl) closeAndCleanup();
  };
  const onDocKeyDown = (ev) => {
    if (ev.key === "Escape") closeAndCleanup();
  };

  const rerender = () => {
    _renderPopover(root, editor, opts, {
      onAdd: async (text) => {
        const result = editor.add(text);
        if (result.added) {
          await persistSpecialties(opts, editor.toArray());
        }
        rerender();
        return result;
      },
      onRemove: async (idx) => {
        if (editor.remove(idx)) {
          await persistSpecialties(opts, editor.toArray());
        }
        rerender();
      },
      onClose: closeAndCleanup,
    });
  };

  rerender();
  document.body.appendChild(root);
  _positionPopover(root, anchorEl);
  document.addEventListener("mousedown", onDocMouseDown, true);
  document.addEventListener("keydown", onDocKeyDown, true);

  const popover = { close: closeAndCleanup };
  return popover;
}

function _renderPopover(root, editor, opts, handlers) {
  const i18n = (key, data) =>
    (game?.i18n?.format?.(`WODSYSTEM.CharacterSheet.SpecialtyPopover.${key}`, data ?? {}))
    || key;
  const plainI18n = (key) =>
    (game?.i18n?.localize?.(`WODSYSTEM.CharacterSheet.SpecialtyPopover.${key}`))
    || key;

  root.innerHTML = "";

  const header = document.createElement("header");
  header.className = "wod-specialty-popover__header";
  header.textContent = i18n("Title", { trait: opts.traitKey });
  root.appendChild(header);

  const list = document.createElement("ul");
  list.className = "wod-specialty-popover__list";
  if (editor.isEmpty) {
    const empty = document.createElement("li");
    empty.className = "wod-specialty-popover__empty";
    empty.textContent = plainI18n("Empty");
    list.appendChild(empty);
  } else {
    editor.toArray().forEach((text, idx) => {
      const chip = document.createElement("li");
      chip.className = "wod-specialty-popover__chip";
      const label = document.createElement("span");
      label.className = "wod-specialty-popover__chip-label";
      label.textContent = text;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "wod-specialty-popover__chip-remove";
      remove.setAttribute("aria-label", plainI18n("Remove"));
      remove.textContent = "×";
      remove.addEventListener("click", () => handlers.onRemove(idx));
      chip.appendChild(label);
      chip.appendChild(remove);
      list.appendChild(chip);
    });
  }
  root.appendChild(list);

  const form = document.createElement("form");
  form.className = "wod-specialty-popover__form";
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const val = input.value;
    input.value = "";
    handlers.onAdd(val);
    input.focus();
  });

  const input = document.createElement("input");
  input.type = "text";
  input.className = "wod-specialty-popover__input";
  input.placeholder = plainI18n("AddPlaceholder");
  input.maxLength = 64;
  form.appendChild(input);

  const addBtn = document.createElement("button");
  addBtn.type = "submit";
  addBtn.className = "wod-specialty-popover__add";
  addBtn.textContent = plainI18n("Add");
  form.appendChild(addBtn);

  root.appendChild(form);

  setTimeout(() => input.focus(), 0);
}

function _positionPopover(root, anchorEl) {
  if (!anchorEl?.getBoundingClientRect) return;
  const rect = anchorEl.getBoundingClientRect();
  root.style.position = "fixed";
  root.style.top = `${rect.bottom + 4}px`;
  root.style.left = `${rect.left}px`;
  root.style.zIndex = "10000";
}
