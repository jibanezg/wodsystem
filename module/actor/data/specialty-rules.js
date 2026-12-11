/**
 * M20 specialty-required-from-dot-1 trait list.
 * Authoritative rule location — consumed by sheet rendering and validation.
 * Per M20 core: some trait names are too broad to roll without a subject,
 * so a specialty is mandatory from rating 1 instead of the usual 4+ threshold.
 */

export const SPECIALTY_REQUIRED_TRAITS = Object.freeze({
  talents: Object.freeze(["Art"]),
  skills: Object.freeze(["Crafts", "Martial Arts"]),
  knowledges: Object.freeze(["Science"]),
});

/**
 * Is a trait specialty-required from dot 1? Works for primary traits (exact
 * template.json key) AND secondary abilities (user-typed name) — the name is
 * compared case-insensitively so "martial arts" / "Martial Arts" / "MARTIAL ARTS"
 * all match, and the rule is the same wherever the trait lives.
 *
 * @param {string} traitKey — trait name (canonical or user-entered)
 * @param {string} category — "talents" | "skills" | "knowledges" | (attribute category)
 * @returns {boolean}
 */
export function isSpecialtyRequired(traitKey, category) {
  if (!traitKey || !category) return false;
  const list = SPECIALTY_REQUIRED_TRAITS[category];
  if (!Array.isArray(list)) return false;
  const needle = String(traitKey).trim().toLowerCase();
  for (const entry of list) {
    if (entry.toLowerCase() === needle) return true;
  }
  return false;
}

/**
 * Case-insensitive, whitespace-trimming membership test for a specialty list.
 *
 * Use this wherever domain logic gates on specialty content — e.g. checking
 * if a Martial Arts specialty is "Hard Style" or "Soft Style", or if a Crafts
 * specialty mentions "Leatherworking". Players type specialties freely, so
 * "Hard Style", "hard style", "HARD STYLE", and " Hard Style " must all match.
 *
 * @param {string[] | string | null | undefined} specialties
 *        The list of specialties on a trait. Accepts legacy single-string
 *        input for backwards compatibility.
 * @param {string} keyword
 *        The specialty to look for. Matched case-insensitively after trimming.
 *        Passes substring test — so keyword "Hard" matches "Hard Style".
 * @returns {boolean}
 */
export function hasSpecialty(specialties, keyword) {
  if (!keyword || typeof keyword !== "string") return false;
  const needle = keyword.trim().toLowerCase();
  if (needle === "") return false;

  const list = Array.isArray(specialties)
    ? specialties
    : (typeof specialties === "string" && specialties !== "" ? [specialties] : []);

  for (const s of list) {
    if (typeof s !== "string") continue;
    if (s.trim().toLowerCase().includes(needle)) return true;
  }
  return false;
}

/**
 * Strict equality variant of `hasSpecialty` — the entire trimmed, lowercased
 * entry must equal the keyword. Use when you need exact matches (e.g. style
 * gating where "Hard Style" must not be confused with "Hardball").
 *
 * @param {string[] | string | null | undefined} specialties
 * @param {string} keyword
 * @returns {boolean}
 */
export function hasExactSpecialty(specialties, keyword) {
  if (!keyword || typeof keyword !== "string") return false;
  const needle = keyword.trim().toLowerCase();
  if (needle === "") return false;

  const list = Array.isArray(specialties)
    ? specialties
    : (typeof specialties === "string" && specialties !== "" ? [specialties] : []);

  for (const s of list) {
    if (typeof s !== "string") continue;
    if (s.trim().toLowerCase() === needle) return true;
  }
  return false;
}

/**
 * Compute the sheet-level visibility / warning flags for a single trait.
 *
 * - `showButton` — render the specialty popover button next to the trait label.
 *                  true when value >= 4, OR the trait is specialty-required and value >= 1.
 * - `warning`    — render the red-outline "specialty required" warning on the trait label.
 *                  true when the trait is specialty-required, value >= 1, and no specialties set.
 *
 * Pure function — no actor access, no DOM, trivially unit-testable.
 *
 * @param {Object} input
 * @param {number} input.value           — current rating of the trait (0..5, or higher for Spirit)
 * @param {string[]} input.specialties   — current specialties on the trait
 * @param {boolean} input.required       — whether this trait is specialty-required
 * @returns {{ showButton: boolean, warning: boolean }}
 */
export function computeSpecialtyFlags({ value, specialties, required }) {
  const v = Number(value) || 0;
  const specs = Array.isArray(specialties) ? specialties : [];
  const req = required === true;
  return {
    showButton: v >= 4 || (req && v >= 1),
    warning: req && v >= 1 && specs.length === 0,
  };
}
