/**
 * GM Disguise (STORY-14.1, PROP-011) — Foundry side: the GM sets a character's monster look,
 * switches it on / off on a token (this scene), or drops every disguise in the scene.
 * Exposed as game.wod.disguise. Every write is GM-only; switching is silent for players.
 *
 * What each viewer sees is decided in disguise-view.js (`viewOf`); drawing it is 14-2 / 14-3.
 */
import { FLAG_SCOPE, LOOK_FLAG, SWITCH_FLAG, lookOf, isSwitchedOn, viewOf, viewOfActor, disguiseRecords, recordsFor } from "./disguise-view.js";
import { makeDisguiseToken, redrawToken } from "./disguise-token.js";
import { makeSwapTable, disguiseElement } from "./disguise-dom.js";
import { registerDockHooks, refreshDock } from "./disguise-dock.js";
import { registerImageHoverHooks } from "./disguise-image-hover.js";

/** Chat message flag: the disguises on when the message was written (STORY-14.3). */
export const MESSAGE_FLAG = "disguises";

/** Did this update touch the disguise switch (token) / look (actor)? `-=key` deletions count. */
export function touchesFlag(changed, key) {
  const f = changed?.flags?.[FLAG_SCOPE];
  return !!f && (key in f || `-=${key}` in f);
}

const t = (key, data) => {
  const full = `WODSYSTEM.Disguise.${key}`;
  const text = data ? game.i18n?.format?.(full, data) : game.i18n?.localize?.(full);
  return text && text !== full ? text : key;
};
const isGM = () => game.user?.isGM === true;
const tokenDocOf = (token) => token?.document ?? token ?? null;
/** A hook's element: an HTMLElement (v13) or a jQuery wrapper (v1 apps). */
const rootOf = (html) => (html?.nodeType ? html : html?.[0] ?? null);

export class Disguise {
  /** What the current user (default) sees of a token — for 14-2 / 14-3's drawing. */
  static viewOf(token, user = game.user) {
    return viewOf(token, user, { fallbackName: t("UnknownCreature") });
  }

  /** What the current user sees of an actor (chat speaker, sheet), from the viewed scene's tokens. */
  static viewOfActor(actor, user = game.user, scene = globalThis.canvas?.scene ?? null) {
    const tokens = scene?.tokens?.contents ?? [...(scene?.tokens ?? [])];
    return viewOfActor(actor, user, tokens, { fallbackName: t("UnknownCreature") });
  }

  // ── STORY-14.3: names and pictures in chat, windows, sheets, sidebar ──

  /** Every disguise switched on in a scene (default: the viewed one), viewer-independent. */
  static records(scene = globalThis.canvas?.scene ?? null) {
    const tokens = scene?.tokens?.contents ?? [...(scene?.tokens ?? [])];
    const combats = game.combats?.contents ?? [...(game.combats ?? [])];
    const combatantNames = (tokenId) => combats.flatMap(c => {
      const list = c.combatants?.contents ?? [...(c.combatants ?? [])];
      return list.filter(cb => cb.tokenId === tokenId).map(cb => cb.name);
    });
    return disguiseRecords(tokens, { fallbackName: t("UnknownCreature"), combatantNames });
  }

