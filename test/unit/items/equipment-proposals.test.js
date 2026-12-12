import { describe, it, expect } from 'vitest';
import {
  blankItemData, proposalProblem, makeProposal, pendingProposals, decideProposal, approvedLibraryData,
  HISTORY_SIZE, GEAR_KINDS,
} from '../../../module/items/equipment-proposals.js';
import { planImport, libraryItemData } from '../../../module/items/equipment-library.js';

describe("Equipment proposals — rules (STORY-13.4)", () => {
  it("blank forms per type and gear kind", () => {
    expect(blankItemData("weapon").system).toMatchObject({ damage: "1", difficulty: 6 });
    expect(blankItemData("armor").system).toMatchObject({ rating: 1 });
    expect(blankItemData("gear", "sight").system).toMatchObject({ subtype: "sight", difficulty_mod: -1, aim_turns: 1 });
    expect(blankItemData("gear", "nonsense").system.subtype).toBe("gear");
    expect(GEAR_KINDS).toEqual(["gear", "ammo", "sight", "explosive", "toxin", "vehicle"]);
  });

  it("a proposal needs a name and a valid type", () => {
    expect(proposalProblem({ name: " ", type: "weapon" })).toBe("NeedName");
    expect(proposalProblem({ name: "Pipe gun", type: "spell" })).toBe("BadType");
    expect(proposalProblem({ name: "Pipe gun", type: "weapon" })).toBeNull();
  });

  it("pending proposals across actors, oldest first", () => {
    const a = makeProposal({ data: { name: "A", type: "weapon" }, by: "u1", at: 20, id: "a" });
    const b = makeProposal({ data: { name: "B", type: "gear" }, by: "u2", at: 10, id: "b" });
    const done = { ...makeProposal({ data: { name: "C", type: "gear" }, by: "u2", at: 5, id: "c" }), status: "approved" };
    const list = pendingProposals([{ id: "x", name: "Raiden", proposals: [a] }, { id: "y", name: "Vera", proposals: [b, done] }]);
    expect(list.map(e => [e.actorName, e.proposal.id])).toEqual([["Vera", "b"], ["Raiden", "a"]]);
  });

  it("deciding moves it to a short history", () => {
    const p = makeProposal({ data: { name: "A", type: "weapon" }, by: "u1", at: 1, id: "a" });
    const old = Array.from({ length: HISTORY_SIZE }, (_, i) => ({ id: `h${i}` }));
    const { list, history, proposal } = decideProposal([p], old, "a", "denied", { by: "GM", at: 9 });
    expect(list).toEqual([]);
    expect(proposal.id).toBe("a");
    expect(history).toHaveLength(HISTORY_SIZE);
    expect(history[0]).toMatchObject({ id: "a", name: "A", status: "denied", decidedBy: "GM" });
    expect(decideProposal([p], [], "zzz", "denied").proposal).toBeNull();
  });

  it("approved items are custom library entries the M20 import never touches", () => {
    const p = makeProposal({ data: { name: "Pipe gun", type: "weapon", system: { damage: "4/L", equipped: true } }, by: "u1", byName: "Ana", at: 1 });
    const data = approvedLibraryData(p);
    expect(data).toMatchObject({ name: "Pipe gun", type: "weapon", system: { damage: "4/L", equipped: false } });
    expect(data.flags.wodsystem.library).toMatchObject({ source: "custom", proposedBy: "Ana" });
    const plan = planImport([{ _id: "c1", ...data }], [libraryItemData("weapon", { id: "g", name: "Glock", system: {} })]);
    expect(plan.custom).toBe(1);
  });
});
