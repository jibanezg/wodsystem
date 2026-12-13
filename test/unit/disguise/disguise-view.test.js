/**
 * STORY-14.1 — the one rule for what each viewer sees (PROP-011).
 */
import { viewOf, viewOfActor, lookOf, isSwitchedOn, FALLBACK_IMG } from '../../../module/disguise/disguise-view.js';

const GM = { id: "gm", isGM: true };
const ANA = { id: "ana", isGM: false };   // owns Raiden
const BEN = { id: "ben", isGM: false };   // owns Vera

const actor = (id, name, owners, look = null) => ({
  id, name, img: `${id}.png`, ownership: { default: 0, ...Object.fromEntries(owners.map(u => [u, 3])) },
  prototypeToken: { texture: { src: `${id}-token.png` }, disposition: 1 },
  flags: { wodsystem: look ? { disguise: look } : {} },
  testUserPermission(user, level) { return level === "OWNER" && (this.ownership[user.id] ?? this.ownership.default) >= 3; },
});
const token = (a, on, extra = {}) => ({
  id: `t-${a.id}`, name: a.name, actor: a, actorId: a.id, actorLink: true, disposition: 1,
  texture: { src: `${a.id}-token.png` }, flags: { wodsystem: on ? { disguised: true } : {} }, ...extra,
});

const ghoul = { img: "ghoul.png", name: "Rotting Ghoul" };

describe("viewOf — who sees the monster", () => {
  const raiden = actor("raiden", "Raiden", ["ana"], ghoul);
  const t = token(raiden, true);

  it("other players see the monster look, as hostile", () => {
    expect(viewOf(t, BEN)).toEqual({ name: "Rotting Ghoul", img: "ghoul.png", disposition: -1, disguised: true, gmMarker: false });
  });

  it("the owner sees their own character", () => {
    expect(viewOf(t, ANA)).toMatchObject({ name: "Raiden", img: "raiden-token.png", disposition: 1, disguised: false });
  });

  it("the GM sees the truth, with the mask marker", () => {
    expect(viewOf(t, GM)).toMatchObject({ name: "Raiden", disguised: false, gmMarker: true });
  });

  it("switched off, or no look set: everyone sees the real character", () => {
    expect(viewOf(token(raiden, false), BEN)).toMatchObject({ name: "Raiden", disguised: false });
    expect(viewOf(token(actor("x", "Vera", ["ben"]), true), ANA)).toMatchObject({ name: "Vera", disguised: false });
  });

  it("a look without a name or picture never shows the real one", () => {
    const onlyImg = token(actor("v", "Vera", ["ben"], { img: "bat.png", name: "" }), true);
    expect(viewOf(onlyImg, ANA, { fallbackName: "Unknown creature" })).toMatchObject({ name: "Unknown creature", img: "bat.png" });
    const onlyName = token(actor("v", "Vera", ["ben"], { img: "", name: "Shade" }), true);
    expect(viewOf(onlyName, ANA)).toMatchObject({ name: "Shade", img: FALLBACK_IMG });
  });

  it("two-way: both disguised, each sees the other as a monster and themselves as usual", () => {
    const vera = actor("vera", "Vera", ["ben"], { img: "wraith.png", name: "Wraith" });
    const tr = token(raiden, true), tv = token(vera, true);
    expect(viewOf(tr, BEN).name).toBe("Rotting Ghoul");
    expect(viewOf(tv, ANA).name).toBe("Wraith");
    expect(viewOf(tr, ANA).name).toBe("Raiden");
    expect(viewOf(tv, BEN).name).toBe("Vera");
  });

  it("an unlinked token's own (synthetic) actor carries the look", () => {
    const synthetic = actor("goon", "Goon", ["ana"], ghoul);
    expect(viewOf(token(synthetic, true, { actorLink: false }), BEN).name).toBe("Rotting Ghoul");
  });

  it("works on a Token (placeable) as well as a TokenDocument", () => {
    expect(viewOf({ document: t }, BEN).disguised).toBe(true);
  });
});

describe("viewOfActor — speakers and sheets", () => {
  const raiden = actor("raiden", "Raiden", ["ana"], ghoul);
  it("disguised when one of the actor's tokens in the scene is", () => {
    expect(viewOfActor(raiden, BEN, [token(raiden, true)])).toMatchObject({ name: "Rotting Ghoul", disguised: true });
    expect(viewOfActor(raiden, BEN, [token(raiden, false)])).toMatchObject({ name: "Raiden", disguised: false });
    expect(viewOfActor(raiden, BEN, [])).toMatchObject({ name: "Raiden", img: "raiden.png" });
  });
  it("another actor's unlinked token of the same base actor doesn't count", () => {
    const other = actor("raiden", "Raiden", ["ana"], ghoul);
    expect(viewOfActor(raiden, BEN, [token(other, true, { actorLink: false })]).disguised).toBe(false);
  });
});

describe("flags", () => {
  it("lookOf / isSwitchedOn read the flags (and getFlag when there)", () => {
    expect(lookOf({ getFlag: () => ({ img: " a.png ", name: "" }) })).toEqual({ img: "a.png", name: "" });
    expect(lookOf({ flags: { wodsystem: { disguise: { img: "", name: "" } } } })).toBeNull();
    expect(isSwitchedOn({ getFlag: () => true })).toBe(true);
    expect(isSwitchedOn({ flags: { wodsystem: { disguised: "yes" } } })).toBe(false);
  });
});
