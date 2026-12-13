/**
 * GM Disguise on the map (STORY-14.2, PROP-011). A Token subclass that, for a viewer who sees the
 * disguise (`viewOf`), draws the monster picture and name, a hostile border / turn marker, no
 * resource bars, and hides the target dots of players whose own character is disguised to this
 * viewer (their colour would give them away). The real token is never changed — this is
 * drawing only, on each client.
 *
 * Built on Foundry v13's Token: `_draw` (texture), `_refreshNameplate`, `getDispositionColor`
 * (border + turn marker), `_refreshState` (bars visibility), `_drawTargetPips` (other users' dots).
 */
import { viewOf } from "./disguise-view.js";

/** The current user's view of a token (translated fallback name when the game is there). */
function currentView(token) {
  const view = globalThis.game?.wod?.disguise?.viewOf;
  return view ? view(token) : viewOf(token, globalThis.game?.user);
}

/**
 * Users whose target dots must not show to `viewer`: players (not the viewer, not GMs) who own a
 * token in `tokens` that is disguised for the viewer.
 */
export function hiddenTargeters(tokens, viewer, users, view = (t) => viewOf(t, viewer)) {
  const hidden = new Set();
  for (const t of tokens ?? []) {
    if (!view(t)?.disguised) continue;
    const actor = t.actor ?? t.document?.actor;
    for (const u of users ?? []) {
      if (!u || u.isGM || u === viewer || u.id === viewer?.id) continue;
      if (actor?.testUserPermission?.(u, "OWNER")) hidden.add(u);
    }
  }
  return hidden;
}

/** A Token class drawing disguises, built on whatever Token class is configured. */
export function makeDisguiseToken(Base) {
  return class WodDisguiseToken extends Base {
    /** What the current user sees of this token. */
    get wodView() {
      return currentView(this);
    }

    async _draw(options) {
      await super._draw(options);
      await this._wodApplyDisguiseTexture();
    }

    /** Swap the drawn picture for the monster's (this client only). */
    async _wodApplyDisguiseTexture() {
      const view = this.wodView;
      if (!view?.disguised || !this.mesh) return;
      const load = globalThis.foundry?.canvas?.loadTexture ?? globalThis.loadTexture;
      const fallback = globalThis.CONST?.DEFAULT_TOKEN;
      const texture = load ? await load(view.img, { fallback }) : null;
      if (!texture || this.destroyed || !this.mesh) return;
      this.texture = texture;
      this.mesh.texture = texture;
      this.renderFlags?.set?.({ refreshMesh: true, refreshNameplate: true, refreshState: true });
    }

    _refreshNameplate() {
      super._refreshNameplate();
      const view = this.wodView;
      if (view?.disguised && this.nameplate) this.nameplate.text = view.name;
    }

    /** Border and turn marker: a disguised ally looks hostile. */
    getDispositionColor() {
      if (this.wodView?.disguised) return globalThis.CONFIG?.Canvas?.dispositionColors?.HOSTILE ?? super.getDispositionColor();
      return super.getDispositionColor();
    }

    _refreshState() {
      super._refreshState();
      if (this.wodView?.disguised && this.bars) this.bars.visible = false;
    }

    drawBars() {
      if (this.wodView?.disguised) return;
      return super.drawBars();
    }

    /** Other users' target dots — minus the players disguised to this viewer. */
    _drawTargetPips() {
      const game = globalThis.game;
      const tokens = globalThis.canvas?.tokens?.placeables ?? [];
      const users = game?.users?.contents ?? [...(game?.users ?? [])];
      const hidden = this.targeted?.size ? hiddenTargeters(tokens, game?.user, users, currentView) : new Set();
      if (!hidden.size) return super._drawTargetPips();
      const all = this.targeted;
      this.targeted = new Set([...all].filter(u => !hidden.has(u)));
      try {
        return super._drawTargetPips();
      } finally {
        this.targeted = all;
      }
    }
  };
}

/** Redraw a token's placeable on this client (switch / look changed). */
export function redrawToken(tokenDoc) {
  tokenDoc?.object?.renderFlags?.set?.({ redraw: true });
}
