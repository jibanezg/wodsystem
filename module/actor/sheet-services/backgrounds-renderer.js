/**
 * BackgroundsRenderer — Shared background list rendering logic.
 * Handles expand/collapse, linked item display (ADR-011 additive link).
 *
 * STORY-020: Static class — computes display data from actor backgrounds.
 */
export class BackgroundsRenderer {
  /**
   * Build backgrounds render data.
   * @param {Object} actor — actor with system.backgrounds
   * @returns {BackgroundRenderData[]}
   */
  static buildRenderData(actor) {
    const backgrounds = actor.system?.backgrounds ?? [];
    if (!Array.isArray(backgrounds)) return [];

    return backgrounds.map((bg, index) => ({
      index,
      name: bg.name ?? "Unknown",
      rating: bg.rating ?? 0,
      notes: bg.notes ?? "",
      hasLinkedItem: !!bg.linked_item_id,
      linkedItemId: bg.linked_item_id ?? null,
      expanded: bg.expanded ?? false,
    }));
  }

  /**
   * Check if a background has a linked item (device, wonder, etc.).
   * Does NOT load the item — just provides the ID for UI linking (ADR-011).
   * @param {Object} background
   * @returns {boolean}
   */
  static hasLinkedItem(background) {
    return !!background?.linked_item_id;
  }
}
