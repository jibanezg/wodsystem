/**
 * ResourceGate — Resource tier access validation for inventory.
 * STORY-023: Determines if an actor can acquire an item based on Resources background.
 *
 * Rules:
 *  - tier 0 = free (always available)
 *  - Resources >= tier + 1 = unlimited
 *  - Resources == tier = limited (once per in-game month)
 *  - Resources < tier = unavailable (requires GM batch approval)
 */
export class ResourceGate {
  /**
   * Check item availability for an actor.
   * @param {number} resourcesRating — actor's Resources background rating
   * @param {number} itemTier — item's resource_tier (0-10)
   * @returns {"available"|"limited"|"unavailable"}
   */
  static check(resourcesRating, itemTier) {
    if (itemTier === 0) return "available";
    if (resourcesRating >= itemTier + 1) return "available";
    if (resourcesRating >= itemTier) return "limited";
    return "unavailable";
  }

  /**
   * Check if an actor has exceeded their monthly limit for a tier.
   * @param {number} resourcesRating
   * @param {number} itemTier
   * @param {number} acquisitionsThisMonth — count of tier-matched purchases this month
   * @returns {boolean} — true if further purchases are blocked
   */
  static isMonthlyLimitReached(resourcesRating, itemTier, acquisitionsThisMonth) {
    const availability = ResourceGate.check(resourcesRating, itemTier);
    if (availability === "available") return false; // unlimited
    if (availability === "limited") return acquisitionsThisMonth >= 1;
    return true; // unavailable
  }

  /**
   * Filter a catalog of items by actor accessibility.
   * @param {Object[]} items — array of item objects with system.resource_tier
   * @param {number} resourcesRating
   * @param {Object} [options={}] — { showHidden, isGM }
   * @returns {CatalogEntry[]}
   */
  static filterCatalog(items, resourcesRating, options = {}) {
    return items
      .filter(item => {
        if (item.system?.hidden && !options.showHidden) return false;
        return true;
      })
      .map(item => ({
        item,
        availability: ResourceGate.check(resourcesRating, item.system?.resource_tier ?? 0),
      }));
  }
}
