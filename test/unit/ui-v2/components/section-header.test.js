import { describe, it, expect, vi } from "vitest";
import { WodSectionHeader } from "../../../../module/ui-v2/components/section-header.js";
import { makeMockNode } from "../../../../module/ui-v2/wod-component.js";

function mountHeader(props = {}) {
  const host = makeMockNode("", { className: "host" });
  host._createRoot = (html) => makeMockNode(html, { className: "wod-section-header", parent: host });
  const hdr = new WodSectionHeader(host, props);
  return { host, hdr };
}

describe("WodSectionHeader", () => {
  it("renders title", async () => {
    const { hdr } = mountHeader({ title: "Equipment" });
    await hdr.mount();
    expect(hdr.root._html).toContain("Equipment");
  });

  it("renders count badge when count is a number", async () => {
    const { hdr } = mountHeader({ title: "Items", count: 7 });
    await hdr.mount();
    expect(hdr.root._html).toContain("wod-section-count");
    expect(hdr.root._html).toContain(">7<");
  });

  it("hides count badge when count undefined", async () => {
    const { hdr } = mountHeader({ title: "Items" });
    await hdr.mount();
    expect(hdr.root._html).not.toContain("wod-section-count");
  });

  it("aria-expanded reflects !collapsed on mount", async () => {
    const { hdr: a } = mountHeader({ title: "X", collapsed: false });
    await a.mount();
    expect(a.root.getAttribute("aria-expanded")).toBe("true");

    const { hdr: b } = mountHeader({ title: "Y", collapsed: true });
    await b.mount();
    expect(b.root.getAttribute("aria-expanded")).toBe("false");
  });

  it("click toggles collapsed state and fires onToggle", async () => {
    const onToggle = vi.fn();
    const { hdr } = mountHeader({ title: "X", collapsed: false, onToggle });
    await hdr.mount();
    hdr.root.dispatchEvent({ type: "click", target: hdr.root });
    expect(onToggle).toHaveBeenCalledWith(true);
    expect(hdr.root.getAttribute("aria-expanded")).toBe("false");
  });

  it("Enter key toggles", async () => {
    const onToggle = vi.fn();
    const { hdr } = mountHeader({ title: "X", collapsed: false, onToggle });
    await hdr.mount();
    hdr.root.dispatchEvent({ type: "keydown", key: "Enter", target: hdr.root, preventDefault: () => {} });
    expect(onToggle).toHaveBeenCalledWith(true);
  });

  it("Space key toggles", async () => {
    const onToggle = vi.fn();
    const { hdr } = mountHeader({ title: "X", collapsed: false, onToggle });
    await hdr.mount();
    hdr.root.dispatchEvent({ type: "keydown", key: " ", target: hdr.root, preventDefault: () => {} });
    expect(onToggle).toHaveBeenCalledWith(true);
  });

  it("non-toggle key does not fire onToggle", async () => {
    const onToggle = vi.fn();
    const { hdr } = mountHeader({ title: "X", collapsed: false, onToggle });
    await hdr.mount();
    hdr.root.dispatchEvent({ type: "keydown", key: "Tab", target: hdr.root, preventDefault: () => {} });
    expect(onToggle).not.toHaveBeenCalled();
  });
});
