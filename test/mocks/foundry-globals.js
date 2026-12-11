/**
 * Foundry VTT Global Mocks
 * Provides minimum surface area for domain class unit testing.
 * Loaded via vitest.config.js setupFiles — available in all tests.
 */

// --- game object ---
global.game = {
  actors: { get: vi.fn(), contents: [] },
  items: { get: vi.fn(), contents: [] },
  packs: { get: vi.fn() },
  settings: {
    get: vi.fn((module, key) => undefined),
    set: vi.fn(),
    register: vi.fn(),
  },
  i18n: {
    localize: (key) => key,
    format: (key, data) => key,
  },
  user: { isGM: true, id: "mock-user-id" },
  combat: null,
  wod: {
    effects: { getModifiers: vi.fn(() => []), getOpponentModifiers: vi.fn(() => []) },
    combat: { resolveAction: vi.fn(async () => ({ resolved: true })) },
    coreEffectsManager: null,
    conditions: null,
  },
};

// --- Roll class ---
global.Roll = class Roll {
  constructor(formula, data) {
    this.formula = formula;
    this.data = data;
    this.dice = [];
    this.terms = [];
    this._total = 0;
  }
  async evaluate() {
    this._evaluated = true;
    return this;
  }
  get total() { return this._total; }
};

// --- Document stubs ---
global.Actor = class Actor {
  constructor(data = {}) {
    this.id = data.id || "mock-actor-id";
    this.name = data.name || "Mock Actor";
    this.type = data.type || "Mortal";
    this.system = data.system || {};
    this.items = data.items || [];
    this.effects = data.effects || [];
  }
  async update(data) {
    // Handle dot-notation paths (e.g., "system.attributes.physical.Strength": 5)
    // Also handle Foundry's "-=key" deletion convention (e.g., "system.-=attributeSpecialties": null).
    for (const [key, value] of Object.entries(data)) {
      if (key.startsWith("system.")) {
        const parts = key.split(".");
        const last = parts[parts.length - 1];
        if (last.startsWith("-=")) {
          const deleteKey = last.slice(2);
          const parentPath = parts.slice(0, -1).join(".");
          const parent = parentPath === "" ? this : foundry.utils.getProperty(this, parentPath);
          if (parent && typeof parent === "object") delete parent[deleteKey];
        } else {
          foundry.utils.setProperty(this, key, value);
        }
      } else if (key === "system") {
        Object.assign(this.system, value);
      }
    }
  }
  getFlag(scope, key) { return this.system?.flags?.[scope]?.[key]; }
  async setFlag(scope, key, value) {
    if (!this.system.flags) this.system.flags = {};
    if (!this.system.flags[scope]) this.system.flags[scope] = {};
    this.system.flags[scope][key] = value;
  }
};

global.Item = class Item {
  constructor(data = {}) {
    this.id = data.id || "mock-item-id";
    this.name = data.name || "Mock Item";
    this.type = data.type || "weapon";
    this.system = data.system || {};
  }
  toObject() { return { id: this.id, name: this.name, type: this.type, system: { ...this.system } }; }
};

global.ActiveEffect = class ActiveEffect {
  constructor(data = {}) {
    this.id = data.id || "mock-effect-id";
    this.name = data.name || "Mock Effect";
    this.changes = data.changes || [];
    this.flags = data.flags || {};
    this.disabled = data.disabled || false;
  }
  toObject() { return { id: this.id, name: this.name, changes: [...this.changes], flags: { ...this.flags }, disabled: this.disabled }; }
};

// --- Combat document stubs ---
global.Combat = class Combat {
  constructor(data = {}) {
    this.id = data.id || "mock-combat-id";
    this.system = data.system || {};
    this.combatants = data.combatants || [];
    this.round = data.round || 0;
    this.turn = data.turn || 0;
  }
  get combatant() { return this.combatants[this.turn]; }
  async update(data) { Object.assign(this, data); }
  static defineSchema() { return {}; }
};

global.Combatant = class Combatant {
  constructor(data = {}) {
    this.id = data.id || "mock-combatant-id";
    this.actor = data.actor || null;
    this.system = data.system || {};
    this.flags = data.flags || {};
    this.initiative = data.initiative || null;
  }
  async update(data) { Object.assign(this, data); }
  static defineSchema() { return {}; }
};

global.CombatTracker = class CombatTracker {
  static PARTS = {
    header: { template: "templates/sidebar/tabs/combat/header.hbs" },
    tracker: { template: "templates/sidebar/tabs/combat/tracker.hbs", scrollable: [""] },
    footer: { template: "templates/sidebar/tabs/combat/footer.hbs" },
  };
  async _preparePartContext(partId, context, options) { return context; }
  async _onRender(context, options) {}
  render() {}
};

// --- CONFIG ---
global.CONFIG = {
  Combat: { documentClass: global.Combat },
  Combatant: { documentClass: global.Combatant },
  ui: { combat: global.CombatTracker },
};

global.ChatMessage = {
  create: vi.fn(async () => ({})),
  getSpeaker: vi.fn(() => ({})),
};

// --- foundry namespace ---
global.foundry = {
  utils: {
    deepClone: (obj) => structuredClone(obj),
    mergeObject: (original, other) => ({ ...original, ...other }),
    getProperty: (obj, key) => key.split('.').reduce((o, k) => o?.[k], obj),
    setProperty: (obj, key, value) => {
      const parts = key.split('.');
      const last = parts.pop();
      const target = parts.reduce((o, k) => { if (!o[k]) o[k] = {}; return o[k]; }, obj);
      target[last] = value;
    },
  },
  abstract: {
    TypeDataModel: class TypeDataModel {},
  },
  applications: {
    api: {
      ApplicationV2: class ApplicationV2 {},
    },
  },
};

// --- CONST ---
global.CONST = {
  ACTIVE_EFFECT_MODES: {
    CUSTOM: 0,
    MULTIPLY: 1,
    ADD: 2,
    DOWNGRADE: 3,
    UPGRADE: 4,
    OVERRIDE: 5,
  },
  CHAT_MESSAGE_STYLES: {
    OTHER: 0,
    OOC: 1,
    IC: 2,
    EMOTE: 3,
  },
};

// --- Hooks ---
global.Hooks = {
  on: vi.fn(),
  once: vi.fn(),
  callAll: vi.fn(),
  call: vi.fn(),
};

// --- ui ---
global.ui = {
  notifications: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
};
