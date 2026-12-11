import { describe, it, expect, vi } from "vitest";
import { WodDotTracker } from "../../../../module/ui-v2/components/dot-tracker.js";
import { makeMockNode } from "../../../../module/ui-v2/wod-component.js";

function mountTracker(props = {}) {
  const host = makeMockNode("", { className: "host" });
  // Build a root mock that knows its className for closest()/_matches
  host._createRoot = (html) => {
    const root = makeMockNode(html, { className: "wod-dot-tracker", parent: host });
    // Pre-populate "dot" children for click-target lookup. Parse data-index from each dot from html.
    const re = /data-index="(\d+)"/g;
    let m;
    while ((m = re.exec(html))) {
      const dot = makeMockNode("", { className: "wod-dot", parent: root });
      dot.setAttribute("data-index", m[1]);
      root.appendChild(dot);
    }
    return root;
  };
  const tracker = new WodDotTracker(host, props);
  return { host, tracker };
}

describe("WodDotTracker", () => {
  it("renders the correct number of filled vs empty dots", async () => {
    const { tracker } = mountTracker({ value: 3, max: 5 });
    await tracker.mount();
    const html = tracker.root._html;
    const filled = (html.match(/is-filled/g) || []).length;
    expect(filled).toBe(3);
    expect(html).toMatch(/aria-valuenow="3"/);
    expect(html).toMatch(/aria-valuemax="5"/);
  });

  it("clamps value to [0, max]", async () => {
    const { tracker } = mountTracker({ value: 99, max: 5 });
    await tracker.mount();
    expect(tracker.root._html).toMatch(/aria-valuenow="5"/);
  });

  it("click on a dot fires onChange with the dot index", async () => {
    const onChange = vi.fn();
    const { tracker } = mountTracker({ value: 2, max: 5, onChange });
    await tracker.mount();
    // Find the dot with data-index="4" and dispatch a click
    const dot4 = tracker.root.children.find(c => c.getAttribute("data-index") === "4");
    expect(dot4).toBeTruthy();
    tracker.root.dispatchEvent({ type: "click", target: dot4 });
    expect(onChange).toHaveBeenCalledWith(4);
  });

  it("click on the current value clears (value - 1)", async () => {
    const onChange = vi.fn();
    const { tracker } = mountTracker({ value: 3, max: 5, onChange });
    await tracker.mount();
    const dot3 = tracker.root.children.find(c => c.getAttribute("data-index") === "3");
    tracker.root.dispatchEvent({ type: "click", target: dot3 });
    expect(onChange).toHaveBeenCalledWith(2);
  });

  it("disabled tracker ignores clicks", async () => {
    const onChange = vi.fn();
    const { tracker } = mountTracker({ value: 2, max: 5, disabled: true, onChange });
    await tracker.mount();
    const dot4 = tracker.root.children.find(c => c.getAttribute("data-index") === "4");
    tracker.root.dispatchEvent({ type: "click", target: dot4 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("ArrowUp increments, ArrowDown decrements, clamped", async () => {
    const onChange = vi.fn();
    const { tracker } = mountTracker({ value: 2, max: 5, onChange });
    await tracker.mount();
    tracker.root.dispatchEvent({ type: "keydown", key: "ArrowUp", target: tracker.root, preventDefault: () => {} });
    expect(onChange).toHaveBeenCalledWith(3);
    onChange.mockClear();
    tracker.root.dispatchEvent({ type: "keydown", key: "ArrowDown", target: tracker.root, preventDefault: () => {} });
    expect(onChange).toHaveBeenCalledWith(1);
  });

  it("ArrowUp at max does not fire onChange", async () => {
    const onChange = vi.fn();
    const { tracker } = mountTracker({ value: 5, max: 5, onChange });
    await tracker.mount();
    tracker.root.dispatchEvent({ type: "keydown", key: "ArrowUp", target: tracker.root, preventDefault: () => {} });
    expect(onChange).not.toHaveBeenCalled();
  });
});
