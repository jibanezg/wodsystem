/**
 * GM Disguise in the Image Hover module (STORY-14.4). Image Hover shows a token's character art
 * (or token art) when it is hovered; for a disguised ally, the players it fools get the monster's
 * picture instead — like any monster's art on hover. Its HUD class isn't exported, so it's wrapped
 * through the instance (`canvas.hud.imageHover`) once the module has made it.
 */

function viewOfToken(token) {
  const view = globalThis.game?.wod?.disguise?.viewOf;
  return token && view ? view(token) : null;
}

const VIDEO = new Set(["mp4", "webm", "ogg", "m4v"]);

/** Wrap the Image Hover HUD's class once (idempotent). Returns true when it patched. */
export function patchImageHover(hud = globalThis.canvas?.hud?.imageHover) {
  const proto = hud?.constructor?.prototype;
  if (!proto || proto.wodDisguise || typeof proto._prepareContext !== "function") return false;
  const prepare = proto._prepareContext;
  const position = proto.updatePosition;

  proto._prepareContext = async function (...args) {
    const data = await prepare.apply(this, args);
    const v = viewOfToken(this.object);
    if (v?.disguised && data) {
      data.url = v.img;
      const ext = String(v.img).split(".").pop().toLowerCase();
      data.isVideo = VIDEO.has(ext);
    }
    return data;
  };

  if (typeof position === "function") {
    proto.updatePosition = function (...args) {
      const v = viewOfToken(this.object);
      if (v?.disguised) {
        if (!this.object) return;
        return this.cacheAvailableToken?.(v.img, true); // size the HUD to the monster's picture
      }
      return position.apply(this, args);
    };
  }
  proto.wodDisguise = true;
  return true;
}

/** Patch when the canvas is ready and on hover (before the module shows its art). */
export function registerImageHoverHooks() {
  Hooks.on("canvasReady", () => patchImageHover());
  Hooks.on("hoverToken", () => patchImageHover());
}
