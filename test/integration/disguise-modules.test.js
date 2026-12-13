/**
 * STORY-14.4 — GM Disguise in the world's active modules that show names / pictures:
 * Combat Tracker Dock (portrait class handed to systems on `combat-tracker-dock-init`) and
 * Image Hover (character art on token hover). Stand-ins mirror the modules' own code paths.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

foundry.applications ??= {};
foundry.applications.api ??= {};
foundry.applications.api.ApplicationV2 ??= class { render() {} close() {} };
foundry.applications.api.HandlebarsApplicationMixin ??= (c) => c;

const { Disguise } = await import('../../module/disguise/disguise.js');
const { patchDock, makeDisguisePortrait } = await import('../../module/disguise/disguise-dock.js');
const { patchImageHover } = await import('../../module/disguise/disguise-image-hover.js');

const ANA = { id: "ana", isGM: false };
const BEN = { id: "ben", isGM: false };
const GM = { id: "gm", isGM: true };
const as = (u) => { game.user = u; };

const raiden = { id: "raiden", name: "Raiden", img: "raiden.png", flags: { wodsystem: { disguise: { img: "ghoul.png", name: "Rotting Ghoul" } } },
  getFlag(s, k) { return this.flags[s]?.[k]; }, testUserPermission: (u, l) => l === "OWNER" && u.id === "ana" };
const doc = { id: "t1", name: "Raiden", actor: raiden, actorId: "raiden", actorLink: true, disposition: 1,
  texture: { src: "raiden-token.png" }, flags: { wodsystem: { disguised: true } }, getFlag(s, k) { return this.flags[s]?.[k]; } };

/** Combat Tracker Dock's CombatantPortrait, reduced to the parts the disguise changes. */
class DockPortrait {
  constructor(combatant) { this.combatant = combatant; this._hasTakenTurn = false; }
  get img() { return this.combatant.img; }
  get name() { return this.combatant.isOwner ? this.combatant.name : (DockPortrait.displayName === "owner" ? "???" : this.combatant.name); }
  get hasPermission() { return true; } // players can see each other's characters
  get firstTurnHidden() { return false; } // friendly
  getDescription() { return "Mage, Arete 3"; }
  getBorderColor(td) { return td.isOwner ? "CONTROLLED" : td.disposition === -1 ? "HOSTILE" : "PARTY"; }
}
DockPortrait.displayName = "default";

beforeEach(() => {
  game.wod = { disguise: Disguise };
  game.i18n = { localize: (k) => k, format: (k) => k };
  globalThis.CONST = { ...(globalThis.CONST ?? {}), TOKEN_DISPOSITIONS: { HOSTILE: -1 } };
});

describe("Combat Tracker Dock", () => {
  const combatant = { name: "Raiden", img: "raiden-token.png", isOwner: false, token: doc };

  it("patches the portrait class handed over by the dock, once", () => {
    const config = { CombatantPortrait: DockPortrait };
    expect(patchDock(config)).toBe(true);
    expect(patchDock(config)).toBe(false);
    expect(new config.CombatantPortrait(combatant)).toBeInstanceOf(DockPortrait);
  });

  it("Ben's dock: the monster's picture and name, red border, no health / description, hidden before its first turn", () => {
    as(BEN);
    const P = makeDisguisePortrait(DockPortrait);
    const p = new P(combatant);
    expect([p.img, p.name, p.hasPermission, p.getDescription(), p.firstTurnHidden]).toEqual(["ghoul.png", "Rotting Ghoul", false, null, true]);
    expect(p.getBorderColor(doc)).toBe("HOSTILE");
    DockPortrait.displayName = "owner"; // the dock hides monster names: "???" like any monster
    expect(p.name).toBe("???");
    DockPortrait.displayName = "default";
  });

  it("Ana's and the GM's dock: the real portrait", () => {
    const P = makeDisguisePortrait(DockPortrait);
    for (const u of [ANA, GM]) {
      as(u);
      const p = new P({ ...combatant, isOwner: u === ANA });
      expect([p.img, p.name, p.hasPermission, p.getBorderColor(doc)]).toEqual(["raiden-token.png", "Raiden", true, "PARTY"]);
    }
  });
});

describe("Image Hover", () => {
  /** Image Hover's HUD, reduced: picks character art, sizes itself from the picture. */
  class ImageHoverHUD {
    async _prepareContext() { return { url: this.object.actor.img }; }
    updatePosition() { this.sized = this.object.actor.img; }
    cacheAvailableToken(url, apply) { if (apply) this.sized = url; }
  }

  it("Ben hovering the disguised ally sees the monster's art; Ana sees her own", async () => {
    const hud = new ImageHoverHUD();
    hud.object = { document: doc, actor: raiden };
    expect(patchImageHover(hud)).toBe(true);
    expect(patchImageHover(hud)).toBe(false);
    as(BEN);
    expect(await hud._prepareContext()).toEqual({ url: "ghoul.png", isVideo: false });
    hud.updatePosition();
    expect(hud.sized).toBe("ghoul.png");
    as(ANA);
    expect((await hud._prepareContext()).url).toBe("raiden.png");
    hud.updatePosition();
    expect(hud.sized).toBe("raiden.png");
  });
});
