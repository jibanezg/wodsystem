import { isSpecialtyRequired } from "../../actor/data/specialty-rules.js";
import { preserveScroll } from "./scroll-preserve.js";

/**
 * WodMortalSheetV2 — Mortal actor sheet under the v2 design system.
 *
 * STORY-12.4. Reads/writes the same actor.system.* paths the legacy MortalSheet
 * does (no domain-shape changes). Lays out three tabs (Identity / Traits /
 * Power & Equipment) and reuses the v2 component vocabulary.
 *
 * Production: extends Foundry's ApplicationV2-based ActorSheetV2 + Handlebars mixin.
 * Tests: the static helpers (`shapeIdentity`, `shapeTraits`, `shapePowerEquipment`,
 * `shapeContext`) are pure data transforms over a fixture actor. The class itself
 * is composed lazily, so module import works in node env without Foundry runtime.
 */

export const MORTAL_SHEET_TEMPLATE = "systems/wodsystem/templates/v2/sheets/mortal-sheet.hbs";

const ATTRIBUTE_CATEGORIES = ["physical", "social", "mental"];
const ATTRIBUTE_NAMES = {
  physical: ["Strength", "Dexterity", "Stamina"],
  social:   ["Charisma", "Manipulation", "Appearance"],
  mental:   ["Perception", "Intelligence", "Wits"],
};

const ABILITY_CATEGORIES = ["talents", "skills", "knowledges"];

const HEALTH_LEVEL_NAMES = [
  "Bruised", "Hurt", "Injured", "Wounded", "Mauled", "Crippled", "Incapacitated",
];

const TAB_IDS = ["identity", "traits", "powerEquipment"];
const DEFAULT_BACKGROUNDS_PER_PAGE = 9;

// --- Pure data shapers (testable) -------------------------------------------

/**
 * Shape Identity tab data (bio + virtues + humanity + XP).
 */
export function shapeIdentity(actor) {
  const sys = actor?.system ?? {};
  const bio = sys.biography ?? {};
  const virtues = sys.virtues ?? {};
  const humanity = sys.humanity ?? {};
  const exp = sys.experience ?? {};
  return {
    image: actor?.img ?? "",
    name: actor?.name ?? "",
    bio: {
      concept:  bio.concept ?? "",
      demeanor: bio.demeanor ?? "",
      nature:   bio.nature ?? "",
      notes:    bio.notes ?? "",
    },
    virtues: {
      conscience:  virtues.conscience?.value ?? 0,
      selfControl: virtues.selfControl?.value ?? 0,
      courage:     virtues.courage?.value ?? 0,
    },
    humanity: humanity.value ?? 0,
    experience: {
      gained:  exp.gained ?? 0,
      spent:   exp.spent ?? 0,
      current: (exp.gained ?? 0) - (exp.spent ?? 0),
    },
  };
}

/**
 * Shape Traits tab data (attributes + abilities + secondary + willpower + health).
 */
export function shapeTraits(actor) {
  const sys = actor?.system ?? {};

  // Pre-compute specialtiesJson per row so templates don't need a {{json}} helper.
  const buildRow = (name, t, cat, path, required) => {
    const specs = Array.isArray(t?.specialties) ? [...t.specialties] : [];
    return {
      name,
      value: t?.value ?? 0,
      specialties: specs,
      specialtiesJson: JSON.stringify(specs),
      specialtyRequired: required,
      path,
    };
  };

  const attributes = {};
  for (const cat of ATTRIBUTE_CATEGORIES) {
    const names = ATTRIBUTE_NAMES[cat];
    const block = sys.attributes?.[cat] ?? {};
    attributes[cat] = names.map((n) =>
      buildRow(n, block[n], cat, `system.attributes.${cat}.${n}`, false)
    );
  }

  const abilities = {};
  for (const cat of ABILITY_CATEGORIES) {
    const block = sys.abilities?.[cat] ?? {};
    abilities[cat] = Object.keys(block).map((name) =>
      buildRow(name, block[name], cat, `system.abilities.${cat}.${name}`, isSpecialtyRequired(name, cat))
    );
  }

  const secondary = {};
  for (const cat of ABILITY_CATEGORIES) {
    const arr = sys.secondaryAbilities?.[cat] ?? [];
    secondary[cat] = arr.map((entry, i) => {
      const required = !!entry?.isSpecialtyRequired || isSpecialtyRequired(entry?.name, cat);
      const row = buildRow(entry?.name ?? "", entry, cat, `system.secondaryAbilities.${cat}.${i}`, required);
      row.index = i;
      return row;
    });
  }

  const wp = sys.willpower ?? {};
  const willpower = {
    permanent: wp.permanent ?? 0,
    temporary: wp.temporary ?? 0,
    boxes: Array.from({ length: 10 }, (_, i) => ({
      index: i,
      spent: i >= (wp.temporary ?? 0),
    })),
  };

  const healthLevels = sys.health?.levels ?? [];
  const MARK_CHAR = { none: "", bashing: "/", lethal: "X", aggravated: "*" };
  const health = {
    editMode: !!actor?.flags?.wodsystem?.healthEditMode,
    boxes: HEALTH_LEVEL_NAMES.map((label, i) => {
      const damage = healthLevels[i]?.damage ?? "none";
      return {
        index: i,
        label,
        damage,
        markChar: MARK_CHAR[damage] ?? "",
      };
    }),
  };

  return { attributes, abilities, secondary, willpower, health };
}

