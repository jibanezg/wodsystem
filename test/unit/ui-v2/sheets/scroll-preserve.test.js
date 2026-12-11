import { describe, it, expect, vi } from "vitest";
import {
  preserveScroll,
  captureScrollPositions,
  restoreScrollPositions,
} from "../../../../module/ui-v2/sheets/scroll-preserve.js";

/**
 * Build a mock root with a list of [data-scroll-key] children.
 * Each child has a writable scrollTop; root.querySelectorAll returns them.
 */
function makeRoot(keys) {
  const children = keys.map(([key, scrollTop]) => ({
    _attrs: new Map([["data-scroll-key", key]]),
    scrollTop,
    getAttribute(k) { return this._attrs.get(k) ?? null; },
    dataset: { scrollKey: key },
  }));
  return {
    children,
    querySelectorAll(selector) {
      if (selector !== "[data-scroll-key]") return [];
      return children;
    },
  };
}

describe("captureScrollPositions", () => {
  it("returns empty map when root is null", () => {
    expect(captureScrollPositions(null).size).toBe(0);
  });

  it("returns empty map when root has no querySelectorAll", () => {
    expect(captureScrollPositions({}).size).toBe(0);
  });

  it("captures scrollTop for every [data-scroll-key] descendant", () => {
    const root = makeRoot([["traits-pane", 120], ["bg-list", 50]]);
    const captures = captureScrollPositions(root);
    expect(captures.size).toBe(2);
    expect(captures.get("traits-pane")).toBe(120);
    expect(captures.get("bg-list")).toBe(50);
  });

  it("treats missing scrollTop as 0", () => {
    const root = makeRoot([["pane", undefined]]);
    const captures = captureScrollPositions(root);
    expect(captures.get("pane")).toBe(0);
  });
});

describe("restoreScrollPositions", () => {
  it("no-ops when captures empty", async () => {
    const root = makeRoot([["pane", 0]]);
    await restoreScrollPositions(root, new Map());
    // root child stays at original
    expect(root.children[0].scrollTop).toBe(0);
  });

  it("no-ops when root null", async () => {
    await expect(restoreScrollPositions(null, new Map([["x", 5]]))).resolves.toBeUndefined();
  });

  it("restores scrollTop on matching keys", async () => {
    const root = makeRoot([["traits", 0], ["bg", 0]]);
    const captures = new Map([["traits", 200], ["bg", 75]]);
    // Stub rAF to apply synchronously
    globalThis.requestAnimationFrame = (fn) => fn();
    await restoreScrollPositions(root, captures);
    expect(root.children[0].scrollTop).toBe(200);
    expect(root.children[1].scrollTop).toBe(75);
  });

  it("ignores keys whose elements no longer exist in DOM", async () => {
    const root = makeRoot([["traits", 0]]);
    const captures = new Map([["traits", 100], ["gone", 999]]);
    globalThis.requestAnimationFrame = (fn) => fn();
    await restoreScrollPositions(root, captures);
    expect(root.children[0].scrollTop).toBe(100);
  });

  it("falls back to synchronous apply when rAF unavailable", async () => {
    const original = globalThis.requestAnimationFrame;
    delete globalThis.requestAnimationFrame;
    const root = makeRoot([["x", 0]]);
    await restoreScrollPositions(root, new Map([["x", 42]]));
    expect(root.children[0].scrollTop).toBe(42);
    globalThis.requestAnimationFrame = original;
  });
});

describe("preserveScroll (end-to-end)", () => {
  it("captures, runs mutator, restores", async () => {
    const root = makeRoot([["pane", 150]]);
    const sheet = { element: root };
    globalThis.requestAnimationFrame = (fn) => fn();

    let mutatorCalled = false;
    const mutator = async () => {
      mutatorCalled = true;
      // Simulate a re-render: scrollTop reset to 0
      root.children[0].scrollTop = 0;
      return "result-value";
    };

    const result = await preserveScroll(sheet, mutator);

    expect(mutatorCalled).toBe(true);
    expect(result).toBe("result-value");
    expect(root.children[0].scrollTop).toBe(150); // restored
  });

  it("returns mutator's resolved value through the chain", async () => {
    const root = makeRoot([]);
    const sheet = { element: root };
    const result = await preserveScroll(sheet, async () => 42);
    expect(result).toBe(42);
  });

  it("propagates mutator errors", async () => {
    const root = makeRoot([["x", 0]]);
    const sheet = { element: root };
    await expect(preserveScroll(sheet, async () => { throw new Error("boom"); }))
      .rejects.toThrow("boom");
  });
});
