/**
 * scroll-preserve — captures scrollTop on every [data-scroll-key] element inside a
 * sheet, runs an async mutator (typically actor.update), then restores scrollTop
 * after the next paint.
 *
 * STORY-12.4 (carries forward the load-bearing pattern catalogued in 12-1 §1.1):
 * "Any handler that calls actor.update() must capture scrollTop before, call update
 *  with {render: false}, restore scrollTop after, OR Foundry re-renders to top."
 *
 * The v2 pattern uses a wrapper instead of inlining capture/restore in every handler:
 *
 *   await preserveScroll(this, () => this.actor.update({ ... }));
 *
 * @param {object} sheet      An ApplicationV2-style sheet with `.element` (root DOM)
 * @param {() => Promise<*>} mutator   The async work that may trigger re-render
 * @returns {Promise<*>}      Resolves to whatever mutator resolved to
 */
export async function preserveScroll(sheet, mutator) {
  const root = sheet?.element;
  const captures = captureScrollPositions(root);
  const result = await mutator();
  await restoreScrollPositions(root, captures);
  return result;
}

/**
 * Capture scrollTop on all [data-scroll-key] elements under `root`.
 * Returns a map of key -> scrollTop.
 *
 * @param {Element|null} root
 * @returns {Map<string, number>}
 */
export function captureScrollPositions(root) {
  const captures = new Map();
  if (!root || typeof root.querySelectorAll !== "function") return captures;
  const nodes = root.querySelectorAll("[data-scroll-key]");
  for (const node of nodes) {
    const key = node.getAttribute?.("data-scroll-key") ?? node.dataset?.scrollKey;
    if (!key) continue;
    captures.set(key, node.scrollTop ?? 0);
  }
  return captures;
}

/**
 * Restore scrollTop on every [data-scroll-key] element matching the captured map.
 * Waits one animation frame so the re-render has flushed before applying scrollTop.
 *
 * @param {Element|null} root
 * @param {Map<string, number>} captures
 * @returns {Promise<void>}
 */
export function restoreScrollPositions(root, captures) {
  if (!root || captures.size === 0) return Promise.resolve();
  return new Promise((resolve) => {
    const apply = () => {
      const nodes = root.querySelectorAll?.("[data-scroll-key]") ?? [];
      for (const node of nodes) {
        const key = node.getAttribute?.("data-scroll-key") ?? node.dataset?.scrollKey;
        if (!key) continue;
        const top = captures.get(key);
        if (top !== undefined) node.scrollTop = top;
      }
      resolve();
    };
    if (typeof globalThis.requestAnimationFrame === "function") {
      globalThis.requestAnimationFrame(apply);
    } else {
      // Test env or environments without rAF: apply synchronously
      apply();
    }
  });
}
