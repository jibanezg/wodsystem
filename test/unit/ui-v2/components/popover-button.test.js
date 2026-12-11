import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { WodPopoverButton } from "../../../../module/ui-v2/components/popover-button.js";
import { makeMockNode } from "../../../../module/ui-v2/wod-component.js";

function mountButton(props = {}) {
  const host = makeMockNode("", { className: "host" });
  host._createRoot = (html) => makeMockNode(html, { className: "wod-popover-button", parent: host });
  const btn = new WodPopoverButton(host, props);
  return { host, btn };
}

beforeEach(() => {
  WodPopoverButton._openInstance = null;
});

afterEach(() => {
  WodPopoverButton._openInstance = null;
});

describe("WodPopoverButton", () => {
  it("starts closed; aria-expanded is false", async () => {
    const { btn } = mountButton({ label: "Edit" });
    await btn.mount();
    expect(btn.isOpen).toBe(false);
    expect(btn.root.getAttribute("aria-expanded")).toBe("false");
  });

  it("clicking opens the popover and fires onOpen", async () => {
    const onOpen = vi.fn();
    const { btn } = mountButton({ label: "Edit", onOpen });
    await btn.mount();
    btn.root.dispatchEvent({ type: "click", target: btn.root });
    expect(btn.isOpen).toBe(true);
    expect(btn.root.getAttribute("aria-expanded")).toBe("true");
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("clicking again closes the popover and fires onClose", async () => {
    const onClose = vi.fn();
    const { btn } = mountButton({ label: "Edit", onClose });
    await btn.mount();
    btn.root.dispatchEvent({ type: "click", target: btn.root });
    btn.root.dispatchEvent({ type: "click", target: btn.root });
    expect(btn.isOpen).toBe(false);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("single-popover policy: opening B closes A", async () => {
    const closeA = vi.fn();
    const { btn: a } = mountButton({ label: "A", onClose: closeA });
    const { btn: b } = mountButton({ label: "B" });
    await a.mount();
    await b.mount();
    a.open();
    expect(WodPopoverButton._openInstance).toBe(a);
    b.open();
    expect(WodPopoverButton._openInstance).toBe(b);
    expect(a.isOpen).toBe(false);
    expect(closeA).toHaveBeenCalledOnce();
  });

  it("close() is idempotent (calling twice doesn't fire onClose twice)", async () => {
    const onClose = vi.fn();
    const { btn } = mountButton({ label: "Edit", onClose });
    await btn.mount();
    btn.open();
    btn.close();
    btn.close();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("unmount closes an open popover", async () => {
    const onClose = vi.fn();
    const { btn } = mountButton({ label: "Edit", onClose });
    await btn.mount();
    btn.open();
    btn.unmount();
    expect(onClose).toHaveBeenCalledOnce();
    expect(WodPopoverButton._openInstance).toBe(null);
  });

  it("renders icon when icon prop is set", async () => {
    const { btn } = mountButton({ label: "Edit", icon: "fas fa-edit" });
    await btn.mount();
    expect(btn.root._html).toContain("fas fa-edit");
  });

  it("renders without icon when icon prop is absent", async () => {
    const { btn } = mountButton({ label: "Edit" });
    await btn.mount();
    expect(btn.root._html).not.toContain("wod-popover-icon");
  });
});
