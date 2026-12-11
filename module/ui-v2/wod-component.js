/**
 * WodComponent — base class for v2 reusable widgets.
 *
 * Design goals:
 *  - DOM-host-agnostic (testable in node env without jsdom)
 *  - Lifecycle: onMount / onUpdate / onUnmount
 *  - Props are plain objects; setProps merges and triggers onUpdate(prev) only when something changed
 *  - Theme propagation: walks ancestors via parentElement to find nearest data-theme; default "mortal"
 *  - Event delegation: subclasses declare `events` map { "click .selector": "handlerName" }; base wires once on mount
 *  - ARIA pass-through: role, aria-label, aria-expanded, aria-controls passed from props to root if provided
 *
 * Subclass surface:
 *   class MyWidget extends WodComponent {
 *     events = { "click .btn": "onBtnClick" };
 *     template() { return "systems/wodsystem/templates/v2/components/my-widget.hbs"; }
 *     async render() { return await renderTemplate(this.template(), this.props); }
 *     onBtnClick(ev) { ... }
 *   }
 */
export class WodComponent {
  /**
   * @param {object|null} host - DOM-like element with appendChild, addEventListener, getAttribute, parentElement, querySelector(All)
   * @param {object} [props={}]
   */
  constructor(host, props = {}) {
    this.host = host;
    this.props = { ...props };
    this.root = null;
    this._mounted = false;
    this._listeners = []; // { type, handler } pairs we attached, for unmount cleanup
  }

  /** Subclasses override. Return Handlebars template path. */
  template() {
    throw new Error("WodComponent.template() must be overridden");
  }

  /** Subclasses override. Return rendered HTML string. Default: render via Foundry's renderTemplate. */
  async render() {
    const renderFn = globalThis.renderTemplate
      ?? globalThis.foundry?.applications?.handlebars?.renderTemplate;
    if (typeof renderFn !== "function") {
      throw new Error("renderTemplate not available — cannot render WodComponent");
    }
    return await renderFn(this.template(), this.props);
  }

  /** Theme resolved by walking ancestors for data-theme. Defaults to "mortal". */
  getTheme() {
    let node = this.root ?? this.host;
    while (node) {
      const t = node.getAttribute?.("data-theme");
      if (t) return t;
      node = node.parentElement ?? null;
    }
    return "mortal";
  }

  /** Lifecycle hooks (subclasses override). */
  onMount() {}
  onUpdate(_prevProps) {}
  onUnmount() {}

  /**
   * Mount the component into its host. Renders, inserts root, applies ARIA + theme attributes,
   * wires event delegation, then calls onMount.
   * @returns {Promise<void>}
   */
  async mount() {
    if (this._mounted) return;
    if (!this.host) throw new Error("WodComponent.mount(): no host provided");

    const html = await this.render();
    const root = this._createRoot(html);
    this._applyAriaProps(root);
    this.root = root;
    this.host.appendChild(root);
    this._wireEvents();
    this._mounted = true;
    this.onMount();
  }

  /** Update props (shallow merge). Triggers onUpdate(prevProps) only when at least one key differs. */
  setProps(nextProps) {
    const prev = this.props;
    const next = { ...prev, ...nextProps };
    if (this._shallowEqual(prev, next)) return;
    this.props = next;
    this.onUpdate(prev);
  }

  /** Detach from DOM, fire onUnmount. */
  unmount() {
    if (!this._mounted) return;
    this._unwireEvents();
    if (this.root && this.host && typeof this.host.removeChild === "function") {
      try { this.host.removeChild(this.root); } catch (_e) { /* host may have already detached */ }
    }
    this._mounted = false;
    this.onUnmount();
    this.root = null;
  }

  // -- internal helpers -------------------------------------------------------

  /**
   * Build root node from rendered HTML. In real DOM, parses string and returns first element.
   * In tests, host can pre-supply a stub via host._createRoot if it wants to control the result.
   */
  _createRoot(html) {
    if (typeof this.host._createRoot === "function") {
      return this.host._createRoot(html);
    }
    if (typeof globalThis.document !== "undefined") {
      const tmpl = globalThis.document.createElement("template");
      tmpl.innerHTML = String(html).trim();
      return tmpl.content.firstElementChild ?? tmpl;
    }
    // Fallback for node env: minimal mock node so unit tests can assert on it
    return makeMockNode(html);
  }

  _applyAriaProps(root) {
    const passthrough = ["role", "aria-label", "aria-expanded", "aria-controls"];
    for (const key of passthrough) {
      const val = this.props[key];
      if (val !== undefined && val !== null && typeof root.setAttribute === "function") {
        root.setAttribute(key, String(val));
      }
    }
  }

  _wireEvents() {
    const events = this.events ?? {};
    for (const [decl, handlerName] of Object.entries(events)) {
      const space = decl.indexOf(" ");
      const type = space === -1 ? decl : decl.slice(0, space);
      const sel  = space === -1 ? null  : decl.slice(space + 1);
      const handler = (ev) => {
        const target = sel ? this._closest(ev.target, sel) : this.root;
        if (!target) return;
        const fn = this[handlerName];
        if (typeof fn === "function") fn.call(this, ev, target);
      };
      this.root.addEventListener(type, handler);
      this._listeners.push({ type, handler });
    }
  }

  _unwireEvents() {
    if (!this.root) return;
    for (const { type, handler } of this._listeners) {
      this.root.removeEventListener?.(type, handler);
    }
    this._listeners = [];
  }

  _closest(node, selector) {
    if (!node) return null;
    if (typeof node.closest === "function") return node.closest(selector);
    // Mock-node fallback: walk parentElement; rudimentary selector support (".class" only)
    let cur = node;
    while (cur) {
      if (cur._matches?.(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  _shallowEqual(a, b) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) {
      if (a[k] !== b[k]) return false;
    }
    return true;
  }
}

/**
 * Minimal mock DOM node for node-env tests. Tracks attributes, children, listeners.
 * Exported separately so component tests can build mock hosts/roots.
 */
export function makeMockNode(html = "", { className = "", parent = null } = {}) {
  const attrs = new Map();
  const listeners = new Map();
  const children = [];
  const node = {
    _isMockNode: true,
    _html: String(html),
    _className: className,
    parentElement: parent,
    children,
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    setAttribute: (k, v) => attrs.set(k, String(v)),
    removeAttribute: (k) => attrs.delete(k),
    appendChild: (child) => { child.parentElement = node; children.push(child); return child; },
    removeChild: (child) => {
      const i = children.indexOf(child);
      if (i >= 0) { children.splice(i, 1); child.parentElement = null; }
      return child;
    },
    addEventListener: (type, handler) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(handler);
    },
    removeEventListener: (type, handler) => {
      listeners.get(type)?.delete(handler);
    },
    dispatchEvent: (ev) => {
      const set = listeners.get(ev.type);
      if (!set) return;
      for (const h of set) h(ev);
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    closest: function (sel) {
      let cur = this;
      while (cur) {
        if (cur._matches?.(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    _matches: (sel) => {
      if (sel.startsWith(".")) return node._className.split(/\s+/).includes(sel.slice(1));
      return false;
    },
    _attrs: attrs,
    _listeners: listeners,
  };
  return node;
}
