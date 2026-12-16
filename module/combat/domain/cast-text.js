/**
 * PROP-007: casting text through game.i18n (WODSYSTEM.Combat.Cast.Text.*), falling back to the
 * English given here when the key is missing (an older lang file, unit tests).
 * @param {string} key — under WODSYSTEM.Combat.Cast.Text
 * @param {string} english — the English text, with {placeholders}
 * @param {Object} [data]
 */
export function castText(key, english, data = {}) {
  const full = `WODSYSTEM.Combat.Cast.Text.${key}`;
  let s = null;
  try {
    const i18n = globalThis.game?.i18n;
    s = Object.keys(data).length ? i18n?.format?.(full, data) : i18n?.localize?.(full);
  } catch { /* not ready */ }
  if (!s || s === full) s = String(english).replace(/\{(\w+)\}/g, (_, k) => (data[k] ?? ""));
  return s;
}
