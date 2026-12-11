import { describe, it, expect, beforeEach, vi } from "vitest";
import { WodComponent, makeMockNode } from "../../../module/ui-v2/wod-component.js";

// Subclass for testing
class TestWidget extends WodComponent {
  constructor(host, props) {
    super(host, props);
    this.events = { "click .btn": "onBtnClick" };
    this.mountCount = 0;
    this.updateCount = 0;
    this.unmountCount = 0;
    this.lastPrev = null;
    this.btnClicks = 0;
  }
  template() { return "fake/path/test-widget.hbs"; }
  async render() { return `<div class="test-widget">hi</div>`; }
  onMount() { this.mountCount++; }
  onUpdate(prev) { this.updateCount++; this.lastPrev = prev; }
  onUnmount() { this.unmountCount++; }
  onBtnClick() { this.btnClicks++; }
}

function makeHostWithRoot(rootClassName = "test-widget", parentTheme = null) {
  const host = makeMockNode("", { className: "host" });
  const parent = parentTheme
    ? makeMockNode("", { className: "parent" })
    : null;
  if (parent) {
    parent.setAttribute("data-theme", parentTheme);
    host.parentElement = parent;
  }
  // Override _createRoot so the host returns a mock node we control
  host._createRoot = (html) => makeMockNode(html, { className: rootClassName, parent: host });
  return { host, parent };
}

describe("WodComponent", () => {
  describe("lifecycle", () => {
    it("calls onMount when mounted", async () => {
      const { host } = makeHostWithRoot();
      const w = new TestWidget(host, {});
      await w.mount();
      expect(w.mountCount).toBe(1);
      expect(w._mounted).toBe(true);
    });

    it("calls onUnmount when unmounted, removes root from host", async () => {
      const { host } = makeHostWithRoot();
      const w = new TestWidget(host, {});
      await w.mount();
      const r = w.root;
      w.unmount();
      expect(w.unmountCount).toBe(1);
      expect(w._mounted).toBe(false);
      expect(host.children.includes(r)).toBe(false);
    });

    it("setProps triggers onUpdate(prev) only when props differ", async () => {
      const { host } = makeHostWithRoot();
      const w = new TestWidget(host, { foo: 1, bar: 2 });
      await w.mount();
      expect(w.updateCount).toBe(0);

      w.setProps({ foo: 1 }); // no change
      expect(w.updateCount).toBe(0);

      w.setProps({ foo: 9 }); // changed
      expect(w.updateCount).toBe(1);
      expect(w.lastPrev).toEqual({ foo: 1, bar: 2 });
      expect(w.props).toEqual({ foo: 9, bar: 2 });
    });

    it("mount is idempotent — calling twice is a no-op", async () => {
      const { host } = makeHostWithRoot();
      const w = new TestWidget(host, {});
      await w.mount();
      await w.mount();
      expect(w.mountCount).toBe(1);
    });

    it("unmount before mount is a safe no-op", () => {
      const { host } = makeHostWithRoot();
      const w = new TestWidget(host, {});
      expect(() => w.unmount()).not.toThrow();
      expect(w.unmountCount).toBe(0);
    });
  });

  describe("theme propagation", () => {
    it("reads data-theme from nearest ancestor", async () => {
      const { host } = makeHostWithRoot("test-widget", "mage");
      const w = new TestWidget(host, {});
      await w.mount();
      expect(w.getTheme()).toBe("mage");
    });

    it("falls back to mortal when no ancestor sets data-theme", async () => {
      const { host } = makeHostWithRoot();
      const w = new TestWidget(host, {});
      await w.mount();
      expect(w.getTheme()).toBe("mortal");
    });

    it("nested ancestor wins (deepest data-theme is returned)", async () => {
      const grand = makeMockNode("", { className: "grand" });
      grand.setAttribute("data-theme", "mortal");
      const parent = makeMockNode("", { className: "parent", parent: grand });
      parent.setAttribute("data-theme", "demon"); // deeper -> wins
      const host = makeMockNode("", { className: "host", parent });
      host._createRoot = (html) => makeMockNode(html, { className: "test-widget", parent: host });
      const w = new TestWidget(host, {});
      await w.mount();
      expect(w.getTheme()).toBe("demon");
    });
  });

  describe("event delegation", () => {
    it("declared events fire correct handler", async () => {
      const { host } = makeHostWithRoot("btn"); // root itself matches the .btn selector
      const w = new TestWidget(host, {});
      await w.mount();
      // Synthesise a click event whose target is the root (also the .btn match)
      w.root.dispatchEvent({ type: "click", target: w.root });
      expect(w.btnClicks).toBe(1);
    });

    it("handler is unwired on unmount", async () => {
      const { host } = makeHostWithRoot("btn");
      const w = new TestWidget(host, {});
      await w.mount();
      w.unmount();
      // Listener registry was cleared
      expect(w._listeners.length).toBe(0);
    });
  });

  describe("ARIA pass-through", () => {
    it("role + aria-label land on root when provided", async () => {
      const { host } = makeHostWithRoot();
      const w = new TestWidget(host, { role: "button", "aria-label": "Click me" });
      await w.mount();
      expect(w.root.getAttribute("role")).toBe("button");
      expect(w.root.getAttribute("aria-label")).toBe("Click me");
    });

    it("absent ARIA props are not set on root", async () => {
      const { host } = makeHostWithRoot();
      const w = new TestWidget(host, {});
      await w.mount();
      expect(w.root.getAttribute("role")).toBe(null);
      expect(w.root.getAttribute("aria-label")).toBe(null);
    });
  });

  describe("template() default", () => {
    it("throws if subclass doesn't override", () => {
      const { host } = makeHostWithRoot();
      const w = new WodComponent(host, {});
      expect(() => w.template()).toThrow(/template\(\) must be overridden/);
    });
  });

  describe("mount without host", () => {
    it("throws a clear error", async () => {
      const w = new TestWidget(null, {});
      await expect(w.mount()).rejects.toThrow(/no host provided/);
    });
  });
});
