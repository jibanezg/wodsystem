/**
 * STORY-14.2 — GM Disguise on the map and in the combat tracker: each client draws a disguised
 * ally its own way (monster picture / name, hostile border and turn marker, no bars, no target
 * dots that give the other player away); the owner and the GM see the real character; switching
 * redraws on every client.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

foundry.applications ??= {};
foundry.applications.api ??= {};
foundry.applications.api.ApplicationV2 ??= class { render() {} close() {} };
foundry.applications.api.HandlebarsApplicationMixin ??= (c) => c;
// Foundry's own tracker row (the shared mock's CombatTracker has none)
globalThis.CombatTracker.prototype._prepareTurnContext ??= async function (_c, combatant) {
  return { id: combatant.id, name: combatant.name, img: "real.png", resource: 7, isOwner: true };
};

const { makeDisguiseToken, hiddenTargeters } = await import('../../module/disguise/disguise-token.js');
const { Disguise, touchesFlag } = await import('../../module/disguise/disguise.js');
const { WodCombatTracker } = await import('../../module/combat/wod-combat-tracker.js');

const GM = { id: "gm", isGM: true, color: 0 };
const ANA = { id: "ana", isGM: false, color: 0xff0000 }; // owns Raiden
const BEN = { id: "ben", isGM: false, color: 0x00ff00 }; // owns Vera

function makeActor(id, name, owner, look) {
  return {
    id, name, img: `${id}.png`, flags: { wodsystem: look ? { disguise: look } : {} },
    getFlag(s, k) { return this.flags[s]?.[k]; },
    testUserPermission: (u, level) => level === "OWNER" && u.id === owner,
  };
}
function makeDoc(actor, on) {
  return { id: `t-${actor.id}`, name: actor.name, actor, actorId: actor.id, actorLink: true, disposition: 1,
    texture: { src: `${actor.id}-token.png` }, flags: { wodsystem: on ? { disguised: true } : {} },
    getFlag(s, k) { return this.flags[s]?.[k]; } };
}

/** A stand-in for Foundry's Token: records what it drew. */
class FakeToken {
  constructor(document) { this.document = document; this.targeted = new Set(); this.nameplate = { text: "" }; this.bars = { visible: true }; this.mesh = {}; this.pips = []; }
  get actor() { return this.document.actor; }
  async _draw() { this.texture = this.document.texture.src; this.mesh.texture = this.texture; }
  _refreshNameplate() { this.nameplate.text = this.document.name; }
  getDispositionColor() { return "PARTY"; }
  _refreshState() { this.bars.visible = true; }
  drawBars() { this.barsDrawn = true; }
  _drawTargetPips() { this.pips = [...this.targeted].filter(u => u !== game.user).map(u => u.id); }
}
const Token = makeDisguiseToken(FakeToken);

let raiden, vera, tr, tv;
beforeEach(() => {
  raiden = makeActor("raiden", "Raiden", "ana", { img: "ghoul.png", name: "Rotting Ghoul" });
  vera = makeActor("vera", "Vera", "ben", { img: "wraith.png", name: "Wraith" });
  tr = new Token(makeDoc(raiden, true));
  tv = new Token(makeDoc(vera, false));
  globalThis.canvas = { tokens: { placeables: [tr, tv] } };
  globalThis.CONFIG.Canvas = { dispositionColors: { HOSTILE: "HOSTILE" } };
  foundry.canvas ??= {};
  foundry.canvas.loadTexture = vi.fn(async (src) => `tex:${src}`);
  game.users = { contents: [GM, ANA, BEN] };
  game.i18n = { localize: (k) => k, format: (k) => k };
  game.wod = { disguise: Disguise };
});
const as = (user) => { game.user = user; };