/**
 * Shape Power & Equipment tab data (backgrounds with pagination + merits/flaws + inventory summary).
 *
 * @param {object} actor
 * @param {number} [perPage=9]
 */
export function shapePowerEquipment(actor, perPage = DEFAULT_BACKGROUNDS_PER_PAGE) {
  const sys = actor?.system ?? {};
  const allBgs = sys.miscellaneous?.backgrounds ?? [];
  const totalPages = Math.max(1, Math.ceil(allBgs.length / perPage));
  const requested = actor?.flags?.wodsystem?.backgroundsPage ?? 0;
  const page = Math.min(Math.max(0, requested), totalPages - 1);
  const start = page * perPage;
  const backgrounds = {
    items: allBgs.slice(start, start + perPage),
    page,
    displayPage: page + 1,         // pre-computed for template (no {{add}} helper)
    totalPages,
    perPage,
    hasPrev: page > 0,
    hasNext: page < totalPages - 1,
    hasPager: totalPages > 1,      // pre-computed: avoids {{#if (or hasPrev hasNext)}}
  };

  const merits = (sys.merits ?? []).map((m, i) => ({
    name: m?.name ?? "",
    value: m?.value ?? 0,
    index: i,
  }));
  const flaws = (sys.flaws ?? []).map((f, i) => ({
    name: f?.name ?? "",
    value: f?.value ?? 0,
    index: i,
  }));

  const items = Array.isArray(actor?.items) ? actor.items : (actor?.items?.contents ?? []);
  const equippedItems = items.filter((i) => i?.system?.equipped === true);
  const inventoryGroups = {
    weapon: equippedItems.filter((i) => i.type === "weapon"),
    armor:  equippedItems.filter((i) => i.type === "armor"),
    gear:   equippedItems.filter((i) => i.type === "gear"),
  };
  // Pre-computed for template (no nested-helper-call needed)
  const inventoryEmpty =
    inventoryGroups.weapon.length === 0
    && inventoryGroups.armor.length === 0
    && inventoryGroups.gear.length === 0;

  return { backgrounds, merits, flaws, inventoryGroups, inventoryEmpty };
}

/**
 * Resolve which tab is active. Defaults to "identity".
 */
export function resolveActiveTab(actor) {
  const requested = actor?.flags?.wodsystem?.uiV2?.activeTab;
  return TAB_IDS.includes(requested) ? requested : "identity";
}

/**
 * Compose all tab data into the full sheet context.
 *
 * Templates only use built-in helpers (`if`, `each`, `unless`, `with`). No
 * `{{json}}`, `{{add}}`, or `(eq ...)` nested-call helpers — everything that
 * would need them is pre-computed below.
 */
export function shapeContext(actor) {
  const activeTab = resolveActiveTab(actor);
  const tabs = TAB_IDS.map((id) => ({
    id,
    label: id === "identity" ? "Identity"
         : id === "traits"   ? "Traits"
         : "Power & Equipment",
    isActive: id === activeTab,
    tabindex: id === activeTab ? "0" : "-1",
    ariaSelected: id === activeTab ? "true" : "false",
  }));
  return {
    actorId: actor?.id ?? null,
    name: actor?.name ?? "",
    theme: "mortal",
    activeTab,
    tabs,                 // pre-computed per-tab flags for the strip
    identity: shapeIdentity(actor),
    traits: shapeTraits(actor),
    powerEquipment: shapePowerEquipment(actor),
    tabIds: TAB_IDS,
    panelIdentityActive: activeTab === "identity",
    panelTraitsActive: activeTab === "traits",
    panelPowerEquipmentActive: activeTab === "powerEquipment",
  };
}

