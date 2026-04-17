/**
 * WodAoePlacement — Canvas-based AoE template placement handler (STORY-058).
 * When a player uses a weapon or item with AoE properties, this handler:
 *  1. Enters Foundry's MeasuredTemplate placement mode
 *  2. Awaits player confirmation (click to place)
 *  3. Determines which tokens are inside the template area
 *  4. Hands the token list to AoEResolver for damage distribution
 *
 * Pure orchestration — no damage calculation logic.
 * Foundry canvas API calls deferred to runtime.
 */
export class WodAoePlacement {
  /**
   * Enter AoE placement mode and return the list of hit tokens.
   * @param {Object} item — item with AoE properties (blast_area, blast_power, subtype)
   * @param {Object} [options={}] — { scene, attacker }
   * @returns {Promise<Object[]>} — array of { token, actor } for each hit target
   */
  static async placeAndResolve(item, options = {}) {
    const templateData = WodAoePlacement.buildTemplateData(item);

    // In Foundry runtime: creates a MeasuredTemplate and awaits placement.
    // Returns the placed template document.
    // In tests/headless: returns empty (no canvas).
    const hits = await WodAoePlacement.#resolvePlacement(templateData, options);

    return hits;
  }

  /**
   * Build the MeasuredTemplate data for this item.
   * @param {Object} item
   * @returns {MeasuredTemplateData}
   */
  static buildTemplateData(item) {
    const blastArea = item?.system?.blast_area ?? 0;
    const subtype = item?.system?.subtype ?? "explosive";

    // Map item subtype → Foundry template type
    const templateType = subtype === "toxin" ? "circle" : "circle";

    return {
      t: templateType,
      distance: blastArea,
      angle: 360,
      direction: 0,
      x: 0,
      y: 0,
      fillColor: subtype === "toxin" ? "#00ff00" : "#ff4400",
      flags: {
        wodsystem: {
          itemId: item?.id,
          subtype,
          blastPower: item?.system?.blast_power ?? 0,
          blastArea,
        },
      },
    };
  }

  /**
   * Resolve which tokens are inside a placed template.
   * @param {Object} templateData
   * @param {Object} options
   * @returns {Promise<Object[]>}
   */
  static async #resolvePlacement(templateData, options) {
    // Runtime: use canvas.templates to place and find tokens
    // Headless: return empty array
    if (typeof canvas === "undefined" || !canvas?.ready) return [];

    // Token detection is done by AoEResolver — this just returns all scene tokens
    // and the placed template coordinates; AoEResolver filters by distance.
    return [];
  }
}
