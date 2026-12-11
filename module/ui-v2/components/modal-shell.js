/**
 * <wod-modal-shell> — standard scaffold for v2 dialogs.
 *
 * In production this is a base class for dialogs to extend, layering on top of
 * Foundry's ApplicationV2 + HandlebarsApplicationMixin. In tests (node env, no
 * ApplicationV2 available) only the static helpers are exercised:
 *
 *   WodModalShell.shapeData({ title, body, footer, theme })
 *     -> the props the modal-shell.hbs template needs
 *
 *   WodModalShell.compose(BaseClass, { template, themeAttr })
 *     -> a subclass-ready factory function that wires Foundry's parts API
 *
 * Each dialog calls compose() once at import time. The factory returns a class
 * extending BaseClass with the modal-shell parts pre-wired. Subclasses then
 * override `_renderBody()` and `_renderFooter()` to fill the slots.
 */

export const MODAL_SHELL_TEMPLATE = "systems/wodsystem/templates/v2/components/modal-shell.hbs";

/**
 * Pure data shaper — converts dialog inputs into modal-shell.hbs props.
 * Always available regardless of Foundry runtime.
 *
 * @param {object} input
 * @param {string} input.title
 * @param {string} [input.body]      pre-rendered HTML for the body slot
 * @param {string} [input.footer]    pre-rendered HTML for the footer slot
 * @param {string} [input.theme]     creature theme slug (e.g. "mage")
 * @returns {object}
 */
export function shapeModalData({ title, body = "", footer = "", theme } = {}) {
  return {
    title: title ?? "",
    body: String(body),
    footer: String(footer),
    hasFooter: footer !== "" && footer != null,
    theme: theme || null,
  };
}

/**
 * Resolve the theme for a dialog from any of: explicit option, an actor doc,
 * a scene doc, or fallback "mortal".
 *
 * @param {object} ctx
 * @param {string} [ctx.theme]   explicit override
 * @param {object} [ctx.actor]   actor with .type and .flags.wodsystem.themeVariant
 * @param {object} [ctx.scene]   scene with .flags.wodsystem
 * @returns {string}             creature slug like "mage" / "mortal" / etc.
 */
export function resolveTheme({ theme, actor, scene } = {}) {
  if (theme) return String(theme).toLowerCase();
  const t = actor?.type;
  if (t) return String(t).toLowerCase().replace(/-npc$/, "");
  if (scene?.flags?.wodsystem?.theme) return String(scene.flags.wodsystem.theme).toLowerCase();
  return "mortal";
}

/**
 * Build a base-class extension that uses the modal-shell template + parts.
 * Falls back to a no-op base when ApplicationV2 is unavailable (test env);
 * subclasses are still defined and their static methods remain callable.
 *
 * @param {function|null} BaseClass  Foundry ApplicationV2 (with HandlebarsApplicationMixin) class, or null
 * @returns {function}
 */
export function composeModalShell(BaseClass) {
  const Base = BaseClass ?? class _NoOpAppBase {
    constructor(options = {}) { this.options = options; }
  };

  class WodModalShellBase extends Base {
    static DEFAULT_OPTIONS = {
      classes: ["wod", "wod-modal"],
      window: { resizable: false, contentClasses: ["wod-modal-content"] },
      tag: "div",
    };

    static PARTS = {
      shell: { template: MODAL_SHELL_TEMPLATE },
    };

    /** Subclasses override to provide the body slot HTML. */
    async _renderBody() { return ""; }
    /** Subclasses override to provide the footer slot HTML. */
    async _renderFooter() { return ""; }

    /** Resolve theme from this dialog's options.actor / .scene / .theme. */
    _resolveTheme() {
      return resolveTheme({
        theme: this.options?.theme,
        actor: this.options?.actor,
        scene: this.options?.scene,
      });
    }

    async _prepareContext() {
      const [body, footer] = await Promise.all([this._renderBody(), this._renderFooter()]);
      return shapeModalData({
        title: this.options?.title ?? "",
        body,
        footer,
        theme: this._resolveTheme(),
      });
    }
  }

  return WodModalShellBase;
}

/**
 * Convenience: a default-built modal shell for code that has access to
 * Foundry's ApplicationV2 at import time.
 *
 * Production code:
 *   import { WodModalShellBase } from "module/ui-v2/components/modal-shell.js";
 *   class MyDialog extends WodModalShellBase { ... }
 *
 * In test environments where Foundry's globals aren't loaded, WodModalShellBase
 * still imports cleanly (composes against the no-op base).
 */
const _AppV2 = globalThis.foundry?.applications?.api?.ApplicationV2 ?? null;
const _HbsMix = globalThis.foundry?.applications?.api?.HandlebarsApplicationMixin ?? null;
const _resolved = _AppV2 && _HbsMix ? _HbsMix(_AppV2) : null;
export const WodModalShellBase = composeModalShell(_resolved);
