import { describe, it, expect } from 'vitest';
import { reachNeeds, reachable, mergeSpheres, highestOther, fringeModifier, withFringe } from '../../../module/combat/domain/target-reach.js';

describe("reaching a target (M20 p.543; M20 Spheres Correspondence; HDYDT p.54)", () => {
  it("in sight: nothing more; out of sight: Correspondence at least the highest other Sphere", () => {
    expect(reachNeeds({ inSight: true, adjacent: false, yards: 20, highest: 3 })).toEqual({});
    expect(reachNeeds({ inSight: false, highest: 3 })).toEqual({ correspondence: 3 });
    expect(reachNeeds({ self: true, inSight: false, highest: 3 })).toEqual({});
  });
  it("sharing a perception: touch nothing, a yard or two Mind 2, farther Correspondence 2 too", () => {
    expect(reachNeeds({ sensory: true, adjacent: true })).toEqual({});
    expect(reachNeeds({ sensory: true, adjacent: false, yards: 2 })).toEqual({ mind: 2 });
    expect(reachNeeds({ sensory: true, adjacent: false, yards: 10 })).toEqual({ mind: 2, correspondence: 2 });
    expect(reachNeeds({ sensory: true, adjacent: false, yards: 10, inSight: false, highest: 1 })).toEqual({ mind: 2, correspondence: 2 });
  });
  it("who she can reach with her Spheres", () => {
    const r = reachable([{ id: "a", adjacent: true }, { id: "b", adjacent: false, yards: 2 }, { id: "c", inSight: false }],
      { spheres: { entropy: 1 }, sensory: true, ratings: { entropy: 2, mind: 1 } });
    expect(r.map((x) => [x.id, x.ok])).toEqual([["a", true], ["b", false], ["c", false]]);
    expect(mergeSpheres({ mind: 1 }, { mind: 2, forces: 1 })).toEqual({ mind: 2, forces: 1 });
    expect(highestOther({ correspondence: 4, forces: 2 })).toBe(2);
  });
});

describe("a target on the fringes of the senses (M20 p.543)", () => {
  it("+1 when the GM says so; nothing with Correspondence 3 or more", () => {
    expect(fringeModifier(false, {})).toBeNull();
    expect(fringeModifier(true, { correspondence: 2 })).toMatchObject({ value: 1 });
    expect(fringeModifier(true, { correspondence: 3 })).toBeNull();
    expect(withFringe({ extraModifiers: [{ label: "x", value: 2 }] }, true, {}).extraModifiers).toHaveLength(2);
    const c = { spheres: { forces: 2 } };
    expect(withFringe(c, false, {})).toBe(c);
  });
});