describe("Map: what each player's screen draws", () => {
  it("another player sees the monster: picture, name, hostile border and turn marker, no bars", async () => {
    as(BEN);
    await tr._draw();
    tr._refreshNameplate();
    tr._refreshState();
    expect(tr.mesh.texture).toBe("tex:ghoul.png");
    expect(tr.nameplate.text).toBe("Rotting Ghoul");
    expect(tr.getDispositionColor()).toBe("HOSTILE");
    expect(tr.bars.visible).toBe(false);
    tr.drawBars();
    expect(tr.barsDrawn).toBeUndefined();
  });

  it("the owner and the GM see the real token", async () => {
    for (const user of [ANA, GM]) {
      as(user);
      const t = new Token(makeDoc(raiden, true));
      await t._draw();
      t._refreshNameplate();
      t._refreshState();
      expect(t.mesh.texture).toBe("raiden-token.png");
      expect(t.nameplate.text).toBe("Raiden");
      expect(t.getDispositionColor()).toBe("PARTY");
      expect(t.bars.visible).toBe(true);
    }
  });

  it("switched off: everyone sees the real token", async () => {
    as(BEN);
    const t = new Token(makeDoc(raiden, false));
    await t._draw();
    expect(t.mesh.texture).toBe("raiden-token.png");
  });

  it("Ana's target dot on Vera is hidden from Ben (it would show Ana's colour), others' stay", () => {
    as(BEN);
    tv.targeted = new Set([ANA, GM, BEN]);
    tv._drawTargetPips();
    expect(tv.pips).toEqual(["gm"]);
    expect([...tv.targeted]).toEqual([ANA, GM, BEN]); // the real set is put back
    as(ANA);
    tv._drawTargetPips();
    expect(tv.pips).toEqual(["gm", "ben"]);
  });

  it("hiddenTargeters: only players owning a token disguised to this viewer", () => {
    as(BEN);
    expect([...hiddenTargeters([tr, tv], BEN, [GM, ANA, BEN], (t) => Disguise.viewOf(t))]).toEqual([ANA]);
    expect([...hiddenTargeters([tr, tv], ANA, [GM, ANA, BEN], (t) => Disguise.viewOf(t, ANA))]).toEqual([]);
  });
});

describe("Switching redraws on every client", () => {
  it("touchesFlag sees a switch / look being set or removed", () => {
    expect(touchesFlag({ flags: { wodsystem: { disguised: true } } }, "disguised")).toBe(true);
    expect(touchesFlag({ flags: { wodsystem: { "-=disguised": null } } }, "disguised")).toBe(true);
    expect(touchesFlag({ x: 5 }, "disguised")).toBe(false);
    expect(touchesFlag({ flags: { wodsystem: { disguise: {} } } }, "disguised")).toBe(false);
  });

  it("the token update hook redraws that token and refreshes the tracker", () => {
    const hooks = {};
    const realOn = globalThis.Hooks.on;
    globalThis.Hooks.on = (name, fn) => { (hooks[name] ??= []).push(fn); };
    globalThis.ui = { combat: { render: vi.fn() }, notifications: { warn: vi.fn(), info: vi.fn() } };
    try {
      Disguise.registerHooks();
    } finally {
      globalThis.Hooks.on = realOn;
    }
    const redraw = vi.fn();
    const doc = { object: { renderFlags: { set: redraw } } };
    hooks.updateToken.forEach(fn => fn(doc, { flags: { wodsystem: { "-=disguised": null } } }));
    expect(redraw).toHaveBeenCalledWith({ redraw: true });
    expect(ui.combat.render).toHaveBeenCalled();
    redraw.mockClear();
    hooks.updateToken.forEach(fn => fn(doc, { x: 100 }));
    expect(redraw).not.toHaveBeenCalled();
  });
});

describe("Combat tracker", () => {
  const combatant = (doc) => ({ id: `c-${doc.id}`, name: doc.name, token: doc });

  it("lists a disguised ally as the monster, without their resource, for other players", async () => {
    as(BEN);
    const tracker = Object.create(WodCombatTracker.prototype);
    const row = await tracker._prepareTurnContext({}, combatant(tr.document), 0);
    expect(row).toMatchObject({ name: "Rotting Ghoul", img: "ghoul.png", resource: null, isOwner: false });
  });

  it("the owner and the GM see the real row", async () => {
    const tracker = Object.create(WodCombatTracker.prototype);
    for (const user of [ANA, GM]) {
      as(user);
      expect(await tracker._prepareTurnContext({}, combatant(tr.document), 0)).toMatchObject({ name: "Raiden", img: "real.png", resource: 7 });
    }
  });
});
