import { describe, it, expect, vi, beforeEach } from 'vitest';
vi.mock('../../../module/settings/wod-settings.js', () => ({ WodSettings: { get followTurn() { return globalThis.__follow !== false; } } }));
import { TurnFocus } from '../../../module/combat/ui/turn-focus.js';

const GM = { isGM: true };
const PLAYER = { isGM: false };

describe("Follow the turn — who pans, who gets it selected", () => {
  it("the owner's screen pans and selects their character; other players only pan", () => {
    expect(TurnFocus.plan({ isOwner: true, hasPlayerOwner: true }, PLAYER)).toEqual({ pan: true, select: true });
    expect(TurnFocus.plan({ isOwner: false, hasPlayerOwner: true }, PLAYER)).toEqual({ pan: true, select: false });
  });
  it("the GM pans to and selects whoever's turn it is (the palette follows the selection)", () => {
    expect(TurnFocus.plan({ hasPlayerOwner: false }, GM)).toEqual({ pan: true, select: true });
    expect(TurnFocus.plan({ hasPlayerOwner: true, hidden: true }, GM)).toEqual({ pan: true, select: true });
  });
  it("players never go to a hidden combatant or a token they can't see", () => {
    expect(TurnFocus.plan({ hidden: true }, PLAYER)).toEqual({ pan: false, select: false });
    expect(TurnFocus.plan({ isOwner: false }, PLAYER, { tokenVisible: false })).toEqual({ pan: false, select: false });
  });
});

describe("Follow the turn — on the map", () => {
  let token;
  beforeEach(() => {
    globalThis.__follow = true;
    token = { center: { x: 100, y: 200 }, visible: true, control: vi.fn() };
    globalThis.canvas = { scene: { id: "s1" }, animatePan: vi.fn(async () => {}) };
    game.user = { isGM: false };
  });
  const combat = (c) => { const cb = { id: "c1", started: true, combatant: c }; game.combat = cb; return cb; };

  it("pans to the token whose turn it is and selects it for its player", async () => {
    await TurnFocus.focus(combat({ sceneId: "s1", isOwner: true, token: { object: token } }));
    expect(canvas.animatePan).toHaveBeenCalledWith(expect.objectContaining({ x: 100, y: 200 }));
    expect(token.control).toHaveBeenCalledWith({ releaseOthers: true });
  });
  it("nothing when switched off, or the token is on another scene", async () => {
    globalThis.__follow = false;
    await TurnFocus.focus(combat({ sceneId: "s1", isOwner: true, token: { object: token } }));
    globalThis.__follow = true;
    await TurnFocus.focus(combat({ sceneId: "other", isOwner: true, token: { object: token } }));
    expect(canvas.animatePan).not.toHaveBeenCalled();
    expect(token.control).not.toHaveBeenCalled();
  });

  it("finds the token by its id on the viewed scene when the combatant doesn't link it", async () => {
    canvas.tokens = { get: vi.fn((id) => (id === "t1" ? token : null)) };
    await TurnFocus.focus(combat({ sceneId: "s1", tokenId: "t1", isOwner: true, token: null }));
    expect(canvas.animatePan).toHaveBeenCalled();
    expect(token.control).toHaveBeenCalled();
  });

  it("the map loading during an encounter (login, reload) goes to whose turn it is", async () => {
    const handlers = {};
    globalThis.Hooks = { on: (name, fn) => { handlers[name] = fn; } };
    TurnFocus.registerHooks();
    combat({ sceneId: "s1", isOwner: true, token: { object: token } });
    await handlers.canvasReady();
    expect(canvas.animatePan).toHaveBeenCalledWith(expect.objectContaining({ x: 100, y: 200 }));
    expect(token.control).toHaveBeenCalled();
  });
});