// --- Sheet class composition (Foundry-runtime-bound, lazy) -------------------

/**
 * Build the WodMortalSheetV2 class on top of a Foundry ActorSheetV2 base.
 * Falls back to a no-op base when ApplicationV2 isn't available (test env);
 * static helpers above remain testable regardless.
 *
 * @param {function|null} BaseClass  Foundry ActorSheetV2 + Handlebars mixin, or null
 * @returns {function}
 */
export function composeMortalSheetV2(BaseClass) {
  const Base = BaseClass ?? class _NoOpSheetBase {
    constructor(...args) {
      this.options = args[1] ?? args[0] ?? {};
      this.actor = this.options.document ?? this.options.actor ?? null;
    }
  };

  class WodMortalSheetV2 extends Base {
    // -- Action handlers as STATIC METHODS (defined before DEFAULT_OPTIONS so
    // the references in the static field resolve to real functions). Foundry
    // binds `this` to the application instance when invoking action handlers.
    // STORY-12.4 bug fix 2026-04-26: previously declared as prototype methods
    // referenced via `WodMortalSheetV2.prototype._onActivateTab` in DEFAULT_OPTIONS,
    // which evaluated to undefined because class fields run in source order
    // and the prototype methods weren't yet defined when the static field ran.
    static async activateTab(event, target) {
      const tabId = target?.dataset?.tab;
      if (!TAB_IDS.includes(tabId)) return;
      await this.actor.setFlag("wodsystem", "uiV2.activeTab", tabId);
      this.render();
    }

    static async backgroundsPrev() {
      const cur = this.actor.flags?.wodsystem?.backgroundsPage ?? 0;
      if (cur <= 0) return;
      await preserveScroll(this, () =>
        this.actor.setFlag("wodsystem", "backgroundsPage", cur - 1)
      );
    }

    static async backgroundsNext() {
      const sys = this.actor.system ?? {};
      const all = sys.miscellaneous?.backgrounds ?? [];
      const totalPages = Math.max(1, Math.ceil(all.length / DEFAULT_BACKGROUNDS_PER_PAGE));
      const cur = this.actor.flags?.wodsystem?.backgroundsPage ?? 0;
      if (cur >= totalPages - 1) return;
      await preserveScroll(this, () =>
        this.actor.setFlag("wodsystem", "backgroundsPage", cur + 1)
      );
    }

    static async toggleHealthEdit() {
      const cur = !!this.actor.flags?.wodsystem?.healthEditMode;
      await this.actor.setFlag("wodsystem", "healthEditMode", !cur);
    }

    static DEFAULT_OPTIONS = {
      classes: ["wod", "wod-sheet-v2", "wod-mortal-sheet-v2"],
      position: { width: 760, height: 820 },
      window: { resizable: true },
      actions: {
        activateTab:      WodMortalSheetV2.activateTab,
        prevPage:         WodMortalSheetV2.backgroundsPrev,
        nextPage:         WodMortalSheetV2.backgroundsNext,
        toggleHealthEdit: WodMortalSheetV2.toggleHealthEdit,
      },
    };

    static PARTS = {
      sheet: { template: MORTAL_SHEET_TEMPLATE },
    };

    /** Build context from the bound actor. */
    async _prepareContext() {
      return shapeContext(this.actor);
    }

    /** After render, instantiate v2 components into placeholder slots + wire events. */
    async _onRender(_context, _options) {
      if (typeof super._onRender === "function") await super._onRender(_context, _options);
      try {
        const runtime = await import("./mortal-sheet.runtime.js");
        runtime.attachMortalSheetRuntime(this);
      } catch (e) {
        console.error("[WoD] Mortal sheet runtime failed to attach:", e);
      }
    }

    /** Lifecycle: tear down components on close. */
    async _preClose() {
      if (this._v2RuntimeTeardown) {
        try { this._v2RuntimeTeardown(); } catch (_e) { /* noop */ }
        this._v2RuntimeTeardown = null;
      }
      if (typeof super._preClose === "function") await super._preClose();
    }
  }

  return WodMortalSheetV2;
}

// Eagerly compose against Foundry runtime if available.
const _ActorSheetV2 = globalThis.foundry?.applications?.sheets?.ActorSheetV2 ?? null;
const _HbsMix = globalThis.foundry?.applications?.api?.HandlebarsApplicationMixin ?? null;
const _resolved = _ActorSheetV2 && _HbsMix ? _HbsMix(_ActorSheetV2) : null;
export const WodMortalSheetV2 = composeMortalSheetV2(_resolved);