  static #owns(actorId, user) {
    return game.actors?.get?.(actorId)?.testUserPermission?.(user, "OWNER") === true;
  }

  /** The swaps for open windows: the disguises on right now, as this viewer sees them. */
  static liveTable(user = game.user) {
    return makeSwapTable(recordsFor(Disguise.records(), user, Disguise.#owns));
  }

  /**
   * The swaps for a chat message: the disguises on when it was written (so turning a disguise off
   * never rewrites the history into a reveal).
   */
  static messageTable(message, user = game.user) {
    const records = message?.getFlag?.(FLAG_SCOPE, MESSAGE_FLAG) ?? message?.flags?.[FLAG_SCOPE]?.[MESSAGE_FLAG] ?? [];
    return makeSwapTable(recordsFor(records, user, Disguise.#owns));
  }

  /** Is this actor's sheet off-limits for the current user (disguised to them)? */
  static blocksSheet(actor, user = game.user) {
    if (!actor || !user || user.isGM) return false;
    return Disguise.viewOfActor(actor, user).disguised === true;
  }

  /** What a player gets instead of a disguised ally's sheet: the monster's picture and name. */
  static showMonster(actor, user = game.user) {
    const view = Disguise.viewOfActor(actor, user);
    const Popout = foundry.applications?.apps?.ImagePopout ?? globalThis.ImagePopout;
    if (!Popout || !view?.disguised) return null;
    const popout = new Popout({ src: view.img, window: { title: view.name } });
    popout.render(true);
    return popout;
  }

  /** Close the sheets this user may no longer see (a disguise just went on). */
  static #closeBlockedSheets() {
    const v1 = Object.values(globalThis.ui?.windows ?? {});
    const v2 = [...(foundry.applications?.instances?.values?.() ?? [])];
    for (const app of [...v1, ...v2]) {
      const actor = app?.actor ?? (app?.document?.documentName === "Actor" ? app.document : null);
      if (actor && app.rendered && Disguise.blocksSheet(actor)) app.close?.();
    }
  }

  /**
   * The look an actor would lend (dragged onto the setup window): its token's picture and name,
   * else its portrait and name.
   */
  static lookFromActor(actor) {
    if (!actor) return null;
    const img = actor.prototypeToken?.texture?.src || actor.img || "";
    const name = actor.prototypeToken?.name || actor.name || "";
    return img || name ? { img, name } : null;
  }

  /** Set (or with null, clear) a character's monster look. GM only. */
  static async setLook(actor, look) {
    if (!isGM()) return { error: t("GmOnly") };
    if (!actor) return { error: t("NoActor") };
    const img = String(look?.img ?? "").trim();
    const name = String(look?.name ?? "").trim();
    if (!img && !name) {
      await actor.unsetFlag?.(FLAG_SCOPE, LOOK_FLAG);
      return { ok: true, cleared: true };
    }
    await actor.setFlag(FLAG_SCOPE, LOOK_FLAG, { img, name });
    return { ok: true };
  }

  /** Switch a token's disguise on / off (this scene only). GM only; silent. */
  static async setOn(token, on) {
    if (!isGM()) return { error: t("GmOnly") };
    const doc = tokenDocOf(token);
    if (!doc) return { error: t("NoToken") };
    if (on) {
      if (!lookOf(doc.actor)) return { error: t("NoLook") };
      await doc.setFlag(FLAG_SCOPE, SWITCH_FLAG, true);
    } else {
      await doc.unsetFlag(FLAG_SCOPE, SWITCH_FLAG);
    }
    return { ok: true, on: !!on };
  }

  /**
   * The token HUD's mask button. Click: switch on / off; with no look yet, open the setup window
   * and switch on once it's saved. Right-click: open the setup window.
   * @returns {Promise<{ ok?: true, on?: boolean, setup?: true, error?: string }>}
   */
  static async onHudClick(token, { right = false } = {}) {
    if (!isGM()) return { error: t("GmOnly") };
    const doc = tokenDocOf(token);
    if (!doc?.actor) return { error: t("NoActor") };
    if (right || !lookOf(doc.actor)) {
      await Disguise.openSetup(doc.actor, { onSaved: right ? null : () => Disguise.setOn(doc, true) });
      return { setup: true };
    }
    return Disguise.setOn(doc, !isSwitchedOn(doc));
  }

  /** Drop every disguise in a scene (default: the one being viewed). GM only; silent. */
  static async dropAll(scene = globalThis.canvas?.scene ?? null) {
    if (!isGM()) return { error: t("GmOnly") };
    const tokens = scene?.tokens?.contents ?? [...(scene?.tokens ?? [])];
    const on = tokens.filter(d => isSwitchedOn(d));
    if (!on.length) return { ok: true, count: 0 };
    await scene.updateEmbeddedDocuments("Token", on.map(d => ({ _id: d.id, [`flags.${FLAG_SCOPE}.-=${SWITCH_FLAG}`]: null })));
    return { ok: true, count: on.length };
  }

  /** Re-render what lists combatants (tracker) and repaint other tokens' target dots. */
  static #refreshViews() {
    globalThis.ui?.combat?.render?.();
    refreshDock(); // STORY-14.4: Combat Tracker Dock module
    for (const t of globalThis.canvas?.tokens?.placeables ?? []) t.renderFlags?.set?.({ refreshTarget: true });
    if (isGM()) return;
    globalThis.ui?.actors?.render?.();
    const palette = game.wod?.actionPalette;
    if (palette?.rendered) palette.render?.();
    Disguise.#closeBlockedSheets();
  }

  /** Swap names / pictures in an app's element for a player (not the chat log: messages do their own). */
  static #disguiseApp(app, element) {
    if (isGM()) return;
    const root = rootOf(element);
    if (!root || app === globalThis.ui?.chat || /^Chat/.test(app?.constructor?.name ?? "")) return;
    disguiseElement(root, Disguise.liveTable());
  }

  /** Open the GM's setup window for a character's look. */
  static async openSetup(actor, { onSaved = null } = {}) {
    if (!isGM() || !actor) return null;
    const { WodDisguiseSetup } = await import("./wod-disguise-setup.js");
    return WodDisguiseSetup.open(actor, { onSaved });
  }

  /**
   * Token HUD mask (GM), Token controls "Drop all disguises" (GM), and the drawing (14-2): the
   * disguise-aware Token class, redraw on every client when a switch / look changes. Call once at init.
   */
  static registerHooks() {
    // STORY-14.2: every client draws disguised tokens its own way (Token subclass)
    if (globalThis.CONFIG?.Token?.objectClass) CONFIG.Token.objectClass = makeDisguiseToken(CONFIG.Token.objectClass);
    Hooks.on("updateToken", (doc, changed) => {
      if (!touchesFlag(changed, SWITCH_FLAG)) return;
      redrawToken(doc);
      Disguise.#refreshViews();
    });
    Hooks.on("updateActor", (actor, changed) => {
      if (!touchesFlag(changed, LOOK_FLAG)) return;
      for (const t of actor.getActiveTokens?.(false, true) ?? []) redrawToken(t);
      Disguise.#refreshViews();
    });

    registerDockHooks(); // STORY-14.4: Combat Tracker Dock portraits
    registerImageHoverHooks(); // STORY-14.4: Image Hover art

    // STORY-14.3: chat — record the disguises on when a message is written, swap on each screen
    Hooks.on("preCreateChatMessage", (message) => {
      const records = Disguise.records();
      if (records.length) message.updateSource?.({ [`flags.${FLAG_SCOPE}.${MESSAGE_FLAG}`]: records });
    });
    Hooks.on("renderChatMessageHTML", (message, html) => {
      if (isGM()) return;
      const root = rootOf(html);
      if (root) disguiseElement(root, Disguise.messageTable(message));
    });
    // Combat windows, dialogs, the palette (every window a player sees)
    Hooks.on("renderApplicationV2", (app, element) => Disguise.#disguiseApp(app, element));
    Hooks.on("renderApplication", (app, html) => Disguise.#disguiseApp(app, html));
    // Actors sidebar: disguised allies are not listed
    Hooks.on("renderActorDirectory", (_app, html) => {
      if (isGM()) return;
      const root = rootOf(html);
      const ids = new Set(recordsFor(Disguise.records(), game.user, Disguise.#owns).map(r => r.actorId));
      for (const id of ids) root?.querySelectorAll?.(`[data-entry-id="${id}"]`).forEach(li => li.remove());
    });

    Hooks.on("renderTokenHUD", (hud, html) => {
      if (!isGM()) return;
      const root = rootOf(html);
      const doc = hud.document ?? hud.object?.document;
      if (!root || !doc?.actor) return;
      const column = root.querySelector(".col.right") ?? root.querySelector(".right");
      if (!column || column.querySelector(".wod-hud-disguise")) return;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `control-icon wod-hud-disguise${isSwitchedOn(doc) ? " active" : ""}`;
      btn.dataset.tooltip = t(lookOf(doc.actor) ? "HudTooltip" : "HudTooltipNoLook");
      btn.innerHTML = '<i class="fa-solid fa-masks-theater"></i>';
      const handle = async (event, right) => {
        event.preventDefault();
        event.stopPropagation();
        const result = await Disguise.onHudClick(doc, { right });
        if (result?.error) ui.notifications?.warn?.(result.error);
        hud.render?.();
      };
      btn.addEventListener("click", (e) => handle(e, false));
      btn.addEventListener("contextmenu", (e) => handle(e, true));
      column.appendChild(btn);
    });

    Hooks.on("getSceneControlButtons", (controls) => {
      const tokens = controls?.tokens;
      if (!isGM() || !tokens?.tools || tokens.tools["wod-disguise-drop-all"]) return;
      tokens.tools["wod-disguise-drop-all"] = {
        name: "wod-disguise-drop-all",
        title: t("DropAll"),
        icon: "fa-solid fa-mask",
        order: 52,
        visible: true,
        button: true,
        onChange: async () => {
          const result = await Disguise.dropAll();
          // The GM's own confirmation; players get nothing (silent)
          if (result?.count) ui.notifications?.info?.(t("Dropped", { count: result.count }));
        },
      };
    });
  }
}
