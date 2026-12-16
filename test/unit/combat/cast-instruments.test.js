/**
 * The cast window's instruments: items flagged as instruments plus the names on the sheet's Focus list.
 */
import { describe, it, expect } from 'vitest';
import { castInstruments, fastCastExempt } from '../../../module/combat/actions/cast-effect-action.js';

const snap = (focusInstruments = [], items = []) => ({ system: { focusInstruments }, items, capabilities: {} });
const sword = { _id: "sw", name: "Katana", system: { weapon_category: "melee-blade" } };
const device = { _id: "dev", name: "Device", system: { instrument: { isInstrument: true, isUnique: true } } };

describe("castInstruments", () => {
  it("lists the sheet's instruments, skipping blanks and repeats", () => {
    const list = castInstruments(snap(["Wand", "", "  ", "wand", "Chalice"]));
    expect(list.map((i) => i.name)).toEqual(["Wand", "Chalice"]);
    expect(list[0]).toMatchObject({ id: "focus:wand", fromSheet: true, isPersonalized: false, isUnique: false });
  });

  it("a sheet name matching an instrument item is that item, not a second entry", () => {
    const list = castInstruments(snap(["device", "Wand"], [device]));
    expect(list.map((i) => i.id)).toEqual(["dev", "focus:wand"]);
    expect(list[0].isUnique).toBe(true);
  });

  it("a sheet instrument naming an owned weapon is a weapon instrument (no fast-casting +1)", () => {
    const s = snap(["Katana"], [sword]);
    expect(castInstruments(s)[0].isWeapon).toBe(true);
    expect(fastCastExempt(s, { instrumentIds: ["focus:katana"] })).toBe(true);
    expect(fastCastExempt(s, { instrumentIds: [] })).toBe(false);
  });

  it("no sheet list (older actors, non-mages) is fine", () => {
    expect(castInstruments({ items: [] })).toEqual([]);
  });
});
