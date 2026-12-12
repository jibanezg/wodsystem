import { describe, it, expect, vi } from "vitest";

// The panel extends Foundry's ApplicationV2 — stub just enough to import it
vi.stubGlobal("foundry", { applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (c) => c } } });

const { WodActionPalettePanel } = await import("../../../module/combat/ui/wod-action-palette-panel.js");
const { WodRollAdjustDialog } = await import("../../../module/combat/ui/wod-roll-adjust-dialog.js");

describe("Split dice − / + (moveDie): the total never changes, 1 die minimum each", () => {
  it("+ takes a die from the next action that can spare one", () => {
    expect(WodActionPalettePanel.moveDie([2, 2], 0, 1)).toEqual([3, 1]);
    expect(WodActionPalettePanel.moveDie([2, 1, 2], 0, 1)).toEqual([3, 1, 1]);
    expect(WodActionPalettePanel.moveDie([2, 3], 1, 1)).toEqual([1, 4]);
  });
  it("− gives a die to the next action", () => {
    expect(WodActionPalettePanel.moveDie([3, 1], 0, -1)).toEqual([2, 2]);
    expect(WodActionPalettePanel.moveDie([1, 3], 1, -1)).toEqual([2, 2]);
  });
  it("never below 1 die: null", () => {
    expect(WodActionPalettePanel.moveDie([3, 1], 0, 1)).toBeNull();
    expect(WodActionPalettePanel.moveDie([1, 3], 0, -1)).toBeNull();
    expect(WodActionPalettePanel.moveDie([4], 0, 1)).toBeNull();
  });
  it("actions that roll nothing take no dice", () => {
    expect(WodActionPalettePanel.moveDie([3, 0, 1], 2, 1, [true, false, true])).toEqual([2, 0, 2]);
    expect(WodActionPalettePanel.moveDie([3, 0], 1, 1, [true, false])).toBeNull();
  });
});

describe("Roll bonus − / + (step): stays within the limits", () => {
  it("player dice: 0 … 10", () => {
    expect(WodRollAdjustDialog.step(0, -1, 0, 10)).toBe(0);
    expect(WodRollAdjustDialog.step(2, 1, 0, 10)).toBe(3);
  });
  it("player difficulty: only lower (−3 … 0)", () => {
    expect(WodRollAdjustDialog.step(0, 1, -3, 0)).toBe(0);
    expect(WodRollAdjustDialog.step(-3, -1, -3, 0)).toBe(-3);
    expect(WodRollAdjustDialog.step(0, -1, -3, 0)).toBe(-1);
  });
});
