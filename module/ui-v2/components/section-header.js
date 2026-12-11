import { WodComponent } from "../wod-component.js";

/**
 * <wod-section-header> — collapsible section header with chevron + count badge.
 *
 * Props:
 *   title       string  required
 *   count       number  optional integer (badge hidden when undefined)
 *   collapsed   boolean default false
 *   onToggle    (collapsed: boolean) => void
 *
 * Interaction: click or Enter/Space toggles. ARIA-expanded mirrors the !collapsed state.
 */
export class WodSectionHeader extends WodComponent {
  constructor(host, props) {
    super(host, props);
    this.events = {
      "click": "onToggleClick",
      "keydown": "onKeyDown",
    };
  }

  template() { return "systems/wodsystem/templates/v2/components/section-header.hbs"; }

  async render() {
    const data = {
      title: this.props.title ?? "",
      count: this.props.count,
      hasCount: typeof this.props.count === "number",
      collapsed: !!this.props.collapsed,
    };
    const renderFn = globalThis.renderTemplate
      ?? globalThis.foundry?.applications?.handlebars?.renderTemplate;
    if (typeof renderFn === "function") return await renderFn(this.template(), data);
    const chevClass = data.collapsed ? " is-collapsed" : "";
    const aria = data.collapsed ? "false" : "true";
    const countSpan = data.hasCount ? `<span class="wod-section-count" aria-hidden="true">${data.count}</span>` : "";
    return `<div class="wod-section-header" role="button" tabindex="0" aria-expanded="${aria}"><i class="wod-section-chevron${chevClass}" aria-hidden="true"></i><span class="wod-section-title">${data.title}</span>${countSpan}</div>`;
  }

  onMount() {
    // Sync ARIA state to props (template may default differently in mock env)
    this.root?.setAttribute?.("aria-expanded", this.props.collapsed ? "false" : "true");
  }

  onToggleClick() {
    this._toggle();
  }

  onKeyDown(ev) {
    if (ev.key === "Enter" || ev.key === " " || ev.key === "Spacebar") {
      ev.preventDefault?.();
      this._toggle();
    }
  }

  _toggle() {
    const next = !this.props.collapsed;
    this.props.collapsed = next;
    this.root?.setAttribute?.("aria-expanded", next ? "false" : "true");
    if (typeof this.props.onToggle === "function") this.props.onToggle(next);
  }
}
