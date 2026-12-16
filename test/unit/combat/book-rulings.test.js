/**
 * PROP-016 / 19-1 — Book rulings in the Effect catalog: HDYDT by default, the GM's pick wins,
 * no default when HDYDT contradicts itself. Inline catalog (the real one is private, ADR-018).
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  setEffectCatalog, findEffect, withRulings, rulingsFor, defaultRulingPick, castFromEffect,
  effectNeeds, availableEffects, BOOK_ORDER, setRememberedRulings, rememberedRulings, rememberPicks,
} from '../../../module/combat/domain/effect-catalog.js';

const CATALOG = {
  procedures: [
    { id: "mind-resist", key: "mindResist", label: "Resisting Mind magick",
      options: [
        { source: "core", value: "subtract", cite: "M 2423–2431", quote: "acts as a dodge" },
        { source: "HDYDT", value: "allOrNothing", cite: "HDYDT p.116", quote: "shrugs it off" },
      ] },
  ],
  effects: [
    { id: "blast", name: "Psychic Blast", spheres: { mind: 3 }, who: ["targets"], base: { others: 2 },
      mechanic: "damage", resist: "willpower", procedures: ["mind-resist"],
      rulings: [{ id: "blast-vulgar", label: "Is Psychic Blast vulgar?", options: [
        { source: "core", field: "vulgarity", value: "coincidental", cite: "S 500" },
        { source: "HDYDT", field: "vulgarity", value: "vulgar", cite: "HDYDT p.120" },
      ] }] },
    { id: "laptop", name: "Ward a Laptop", spheres: { matter: 4 }, who: ["targets"], base: { others: 2 }, mechanic: "narrative",
      rulings: [{ id: "laptop-matter", label: "Matter rank for a computer", options: [
        { source: "HDYDT", patch: { spheres: { matter: 4 } }, cite: "HDYDT p.98" },
        { source: "house", label: "House ruling", patch: { spheres: { matter: 3 } }, cite: "Project Lead" },
      ] }] },
    { id: "ward-extent", name: "Ward Extent", spheres: { prime: 2 }, who: ["area"], base: { others: 2 }, mechanic: "narrative",
      rulings: [{ id: "ward-extent-cost", label: "Ward extent cost", options: [
        { id: "text", source: "HDYDT", label: "HDYDT text", patch: { base: { others: 5 } }, cite: "HDYDT p.100" },
        { id: "chart", source: "HDYDT", label: "HDYDT chart", patch: { quintessence: 3 }, cite: "HDYDT p.101" },
      ] }] },
    { id: "plain", name: "Plain", spheres: { forces: 1 }, who: ["self"], base: { self: 1 }, mechanic: "narrative" },
  ],
};

beforeEach(() => { setEffectCatalog(CATALOG); setRememberedRulings({}); });

describe("defaults follow the book order (HDYDT first)", () => {
  it("BOOK_ORDER puts HDYDT before BoS, core and house rulings", () => {
    expect(BOOK_ORDER).toEqual(["HDYDT", "BoS", "core", "house"]);
  });

  it("picks HDYDT over core, and over a house ruling", () => {
    expect(defaultRulingPick(findEffect("blast").rulings[0])).toBe("HDYDT");
    expect(defaultRulingPick(findEffect("laptop").rulings[0])).toBe("HDYDT");
  });

  it("has no default when HDYDT contradicts itself — the GM must pick", () => {
    const r = withRulings(findEffect("ward-extent"));
    expect(r._rulings[0]).toMatchObject({ default: null, picked: null, pending: true });
    expect(castFromEffect(findEffect("ward-extent"), { prime: 2 }, { onSelf: false, area: true }).effect.rulingsPending).toBe(true);
  });
});

describe("applying a ruling", () => {
  it("the default patches the Effect (Psychic Blast is vulgar under HDYDT)", () => {
    const cast = castFromEffect(findEffect("blast"), { mind: 3 }, { onSelf: false });
    expect(cast.effect.vulgarity).toBe("vulgar");
    expect(cast.effect.rulingsPending).toBe(false);
    expect(cast.effect.rulings[0]).toMatchObject({ id: "blast-vulgar", picked: "HDYDT", default: "HDYDT" });
  });

  it("the GM's pick wins over the default", () => {
    const cast = castFromEffect(findEffect("blast"), { mind: 3 }, { onSelf: false, picks: { "blast-vulgar": "core" } });
    expect(cast.effect.vulgarity).toBe("coincidental");
    expect(cast.effect.rulings[0].picked).toBe("core");
  });

  it("an unknown pick falls back to the default", () => {
    expect(castFromEffect(findEffect("blast"), { mind: 3 }, { onSelf: false, picks: { "blast-vulgar": "nope" } }).effect.vulgarity).toBe("vulgar");
  });

  it("a pick changes the Spheres and the successes", () => {
    expect(castFromEffect(findEffect("laptop"), { matter: 3 }, { onSelf: false, picks: { "laptop-matter": "house" } }).spheres).toEqual({ matter: 3 });
    expect(effectNeeds(findEffect("ward-extent"), { onSelf: false, area: true, picks: { "ward-extent-cost": "text" } }).base).toBe(5);
    expect(effectNeeds(findEffect("ward-extent"), { onSelf: false, area: true, picks: { "ward-extent-cost": "chart" } }).base).toBe(2);
  });

  it("each option carries its citation and label for the GM", () => {
    const opts = withRulings(findEffect("laptop"))._rulings[0].options;
    expect(opts.map((o) => [o.id, o.label, o.cite])).toEqual([["HDYDT", "HDYDT", "HDYDT p.98"], ["house", "House ruling", "Project Lead"]]);
  });
});

describe("shared procedure rulings", () => {
  it("an Effect names the procedures it uses; the pick lands in effect.procedures", () => {
    expect(rulingsFor(findEffect("blast")).map((r) => r.id)).toEqual(["blast-vulgar", "mind-resist"]);
    expect(castFromEffect(findEffect("blast"), { mind: 3 }, { onSelf: false }).effect.procedures).toEqual({ mindResist: "allOrNothing" });
    expect(castFromEffect(findEffect("blast"), { mind: 3 }, { onSelf: false, picks: { "mind-resist": "core" } }).effect.procedures).toEqual({ mindResist: "subtract" });
  });
});

describe("no rulings, no change", () => {
  it("an Effect without rulings is returned as-is", () => {
    const e = findEffect("plain");
    expect(withRulings(e)).toBe(e);
    expect(castFromEffect(e, { forces: 1 }).effect.rulings).toBeUndefined();
  });
});

describe("availability", () => {
  it("a caster who meets only the house ruling's Spheres can still pick the Effect (the GM decides)", () => {
    expect(availableEffects({ matter: 3 }).map((e) => e.id)).toContain("laptop");
    expect(availableEffects({ matter: 2 }).map((e) => e.id)).not.toContain("laptop");
  });
});

describe("remembered for this world (19-3)", () => {
  it("a remembered pick replaces the default, and says so", () => {
    setRememberedRulings({ "blast-vulgar": { pick: "core", label: "Is Psychic Blast vulgar?", optionLabel: "core" } });
    const cast = castFromEffect(findEffect("blast"), { mind: 3 }, { onSelf: false });
    expect(cast.effect.vulgarity).toBe("coincidental");
    expect(cast.effect.rulings[0]).toMatchObject({ picked: "core", default: "HDYDT", remembered: true });
  });

  it("the GM's pick for one cast still beats the remembered one", () => {
    setRememberedRulings({ "blast-vulgar": { pick: "core" } });
    const cast = castFromEffect(findEffect("blast"), { mind: 3 }, { onSelf: false, picks: { "blast-vulgar": "HDYDT" } });
    expect(cast.effect.vulgarity).toBe("vulgar");
    expect(cast.effect.rulings[0].remembered).toBe(false);
  });

  it("a remembered pick settles a self-contradiction; an unknown remembered option is ignored", () => {
    setRememberedRulings({ "ward-extent-cost": { pick: "chart" } });
    expect(withRulings(findEffect("ward-extent"))._rulings[0]).toMatchObject({ picked: "chart", pending: false });
    setRememberedRulings({ "ward-extent-cost": { pick: "gone" } });
    expect(withRulings(findEffect("ward-extent"))._rulings[0]).toMatchObject({ picked: null, pending: true });
  });

  it("rememberPicks adds one cast's picks (with labels for the settings list) and keeps the others", () => {
    const effect = castFromEffect(findEffect("laptop"), { matter: 3 }, { onSelf: false, picks: { "laptop-matter": "house" } }).effect;
    const map = rememberPicks(effect, { other: { pick: "x" } });
    expect(map).toEqual({ other: { pick: "x" }, "laptop-matter": { pick: "house", label: "Matter rank for a computer", optionLabel: "House ruling" } });
  });

  it("pending rulings aren't remembered", () => {
    const effect = castFromEffect(findEffect("ward-extent"), { prime: 2 }, { onSelf: false, area: true }).effect;
    expect(rememberPicks(effect, {})).toEqual({});
  });

  it("forgetting returns to the book order", () => {
    setRememberedRulings({ "blast-vulgar": { pick: "core" } });
    setRememberedRulings({});
    expect(rememberedRulings()).toEqual({});
    expect(castFromEffect(findEffect("blast"), { mind: 3 }, { onSelf: false }).effect.vulgarity).toBe("vulgar");
  });
});
