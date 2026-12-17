import { describe, it, expect, beforeEach } from 'vitest';
import { setEffectCatalog, availableEffects, searchEffects } from '../../../module/combat/domain/effect-catalog.js';

const E = (id, name, spheres, group, extra = {}) => ({ id, name, spheres, group, who: ["self"], base: { self: 1 }, mechanic: "narrative", ...extra });

beforeEach(() => setEffectCatalog({ effects: [
  E("spot", "Spot Weakness", { entropy: 1 }, "Entropy"),
  E("alter", "Alter Probability", { entropy: 2 }, "Entropy"),
  E("curse", "Curse of Misfortune", { entropy: 4 }, "Entropy"),
  E("fireball", "Fireball", { forces: 3, prime: 2 }, "Forces"),
  E("scan", "Scan Network", { correspondence: 2 }, "Correspondence", { keywords: ["hacking"] }),
] }));

describe("Effect search (a Trie, like merits)", () => {
  it("only Effects her Spheres and their levels allow", () => {
    expect(availableEffects({ entropy: 2, forces: 3 }).map((e) => e.id)).toEqual(["spot", "alter"]); // no Curse (Entropy 4), no Fireball (Prime 2)
  });

  it("finds by the start of any word of the name, the Sphere, the group or a keyword; every word must match", () => {
    const all = availableEffects({ entropy: 5, forces: 3, prime: 2, correspondence: 2 });
    expect(searchEffects(all, "weak").map((e) => e.id)).toEqual(["spot"]);
    expect(searchEffects(all, "entr").map((e) => e.id)).toEqual(["alter", "curse", "spot"]);
    expect(searchEffects(all, "prime").map((e) => e.id)).toEqual(["fireball"]);
    expect(searchEffects(all, "hack").map((e) => e.id)).toEqual(["scan"]);
    expect(searchEffects(all, "entropy cur").map((e) => e.id)).toEqual(["curse"]);
    expect(searchEffects(all, "zzz")).toEqual([]);
  });

  it("the name starting with what was typed comes first; the caster's own Sphere names work (Data)", () => {
    const all = availableEffects({ entropy: 5, correspondence: 2 });
    expect(searchEffects(all, "s").map((e) => e.id)).toEqual(["scan", "spot"]);
    const label = (k) => (k === "correspondence" ? "Data" : k);
    expect(searchEffects(all, "data", { sphereLabel: label }).map((e) => e.id)).toEqual(["scan"]);
    expect(searchEffects(all, "").length).toBe(all.length);
  });

  it("a search can't reach an Effect outside the list it's given", () => {
    expect(searchEffects(availableEffects({ entropy: 1 }), "curse")).toEqual([]);
  });
});
