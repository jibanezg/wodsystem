import { WodComponent } from "../wod-component.js";

/**
 * <wod-popover-button> — button that toggles a focused popover.
 *
 * Props:
 *   label             string  button label
 *   icon              string  optional CSS class for an <i> icon
 *   onOpen            () => void   fires when popover opens
 *   onClose           () => void   fires when popover closes
 *   popoverContent    string|fn    HTML string or () => string  rendered into the popover
 *
 * Single-popover policy: opening any popover closes the currently-open one across the whole document.
 *
 * Dismiss triggers:
 *   - Escape key
 *   - Click outside the popover
 *   - Programmatic .close()
 */
export class WodPopoverButton extends WodComponent {
  /** Tracks the currently open popover so the policy is global. */
  static _openInstance = null;

  constructor(host, props) {
    super(host, props);
    this.events = { "click": "onButtonClick" };
    this._popover = null;
    this._isOpen = false;
    this._docKeyHandler = null;
    this._docClickHandler = null;
  }

  template() { return "systems/wodsystem/templates/v2/components/popover-button.hbs"; }

  async render() {
    const data = { label: this.props.label ?? "", icon: this.props.icon };
    const renderFn = globalThis.renderTemplate
      ?? globalThis.foundry?.applications?.handlebars?.renderTemplate;
    if (typeof renderFn === "function") return await renderFn(this.template(), data);
    const iconHtml = data.icon ? `<i class="wod-popover-icon ${data.icon}" aria-hidden="true"></i>` : "";
    return `<button type="button" class="wod-popover-button" aria-expanded="false" aria-haspopup="dialog">${iconHtml}<span class="wod-popover-label">${data.label}</span></button>`;
  }

  onMount() {
    // Ensure ARIA state reflects component state regardless of template defaults
    this.root?.setAttribute?.("aria-expanded", this._isOpen ? "true" : "false");
  }

  onButtonClick() {
    this._isOpen ? this.close() : this.open();
  }

  /** Open the popover. Closes any other open popover first (single-popover policy). */
  open() {
    if (this._isOpen) return;
    if (WodPopoverButton._openInstance && WodPopoverButton._openInstance !== this) {
      WodPopoverButton._openInstance.close();
    }
    WodPopoverButton._openInstance = this;
    this._isOpen = true;
    this.root.setAttribute?.("aria-expanded", "true");
    if (typeof this.props.onOpen === "function") this.props.onOpen();
    this._installDismissHandlers();
  }

  /** Close the popover (idempotent). */
  close() {
    if (!this._isOpen) return;
    this._isOpen = false;
    this.root?.setAttribute?.("aria-expanded", "false");
    if (WodPopoverButton._openInstance === this) WodPopoverButton._openInstance = null;
    this._removeDismissHandlers();
    if (typeof this.props.onClose === "function") this.props.onClose();
  }

  /** Returns whether the popover is currently open (read-only). */
  get isOpen() { return this._isOpen; }

  // --- internal -------------------------------------------------------------

  _installDismissHandlers() {
    const doc = globalThis.document;
    if (!doc?.addEventListener) return;
    this._docKeyHandler = (ev) => { if (ev.key === "Escape") this.close(); };
    this._docClickHandler = (ev) => {
      if (this.root && typeof this.root.contains === "function" && !this.root.contains(ev.target)) {
        this.close();
      }
    };
    doc.addEventListener("keydown", this._docKeyHandler);
    doc.addEventListener("mousedown", this._docClickHandler);
  }

  _removeDismissHandlers() {
    const doc = globalThis.document;
    if (!doc?.removeEventListener) return;
    if (this._docKeyHandler) doc.removeEventListener("keydown", this._docKeyHandler);
    if (this._docClickHandler) doc.removeEventListener("mousedown", this._docClickHandler);
    this._docKeyHandler = null;
    this._docClickHandler = null;
  }

  onUnmount() {
    if (this._isOpen) this.close();
  }
}
