import { describe, it, expect, vi, beforeEach } from "vitest";
import { WodStatRow } from "../../../../module/ui-v2/components/stat-row.js";
import { WodPopoverButton } from "../../../../module/ui-v2/components/popover-button.js";
import { makeMockNode } from "../../../../module/ui-v2/wod-component.js";

function mountRow(props = {}) {
  const host = makeMockNode("", { className: "host" });
  // Build a root that pre-creates the slot children that WodStatRow's render output requires
  host._createRoot = (html) => {
    const root = makeMockNode(html, { className: "wod-stat-row", parent: host });
    // Children: label span (skipped), dots slot, popover slot (only if html includes it)
    const dotsSlot = makeMockNode("", { className: "wod-stat-dots", parent: root });
    dotsSlot.setAttribute("data-slot", "dots");
    // Mock the dots slot's _createRoot for the dot tracker mount
    dotsSlot._createRoot = (h) => {
      const dt = makeMockNode(h, { className: "wod-dot-tracker", parent: dotsSlot });
      const re = /data-index="(\d+)"/g;
      let m;
      while ((m = re.exec(h))) {
        const dot = makeMockNode("", { className: "wod-dot", parent: dt });
        dot.setAttribute("data-index", m[1]);
        dt.appendChild(dot);
      }
      return dt;
    };
    root.appendChild(dotsSlot);
    if (html.includes('data-slot="popover"')) {
      const popSlot = makeMockNode("", { className: "wod-stat-popover", parent: root });
      popSlot.setAttribute("data-slot", "popover");
      popSlot._createRoot = (h) => makeMockNode(h, { className: "wod-popover-button", parent: popSlot });
      root.appendChild(popSlot);
    }
    return root;
  };
  const row = new WodStatRow(host, props);
  return { host, row };
}

beforeEach(() => { WodPopoverButton._openInstance = null; });

describe("WodStatRow", () => {
  it("renders without popover button when value < 4 and not specialty-required", async () => {
    const { row } = mountRow({ label: "Strength", value: 2, specialties: [] });
    await row.mount();
    expect(row._showPopoverButton).toBe(false);
    expect(row.root._html).not.toContain('data-slot="popover"');
  });

  it("renders WITH popover button when value >= 4", async () => {
    const { row } = mountRow({ label: "Strength", value: 4, specialties: ["Wrestling"] });
    await row.mount();
    expect(row._showPopoverButton).toBe(true);
    expect(row._popover).toBeTruthy();
    expect(row.root._html).toContain('data-slot="popover"');
  });

  it("renders WITH popover button when specialtyRequired (value 1)", async () => {
    const { row } = mountRow({ label: "Martial Arts", value: 1, specialties: [], specialtyRequired: true });
    await row.mount();
    expect(row._showPopoverButton).toBe(true);
  });

  it("required-but-empty state set when specialtyRequired+value>0 with no specialties", async () => {
    const { row } = mountRow({ label: "Martial Arts", value: 3, specialties: [], specialtyRequired: true });
    await row.mount();
    expect(row._requiredButEmpty).toBe(true);
    expect(row.root._html).toContain("is-required-but-empty");
  });

  it("required-but-empty NOT set when specialties present", async () => {
    const { row } = mountRow({ label: "Martial Arts", value: 3, specialties: ["Karate"], specialtyRequired: true });
    await row.mount();
    expect(row._requiredButEmpty).toBe(false);
  });

  it("dot-tracker child is mounted with correct value", async () => {
    const { row } = mountRow({ label: "Stamina", value: 3, max: 5 });
    await row.mount();
    expect(row._dotTracker).toBeTruthy();
    expect(row._dotTracker.props.value).toBe(3);
    expect(row._dotTracker.props.max).toBe(5);
  });

  it("dot-tracker onChange propagates through stat-row props.onChange", async () => {
    const onChange = vi.fn();
    const { row } = mountRow({ label: "Strength", value: 2, onChange });
    await row.mount();
    // Trigger the dot tracker's onChange directly
    row._dotTracker.props.onChange(4);
    expect(onChange).toHaveBeenCalledWith(4);
  });

  it("popover label shows specialty count when 2+", async () => {
    const { row } = mountRow({ label: "Brawl", value: 4, specialties: ["Wrestling", "Throws", "Submissions"] });
    await row.mount();
    expect(row._popover.props.label).toBe("Wrestling (+2)");
  });

  it("popover label shows asterisk hint when required and empty", async () => {
    const { row } = mountRow({ label: "Martial Arts", value: 2, specialties: [], specialtyRequired: true });
    await row.mount();
    expect(row._popover.props.label).toContain("*");
  });

  it("unmount tears down child components", async () => {
    const { row } = mountRow({ label: "Strength", value: 5, specialties: ["Lifting"] });
    await row.mount();
    expect(row._dotTracker).toBeTruthy();
    expect(row._popover).toBeTruthy();
    row.unmount();
    expect(row._dotTracker).toBe(null);
    expect(row._popover).toBe(null);
  });
});
