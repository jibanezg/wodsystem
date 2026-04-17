/**
 * WheelHandler — Quintessence/Paradox wheel logic.
 * Extracted from mage-sheet.js and technocrat-sheet.js (ADR-012).
 *
 * STORY-019: Shared static class — no stored state.
 * Left half (index 0-9): Quintessence. Right half (10-19): Paradox.
 * Type ALWAYS determined by click position — no lastWheelAddType flag.
 */
export class WheelHandler {
  /** Quintessence segment indices (left half). */
  static QUINTESSENCE_RANGE = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

  /** Paradox segment indices (right half). */
  static PARADOX_RANGE = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19];

  /**
   * Determine resource type from segment index.
   * @param {number} index — 0-19
   * @returns {"quintessence"|"paradox"}
   */
  static getTypeFromIndex(index) {
    return index < 10 ? "quintessence" : "paradox";
  }

  /**
   * Compute new value after a wheel click.
   * Clicking a filled segment removes it (decrements).
   * Clicking an empty segment fills it (increments).
   *
   * @param {number} clickIndex — segment index clicked (0-19)
   * @param {number} currentQuintessence — current Quintessence value (0-10)
   * @param {number} currentParadox — current Paradox value (0-10)
   * @returns {{ quintessence: number, paradox: number }}
   */
  static computeNewValues(clickIndex, currentQuintessence, currentParadox) {
    const type = WheelHandler.getTypeFromIndex(clickIndex);

    if (type === "quintessence") {
      // Quintessence segments: 0 = first filled, up to currentQuintessence - 1
      // Click on a filled segment = set value to that index
      // Click on empty segment = set value to that index + 1
      const segmentValue = clickIndex + 1;
      const newQuintessence = currentQuintessence >= segmentValue ? clickIndex : segmentValue;
      return {
        quintessence: Math.max(0, Math.min(10, newQuintessence)),
        paradox: currentParadox,
      };
    } else {
      // Paradox segments: index 10 = first, 19 = last
      const paradoxIndex = clickIndex - 10;
      const segmentValue = paradoxIndex + 1;
      const newParadox = currentParadox >= segmentValue ? paradoxIndex : segmentValue;
      return {
        quintessence: currentQuintessence,
        paradox: Math.max(0, Math.min(10, newParadox)),
      };
    }
  }

  /**
   * Build render data for the wheel template.
   * @param {number} quintessence — 0-10
   * @param {number} paradox — 0-10
   * @returns {{ segments: WheelSegment[] }}
   */
  static buildRenderData(quintessence, paradox) {
    const segments = [];

    // Quintessence segments (0-9)
    for (let i = 0; i < 10; i++) {
      segments.push({
        index: i,
        type: "quintessence",
        filled: i < quintessence,
      });
    }

    // Paradox segments (10-19)
    for (let i = 0; i < 10; i++) {
      segments.push({
        index: i + 10,
        type: "paradox",
        filled: i < paradox,
      });
    }

    return { segments };
  }
}
