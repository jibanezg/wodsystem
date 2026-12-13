/**
 * STORY-14.3 — GM Disguise in chat, windows, sheets and the actors sidebar, through the real
 * hooks and the combat narrator's round summary (the message the tracker posts after
 * resolveRound). Three users: the GM, Ana (owns Raiden, disguised as a Rotting Ghoul), Ben (owns Vera).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { el, text } from '../mocks/fake-dom.js';

globalThis.ActorSheet = class { render(force) { this.realRender = force; return this; } close() { this.closed = true; } };
globalThis.Application ??= class {};
globalThis.FormApplication ??= class {};
globalThis.Dialog ??= class {};
foundry.applications ??= {};
foundry.applications.api ??= {};
foundry.applications.api.ApplicationV2 ??= class { render() {} close() {} };
foundry.applications.api.HandlebarsApplicationMixin ??= (c) => c;
foundry.applications.api.DialogV2 ??= class {};
foundry.utils.escapeHTML ??= (s) => String(s);

const { Disguise } = await import('../../module/disguise/disguise.js');
const { CombatNarrator } = await import('../../module/combat/narrator/combat-narrator.js');
const { WodActorSheet } = await import('../../module/actor/template/wod-actor-sheet.js');

const GM = { id: "gm", isGM: true };
const ANA = { id: "ana", isGM: false };
const BEN = { id: "ben", isGM: false };
const as = (u) => { game.user = u; };

function makeActor(id, name, owner, look) {
  return { id, name, img: `${id}.png`, ownership: { [owner]: 3 }, prototypeToken: { texture: { src: `${id}-token.png` } },
    flags: { wodsystem: look ? { disguise: look } : {} },
    getFlag(s, k) { return this.flags[s]?.[k]; },
    testUserPermission: (u, level) => level === "OWNER" && u.id === owner };
}
function makeDoc(actor, on) {
  return { id: `t-${actor.id}`, name: actor.name, actor, actorId: actor.id, actorLink: true,
    texture: { src: `${actor.id}-token.png` }, flags: { wodsystem: on ? { disguised: true } : {} },
    getFlag(s, k) { return this.flags[s]?.[k]; }, object: { renderFlags: { set: () => {} } } };
}
/** HTML → a fake element, one text node per run of text (enough to check what the reader sees). */
function render(html) {
  return el("div", {}, String(html).split(/<[^>]+>/).filter(Boolean).map(text));
}

const hooks = {};
let raiden, vera, tr, tv, created;
beforeEach(() => {
  for (const k of Object.keys(hooks)) delete hooks[k];
  const realOn = globalThis.Hooks.on;
  globalThis.Hooks.on = (name, fn) => { (hooks[name] ??= []).push(fn); };
  try { Disguise.registerHooks(); } finally { globalThis.Hooks.on = realOn; }

  raiden = makeActor("raiden", "Raiden", "ana", { img: "ghoul.png", name: "Rotting Ghoul" });
  vera = makeActor("vera", "Vera", "ben", null);
  tr = makeDoc(raiden, true);
  tv = makeDoc(vera, false);
  globalThis.canvas = { scene: { tokens: { contents: [tr, tv] } }, tokens: { placeables: [] } };
  const users = [GM, ANA, BEN];
  game.users = Object.assign(users, { get: (id) => users.find(u => u.id === id), contents: users });
  game.actors = { get: (id) => ({ raiden, vera })[id] };
  game.combats = { contents: [] };
  game.i18n = { localize: (k) => k, format: (k) => k };
  game.wod = { disguise: Disguise };
  globalThis.ui = { combat: { render: vi.fn() }, actors: { render: vi.fn() }, windows: {}, notifications: { info: vi.fn(), warn: vi.fn() } };
  as(GM);
  created = [];
  // Foundry's create: preCreate hooks on the writing client, then the stored message
  ChatMessage.create = vi.fn(async (data) => {
    const msg = { ...data, flags: structuredClone(data.flags ?? {}),
      updateSource(changes) { for (const [k, v] of Object.entries(changes)) foundry.utils.setProperty(this, k, v); },
      getFlag(s, k) { return this.flags?.[s]?.[k]; } };
    for (const fn of hooks.preCreateChatMessage ?? []) fn(msg, data, {}, game.user.id);
    created.push(msg);
    return msg;
  });
});

const fire = (name, ...args) => (hooks[name] ?? []).forEach(fn => fn(...args));

function fightRound() {
  const combatants = new Map([
    ["c1", { id: "c1", name: "Raiden", tokenId: tr.id, actor: raiden }],
    ["c2", { id: "c2", name: "Vera", tokenId: tv.id, actor: vera }],
  ]);
  const combat = { combatants: Object.assign(combatants, { forEach: (fn) => [...combatants.values()].forEach(fn) }) };
  const roundResult = { round: 1, tickResults: [], resolutions: [{
    combatantId: "c1", targetCombatantId: "c2", actionId: "attack-melee", maneuverId: "punch",
    netSuccesses: 2, netDamage: 2, damageType: "B", attackRoll: { pool: 5, difficulty: 6, successes: 2, dice: [] },
  }] };
  return { combat, roundResult };
}

