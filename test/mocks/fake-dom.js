/**
 * A tiny DOM stand-in for node tests (no jsdom): elements with attributes, children, classList,
 * querySelectorAll on `[attr="value"]`, and text nodes.
 */
export function text(value) {
  return { nodeType: 3, nodeValue: value };
}

export function el(tag, attrs = {}, children = []) {
  const node = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    attrs: { ...attrs },
    childNodes: [...children],
    getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; },
    setAttribute(name, v) { this.attrs[name] = String(v); },
    classList: { contains: (c) => String(node.attrs.class ?? "").split(/\s+/).includes(c) },
    remove() { node.parent && (node.parent.childNodes = node.parent.childNodes.filter(n => n !== node)); },
    querySelectorAll(selector) {
      const m = /^\[([\w-]+)="([^"]*)"\]$/.exec(selector);
      const out = [];
      const walk = (n) => {
        for (const c of n.childNodes ?? []) {
          if (c.nodeType !== 1) continue;
          if (m && c.getAttribute(m[1]) === m[2]) out.push(c);
          walk(c);
        }
      };
      walk(node);
      return out;
    },
    get textContent() {
      return node.childNodes.map(c => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join("");
    },
  };
  for (const c of children) if (c && typeof c === "object") c.parent = node;
  return node;
}
