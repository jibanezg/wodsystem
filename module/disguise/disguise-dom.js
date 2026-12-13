/**
 * GM Disguise in text (STORY-14.3, PROP-011): swaps the real names / pictures of the characters
 * disguised to this viewer for their monster's, inside an element this client is showing (a chat
 * message, a combat window, a dialog). The stored message / data stays true — the GM, the owner
 * and the logs see the real names.
 *
 * Pure DOM walking over `childNodes` (no TreeWalker), so it runs on any node-like tree.
 */

const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "INPUT", "TEXTAREA", "PROSE-MIRROR", "CODE", "PRE"]);
const SWAP_ATTRS = ["title", "alt", "data-tooltip", "aria-label"];
const LETTER = "[\\p{L}\\p{N}_]";

/** Nodes already swapped: a later pass (re-render hooks) never swaps a monster name again. */
const done = new WeakSet();

/**
 * The swap table for one viewer: real name → monster name, real picture → monster picture.
 * @param {Array<{ realNames: string[], realImgs: string[], name: string, img: string }>} entries
 */
export function makeSwapTable(entries) {
  const names = new Map();
  const imgs = new Map();
  for (const e of entries ?? []) {
    for (const n of e.realNames ?? []) {
      const real = String(n ?? "").trim();
      if (real && real !== e.name) names.set(real, e.name);
    }
    for (const src of e.realImgs ?? []) if (src && src !== e.img) imgs.set(src, e.img);
  }
  const ordered = [...names.keys()].sort((a, b) => b.length - a.length); // "Raiden Kade" before "Raiden"
  const pattern = ordered.length
    ? new RegExp(`(?<!${LETTER})(?:${ordered.map(escapeRegExp).join("|")})(?!${LETTER})`, "gu")
    : null;
  return { names, imgs, pattern, empty: !names.size && !imgs.size };
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Swap every whole real name in a string. */
export function swapText(text, table) {
  if (!text || !table?.pattern) return text;
  table.pattern.lastIndex = 0;
  return String(text).replace(table.pattern, (m) => table.names.get(m) ?? m);
}

function isEditable(el) {
  return el.isContentEditable === true || el.getAttribute?.("contenteditable") === "true"
    || el.classList?.contains?.("ProseMirror") || el.classList?.contains?.("editor-content");
}

/**
 * Swap names / pictures inside `root` (in place). Skips inputs, editors and code, so nothing typed
 * or saved ever picks up a monster name.
 * @returns {number} how many swaps were made
 */
export function disguiseElement(root, table) {
  if (!root || !table || table.empty) return 0;
  let count = 0;
  const visit = (node) => {
    if (node.nodeType === 3) {
      if (done.has(node)) return;
      done.add(node);
      const next = swapText(node.nodeValue, table);
      if (next !== node.nodeValue) { node.nodeValue = next; count++; }
      return;
    }
    if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) return;
    if (node.nodeType === 1) {
      if (SKIP_TAGS.has(String(node.tagName).toUpperCase()) || isEditable(node)) return;
      if (!done.has(node)) {
        done.add(node);
        for (const attr of SWAP_ATTRS) {
          const v = node.getAttribute?.(attr);
          if (!v) continue;
          const next = swapText(v, table);
          if (next !== v) { node.setAttribute(attr, next); count++; }
        }
        if (String(node.tagName).toUpperCase() === "IMG") {
          const src = node.getAttribute?.("src");
          if (src && table.imgs.has(src)) { node.setAttribute("src", table.imgs.get(src)); count++; }
        }
      }
    }
    for (const child of [...(node.childNodes ?? [])]) visit(child);
  };
  visit(root);
  return count;
}
