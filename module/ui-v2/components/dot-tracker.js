import { WodComponent } from "../wod-component.js";

/**
 * <wod-dot-tracker> — primitive dot rating component.
 *
 * Props:
 *   value         number  current rating (0..max)
 *   max           number  maximum rating (default 5)
 *   onChange      (v) => void
 *   disabled      bool    when true, no interaction
 *   ariaLabel     string  optional aria-label
 *
 * Interaction:
 *   - Click dot at 1-indexed position i  ->  value = i
 *   - Click the dot that represents the current value  ->  value = value - 1 (clears)
 *   - Keyboard: ArrowUp/Right increments, ArrowDown/Left decrements (clamped to [0, max])
 */
export class WodDotTracker extends WodComponent {
  constructor(host, props) {
    super(host, props);
    this.events = {
      "click .wod-dot": "onDotClick",
      "keydown": "onKeyDown",
    };
  }

  template() { return "systems/wodsystem/templates/v2/components/dot-tracker.hbs"; }

  async render() {
    const max = this.props.max ?? 5;
    const value = Math.max(0, Math.min(this.props.value ?? 0, max));
    const data = {
      max,
      value,
      disabled: !!this.props.disabled,
      ariaLabel: this.props.ariaLabel,
      dots: Array.from({ length: max }, (_, i) => ({
        index: i + 1,
        filled: (i + 1) <= value,
      })),
    };
    const renderFn = globalThis.renderTemplate
      ?? globalThis.foundry?.applications?.handlebars?.renderTemplate;
    if (typeof renderFn === "function") return await renderFn(this.template(), data);
    // Fallback (used in tests) — synthesise an HTML string matching the template shape
    return synthDotTrackerHtml(data);
  }

  onDotClick(ev, target) {
    if (this.props.disabled) return;
    const idx = Number(target.getAttribute?.("data-index"));
    if (!Number.isFinite(idx)) return;
    const cur = this.props.value ?? 0;
    const next = idx === cur ? idx - 1 : idx;
    this._emitChange(next);
  }

  onKeyDown(ev) {
    if (this.props.disabled) return;
    const max = this.props.max ?? 5;
    const cur = this.props.value ?? 0;
    let next = cur;
    if (ev.key === "ArrowUp" || ev.key === "ArrowRight")   next = Math.min(max, cur + 1);
    if (ev.key === "ArrowDown" || ev.key === "ArrowLeft")  next = Math.max(0, cur - 1);
    if (next !== cur) {
      ev.preventDefault?.();
      this._emitChange(next);
    }
  }

  _emitChange(v) {
    if (typeof this.props.onChange === "function") this.props.onChange(v);
  }
}

function synthDotTrackerHtml(data) {
  const dotHtml = data.dots
    .map(d => `<span class="wod-dot${d.filled ? " is-filled" : ""}" data-index="${d.index}" aria-hidden="true"></span>`)
    .join("");
  const ariaLabel = data.ariaLabel ? ` aria-label="${data.ariaLabel}"` : "";
  return `<div class="wod-dot-tracker${data.disabled ? " is-disabled" : ""}" role="slider" aria-valuemin="0" aria-valuemax="${data.max}" aria-valuenow="${data.value}"${ariaLabel} tabindex="${data.disabled ? -1 : 0}">${dotHtml}</div>`;
}
