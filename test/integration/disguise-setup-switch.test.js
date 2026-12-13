/**
 * STORY-14.1 — GM Disguise: setting a look, switching it on / off from the token HUD, dropping
 * every disguise in a scene. Players can do none of it; switching is silent for them.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

foundry.applications ??= {};
foundry.applications.api ??= {};
foundry.applications.api.ApplicationV2 ??= class { constructor(o) { this.options = o; } render() {} close() {} };
foundry.applications.api.HandlebarsApplicationMixin ??= (c) => c;

const { Disguise } = await import('../../module/disguise/disguise.js');
const { WodDisguiseSetup, actorFromDrop } = await import('../../module/disguise/wod-disguise-setup.js');

function flagged(obj) {
  obj.flags ??= {};
  obj.getFlag = (s, k) => obj.flags[s]?.[k];
  obj.setFlag = vi.fn(async (s, k, v) => { (obj.flags[s] ??= {})[k] = structuredClone(v); });
  obj.unsetFlag = vi.fn(async (s, k) => { delete obj.flags[s]?.[k]; });
  return obj;
}
const makeActor = (id, name, extra = {}) => flagged({ id, uuid: `Actor.${id}`, name, img: `${id}.png`, ownership: {}, ...extra });
const makeToken = (actor) => flagged({ id: `t-${actor.id}`, name: actor.name, actor, actorId: actor.id, actorLink: true });

let raiden, vera, tr, tv, scene;
beforeEach(() => {
  raiden = makeActor("raiden", "Raiden");
  vera = makeActor("vera", "Vera");
  tr = makeToken(raiden);
  tv = makeToken(vera);
  scene = {
    tokens: { contents: [tr, tv] },
    updateEmbeddedDocuments: vi.fn(async (_type, updates) => {
      for (const u of updates) {
        const d = scene.tokens.contents.find(x => x.id === u._id);
        for (const k of Object.keys(u)) if (k.includes(".-=disguised")) delete d.flags.wodsystem.disguised;
      }
    }),
  };
  globalThis.canvas = { scene };
  game.user = { id: "gm", isGM: true };
  game.i18n = { localize: (k) => k, format: (k) => k };
  global.ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
});

describe("GM: look and switch", () => {
  it("sets a look, switches a token on and off (this token only)", async () => {
    expect(await Disguise.setLook(raiden, { img: "ghoul.png", name: "Rotting Ghoul" })).toEqual({ ok: true });
    expect(raiden.flags.wodsystem.disguise).toEqual({ img: "ghoul.png", name: "Rotting Ghoul" });
    await Disguise.onHudClick(tr);
    expect(tr.flags.wodsystem.disguised).toBe(true);
    expect(raiden.name).toBe("Raiden"); // the real character is untouched
    await Disguise.onHudClick(tr);
    expect(tr.flags.wodsystem.disguised).toBeUndefined();
    expect(tv.setFlag).not.toHaveBeenCalled();
  });

  it("no look yet: the mask opens the setup window, and saving switches the disguise on", async () => {
    const open = vi.spyOn(WodDisguiseSetup, "open").mockImplementation((actor, { onSaved }) => ({ actor, onSaved }));
    const result = await Disguise.onHudClick(tr);
    expect(result).toEqual({ setup: true });
    expect(tr.flags.wodsystem?.disguised).toBeUndefined();
    const { onSaved } = open.mock.calls[0][1];
    await Disguise.setLook(raiden, { img: "ghoul.png", name: "" });
    await onSaved();
    expect(tr.flags.wodsystem.disguised).toBe(true);
    open.mockRestore();
  });

  it("right-click opens the setup window without switching", async () => {
    await Disguise.setLook(raiden, { img: "ghoul.png", name: "G" });
    const open = vi.spyOn(WodDisguiseSetup, "open").mockImplementation((a, o) => o);
    await Disguise.onHudClick(tr, { right: true });
    expect(open.mock.calls[0][1].onSaved).toBeNull();
    expect(tr.flags.wodsystem?.disguised).toBeUndefined();
    open.mockRestore();
  });

  it("can't switch on without a look; clearing the look removes it", async () => {
    expect((await Disguise.setOn(tr, true)).error).toBe("NoLook");
    await Disguise.setLook(raiden, { img: "g.png", name: "G" });
    expect(await Disguise.setLook(raiden, { img: " ", name: "" })).toEqual({ ok: true, cleared: true });
    expect(raiden.flags.wodsystem.disguise).toBeUndefined();
  });

  it("drop all: every disguise in the scene goes, in one update, with no message to players", async () => {
    await Disguise.setLook(raiden, { img: "g.png", name: "G" });
    await Disguise.setLook(vera, { img: "w.png", name: "W" });
    await Disguise.setOn(tr, true);
    await Disguise.setOn(tv, true);
    globalThis.ChatMessage ??= {};
    const chat = vi.spyOn(globalThis.ChatMessage, "create").mockImplementation(async () => ({}));
    expect(await Disguise.dropAll()).toEqual({ ok: true, count: 2 });
    expect(scene.updateEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(tr.flags.wodsystem.disguised).toBeUndefined();
    expect(tv.flags.wodsystem.disguised).toBeUndefined();
    expect(chat).not.toHaveBeenCalled();
    chat.mockRestore();
    expect(await Disguise.dropAll()).toEqual({ ok: true, count: 0 });
  });

  it("what each viewer sees, through the game-facing wrapper", async () => {
    raiden.testUserPermission = (u) => u.id === "ana";
    await Disguise.setLook(raiden, { img: "g.png", name: "" });
    await Disguise.setOn(tr, true);
    expect(Disguise.viewOf(tr, { id: "ben", isGM: false })).toMatchObject({ name: "UnknownCreature", img: "g.png", disguised: true });
    expect(Disguise.viewOf(tr, { id: "ana", isGM: false }).name).toBe("Raiden");
    expect(Disguise.viewOfActor(raiden, { id: "ben", isGM: false }).disguised).toBe(true);
  });
});

describe("Players can't", () => {
  it("set a look, switch, open the setup or drop all", async () => {
    await Disguise.setLook(raiden, { img: "g.png", name: "G" });
    game.user = { id: "ana", isGM: false };
    expect((await Disguise.setLook(vera, { img: "x.png" })).error).toBe("GmOnly");
    expect((await Disguise.setOn(tr, true)).error).toBe("GmOnly");
    expect((await Disguise.onHudClick(tr)).error).toBe("GmOnly");
    expect((await Disguise.dropAll()).error).toBe("GmOnly");
    expect(await Disguise.openSetup(raiden)).toBeNull();
    expect(tr.setFlag).not.toHaveBeenCalled();
  });
});

describe("Setup window: drag an NPC in", () => {
  it("copies the dragged actor's token picture and name (else its portrait)", async () => {
    globalThis.fromUuid = async (uuid) => (uuid === "Actor.ghoul"
      ? { name: "Ghoul", img: "ghoul-portrait.png", prototypeToken: { name: "Hungry Ghoul", texture: { src: "ghoul-token.png" } } }
      : null);
    const drop = (data) => ({ dataTransfer: { getData: () => JSON.stringify(data) } });
    const npc = await actorFromDrop(drop({ type: "Actor", uuid: "Actor.ghoul" }));
    expect(Disguise.lookFromActor(npc)).toEqual({ img: "ghoul-token.png", name: "Hungry Ghoul" });
    expect(Disguise.lookFromActor({ name: "Bat", img: "bat.png" })).toEqual({ img: "bat.png", name: "Bat" });
    expect(await actorFromDrop(drop({ type: "Item", uuid: "Item.x" }))).toBeNull();
    expect(await actorFromDrop({ dataTransfer: { getData: () => "not json" } })).toBeNull();
    delete globalThis.fromUuid;
  });
});