describe("Chat: the round summary", () => {
  it("Ben reads the monster's name; Ana (owner) and the GM read the truth", async () => {
    const { combat, roundResult } = fightRound();
    await CombatNarrator.reportRound(roundResult, combat);
    const toBen = created.find(m => m.whisper?.[0] === "ben");
    const toAna = created.find(m => m.whisper?.[0] === "ana");
    const toGm = created.find(m => m.flags.wodsystem.roundResult);
    expect(toBen.content).toContain("Raiden"); // the stored message stays true

    as(BEN);
    const benSees = render(toBen.content);
    fire("renderChatMessageHTML", toBen, benSees);
    expect(benSees.textContent).toContain("Rotting Ghoul lands a solid punch on Vera");
    expect(benSees.textContent).not.toContain("Raiden");

    as(ANA);
    const anaSees = render(toAna.content);
    fire("renderChatMessageHTML", toAna, anaSees);
    expect(anaSees.textContent).toContain("Raiden lands a solid punch on Vera");

    as(GM);
    const gmSees = render(toGm.content);
    fire("renderChatMessageHTML", toGm, gmSees);
    expect(gmSees.textContent).toContain("Raiden");
  });

  it("switching off later doesn't rewrite the history into a reveal; messages from before stay as they were", async () => {
    const { combat, roundResult } = fightRound();
    await CombatNarrator.reportRound(roundResult, combat);
    const toBen = created.find(m => m.whisper?.[0] === "ben");
    delete tr.flags.wodsystem.disguised; // GM drops the disguise
    as(BEN);
    const later = render(toBen.content); // e.g. Ben reloads
    fire("renderChatMessageHTML", toBen, later);
    expect(later.textContent).toContain("Rotting Ghoul");

    as(GM);
    await CombatNarrator.reportRound(roundResult, combat); // a new round after the switch-off
    const after = created.filter(m => m.whisper?.[0] === "ben").at(-1);
    as(BEN);
    const now = render(after.content);
    fire("renderChatMessageHTML", after, now);
    expect(now.textContent).toContain("Raiden");
  });

  it("a player's own roll is recorded too (Ben's client writes it)", async () => {
    as(BEN);
    const msg = await ChatMessage.create({ content: "Ben rolls to spot Raiden", speaker: { alias: "Vera" } });
    expect(msg.flags.wodsystem.disguises[0]).toMatchObject({ actorId: "raiden", name: "Rotting Ghoul" });
  });
});

describe("Windows and the sidebar", () => {
  it("a combat window (palette target list) shows the monster to Ben, not to Ana or the GM", () => {
    const palette = {};
    for (const [user, expected] of [[BEN, "Target: Rotting Ghoul"], [ANA, "Target: Raiden"], [GM, "Target: Raiden"]]) {
      as(user);
      const win = el("section", {}, [el("option", {}, [text("Target: Raiden")])]);
      fire("renderApplicationV2", palette, win);
      expect(win.textContent).toBe(expected);
    }
  });

  it("the chat log itself is left to the messages (history stays as written)", () => {
    as(BEN);
    globalThis.ui.chat = {};
    const log = el("ol", {}, [text("Raiden")]);
    fire("renderApplicationV2", globalThis.ui.chat, log);
    expect(log.textContent).toBe("Raiden");
  });

  it("Ben's actors sidebar doesn't list Raiden; Ana's does", () => {
    const sidebar = () => el("ol", {}, [el("li", { "data-entry-id": "raiden" }), el("li", { "data-entry-id": "vera" })]);
    as(BEN);
    const ben = sidebar();
    fire("renderActorDirectory", {}, ben);
    expect(ben.childNodes.map(n => n.getAttribute("data-entry-id"))).toEqual(["vera"]);
    as(ANA);
    const ana = sidebar();
    fire("renderActorDirectory", {}, ana);
    expect(ana.childNodes).toHaveLength(2);
  });
});

describe("Opening the sheet", () => {
  const sheetOf = (actor) => Object.assign(Object.create(WodActorSheet.prototype), { actor, rendered: false });

  it("Ben gets only the monster's picture and name; Ana gets her sheet", () => {
    const shown = [];
    foundry.applications.apps = { ImagePopout: class { constructor(o) { shown.push(o); } render() {} } };
    as(BEN);
    const s = sheetOf(raiden);
    s.render(true);
    expect(s.realRender).toBeUndefined();
    expect(shown).toEqual([{ src: "ghoul.png", window: { title: "Rotting Ghoul" } }]);
    as(ANA);
    const own = sheetOf(raiden);
    own.render(true);
    expect(own.realRender).toBe(true);
  });

  it("a sheet Ben had open closes when the disguise goes on", () => {
    delete tr.flags.wodsystem.disguised;
    as(BEN);
    const open = Object.assign(sheetOf(raiden), { rendered: true });
    open.close = vi.fn(() => { open.closed = true; }); // the real close cleans up page elements
    globalThis.ui.windows = { 1: open };
    tr.flags.wodsystem.disguised = true;
    fire("updateToken", tr, { flags: { wodsystem: { disguised: true } } });
    expect(open.closed).toBe(true);
    expect(ui.actors.render).toHaveBeenCalled();
  });
});
