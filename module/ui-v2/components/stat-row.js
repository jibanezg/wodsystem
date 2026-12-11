import { WodComponent } from "../wod-component.js";
import { WodDotTracker } from "./dot-tracker.js";
import { WodPopoverButton } from "./popover-button.js";

/**
 * <wod-stat-row> — trait label + dot tracker + (optional) popover button.
 *
 * Props:
 *   label                string  trait name (e.g., "Strength")
 *   value                number  current rating (0..max)
 *   max                  number  max rating (default 5)
 *   specialties          string[] current specialties
 *   specialtyRequired    boolean  when true and value > 0, requires at least one specialty
 *   onChange             (v) => void
 *   onSpecialtyChange    (specs[]) => void
 *
 * The popover button is shown when value >= 4 OR specialtyRequired === true.
 * Visual "required-but-empty" state when specialtyRequired AND no specialties.
 */
export class WodStatRow extends WodComponent {
  constructor(host, props) {
    super(host, props);
    this._dotTracker = null;
    this._popover = null;
  }

  template() { return "systems/wodsystem/templates/v2/components/stat-row.hbs"; }

  /** Whether the popover button should appear. */
  get _showPopoverButton() {
    const value = this.props.value ?? 0;
    return value >= 4 || !!this.props.specialtyRequired;
  }

  /** Whether the row is in the "required-but-empty" warning state. */
  get _requiredButEmpty() {
    const value = this.props.value ?? 0;
    return !!this.props.specialtyRequired && value > 0
      && (this.props.specialties?.length ?? 0) === 0;
  }

  async render() {
    const data = {
      label: this.props.label ?? "",
      showPopoverButton: this._showPopoverButton,
      requiredButEmpty: this._requiredButEmpty,
    };
    const renderFn = globalThis.renderTemplate
      ?? globalThis.foundry?.applications?.handlebars?.renderTemplate;
    if (typeof renderFn === "function") return await renderFn(this.template(), data);
    const reqClass = data.requiredButEmpty ? " is-required-but-empty" : "";
    const reqMarker = data.requiredButEmpty ? `<span class="wod-stat-required-marker" aria-hidden="true">*</span>` : "";
    const popoverSlot = data.showPopoverButton ? `<div class="wod-stat-popover" data-slot="popover"></div>` : "";
    return `<div class="wod-stat-row${reqClass}"><span class="wod-stat-label">${data.label}</span><div class="wod-stat-dots" data-slot="dots"></div>${popoverSlot}${reqMarker}</div>`;
  }

  onMount() {
    // Mount child: dot tracker
    const dotsSlot = this._findSlot("dots");
    if (dotsSlot) {
      this._dotTracker = new WodDotTracker(dotsSlot, {
        value: this.props.value,
        max: this.props.max,
        ariaLabel: `${this.props.label} rating`,
        onChange: (v) => {
          if (typeof this.props.onChange === "function") this.props.onChange(v);
        },
      });
      this._dotTracker.mount();
    }

    // Mount child: popover button (if visible)
    if (this._showPopoverButton) {
      const popSlot = this._findSlot("popover");
      if (popSlot) {
        this._popover = new WodPopoverButton(popSlot, {
          label: this._popoverLabel(),
          icon: "fas fa-edit",
          onOpen: () => {
            // The popover content (specialty editor) is hosted by the consumer; we just signal.
            if (typeof this.props.onSpecialtyChange === "function") {
              // No-op here — consumer wires the actual editor via a separate mechanism.
            }
          },
        });
        this._popover.mount();
      }
    }
  }

  onUnmount() {
    this._dotTracker?.unmount();
    this._popover?.unmount();
    this._dotTracker = null;
    this._popover = null;
  }

  _popoverLabel() {
    const specs = this.props.specialties ?? [];
    if (specs.length === 0) return this.props.specialtyRequired ? "Add specialty *" : "Add specialty";
    return specs.length === 1 ? specs[0] : `${specs[0]} (+${specs.length - 1})`;
  }

  _findSlot(name) {
    if (!this.root) return null;
    if (typeof this.root.querySelector === "function") {
      const el = this.root.querySelector(`[data-slot="${name}"]`);
      if (el) return el;
    }
    // Fallback for mock nodes — children list traversal
    const stack = [...(this.root.children ?? [])];
    while (stack.length) {
      const n = stack.shift();
      if (n.getAttribute?.("data-slot") === name) return n;
      if (n.children) stack.push(...n.children);
    }
    return null;
  }
}
