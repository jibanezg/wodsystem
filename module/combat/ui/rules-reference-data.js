/**
 * RulesReferenceData — Static searchable index of M20 reference tables.
 * Data-driven: add new entries to TABLES array, no code changes needed.
 *
 * STORY-053: Initial set covers magick + combat charts.
 * New tables added as rules are extracted from datasource files.
 */

/**
 * @typedef {Object} RulesTable
 * @property {string} id — unique table ID
 * @property {string} category — category tab (e.g., "magick", "combat", "items")
 * @property {string} title — display title
 * @property {string[]} searchTerms — keywords for search matching
 * @property {string[][]} rows — array of row arrays (first row = headers)
 */

export const CATEGORIES = [
  { id: "combat", label: "Combat", icon: "⚔️" },
  { id: "magick", label: "Magick", icon: "✨" },
  { id: "damage", label: "Damage & Soak", icon: "🩸" },
  { id: "maneuvers", label: "Maneuvers", icon: "🥊" },
  { id: "hazards", label: "Hazards", icon: "🔥" },
  { id: "toxins", label: "Toxins", icon: "☠️" },
  { id: "items", label: "Items", icon: "🗡️" },
  { id: "healing", label: "Healing", icon: "🩹" },
  { id: "conditions", label: "Conditions", icon: "⚡" },
  { id: "spirit", label: "Spirit", icon: "👻" },
  { id: "paradox", label: "Paradox", icon: "🌀" },
  { id: "social", label: "Social", icon: "🗣️" },
];

export const TABLES = [
  // --- Combat ---
  {
    id: "initiative",
    category: "combat",
    title: "Initiative",
    searchTerms: ["initiative", "turn order", "dexterity", "wits"],
    rows: [
      ["Formula", "Notes"],
      ["1d10 + Dexterity + Wits", "Re-roll each round (optional setting)"],
      ["Spirit: 1d10 + Willpower", "Spirits use Willpower instead"],
    ],
  },
  {
    id: "multiple-actions",
    category: "combat",
    title: "Multiple Actions (Split Pool)",
    searchTerms: ["multiple actions", "split pool", "extra actions", "time sphere"],
    rows: [
      ["Actions", "Pool Rule"],
      ["1", "Full pool"],
      ["2", "Lowest pool ÷ 2 (remainder to first)"],
      ["3", "Lowest pool ÷ 3 (remainder to first)"],
      ["Full Pool (Time 3+)", "Each action uses its own full pool"],
    ],
  },

  // --- Damage & Soak ---
  {
    id: "damage-types",
    category: "damage",
    title: "Damage Types",
    searchTerms: ["damage", "bashing", "lethal", "aggravated", "soak"],
    rows: [
      ["Type", "Soak (Mortal)", "Soak (Mage)", "Healing"],
      ["Bashing (B)", "Stamina diff 6", "Stamina diff 6", "1 level/hour"],
      ["Lethal (L)", "Only with armor", "Stamina diff 6 (cinematic) or armor", "1 level/day"],
      ["Aggravated (A)", "Cannot soak", "Cannot soak (Life 3 or enchanted armor)", "1 level/week"],
    ],
  },
  {
    id: "health-levels",
    category: "damage",
    title: "Health Levels & Wound Penalties",
    searchTerms: ["health", "wound", "penalty", "incapacitated", "bruised"],
    rows: [
      ["Level", "Penalty"],
      ["Bruised", "0"],
      ["Hurt", "-1"],
      ["Injured", "-1"],
      ["Wounded", "-2"],
      ["Mauled", "-2"],
      ["Crippled", "-5"],
      ["Incapacitated", "—"],
    ],
  },

  // --- Hazards ---
  {
    id: "fire-damage",
    category: "hazards",
    title: "Fire Damage (A17)",
    searchTerms: ["fire", "burn", "aggravated", "torch", "inferno"],
    rows: [
      ["Size", "Health Levels/Turn"],
      ["Torch (part of body)", "1 Aggravated"],
      ["Bonfire (half body)", "2 Aggravated"],
      ["Inferno (engulfed)", "3 Aggravated"],
    ],
  },
  {
    id: "electrocution",
    category: "hazards",
    title: "Electrocution (A18)",
    searchTerms: ["electrocution", "shock", "electricity", "lethal"],
    rows: [
      ["Source", "Health Levels/Turn"],
      ["Wall socket", "2 Lethal"],
      ["Protective fence", "4 Lethal"],
      ["Junction box", "6 Lethal"],
      ["Subway rail", "8 Lethal"],
    ],
  },
  {
    id: "explosion-dodge",
    category: "hazards",
    title: "Dodging the Blast (A20)",
    searchTerms: ["explosion", "dodge", "grenade", "bomb", "blast"],
    rows: [
      ["Size", "Difficulty"],
      ["Small (grenade, Molotov)", "6"],
      ["Large (gas tanks, IEDs)", "8"],
      ["Huge (artillery, truck bombs)", "9"],
    ],
  },

  // --- Toxins ---
  {
    id: "toxin-difficulty",
    category: "toxins",
    title: "Toxin Difficulty by Rating (A21)",
    searchTerms: ["toxin", "poison", "drug", "resistance", "difficulty"],
    rows: [
      ["Rating", "Difficulty", "Examples"],
      ["1", "6", "Cannabis, mild poisons"],
      ["2", "7", "Alcohol (heavy), methamphetamine"],
      ["3", "7", "Cocaine, belladonna"],
      ["4", "8", "Heroin, opiates, ammonia"],
      ["5", "8", "Bleach, chlorine gas"],
      ["6", "9", "Cyanide, strong acids"],
      ["7", "9", "Nerve agents (Sarin)"],
    ],
  },

  // --- Magick ---
  {
    id: "casting-difficulty",
    category: "magick",
    title: "Casting Difficulty",
    searchTerms: ["casting", "difficulty", "arete", "coincidental", "vulgar"],
    rows: [
      ["Classification", "Base Difficulty"],
      ["Coincidental", "Highest Sphere + 3"],
      ["Vulgar (no witnesses)", "Highest Sphere + 4"],
      ["Vulgar (witnessed)", "Highest Sphere + 5"],
    ],
  },
  {
    id: "paradox-accumulation",
    category: "paradox",
    title: "Paradox Accumulation",
    searchTerms: ["paradox", "backlash", "vulgar", "botch"],
    rows: [
      ["Event", "Paradox Gained"],
      ["Coincidental success", "0"],
      ["Vulgar success (any)", "+1"],
      ["Coincidental botch", "Highest Sphere dots"],
      ["Vulgar botch", "1 + Highest Sphere dots"],
      ["Vulgar-witnessed botch", "2 + (2 × Highest Sphere dots)"],
      ["Backlash threshold", "> 5 in a single event"],
    ],
  },

  // --- Conditions ---
  {
    id: "conditions-table",
    category: "conditions",
    title: "Combat Conditions",
    searchTerms: ["stunned", "blinded", "knocked down", "grappled", "immobilized", "unconscious"],
    rows: [
      ["Condition", "Effect", "Auto-Remove"],
      ["Stunned", "Cannot act; attackers -2 diff", "Next turn"],
      ["Knocked Down", "Melee -2 diff, Ranged +2 diff; must stand", "Stand action"],
      ["Blinded", "Cannot dodge/block/parry; +2 diff visual", "GM manual"],
      ["Immobilized", "Cannot move", "GM manual"],
      ["Grappled", "CQC only", "Break free"],
      ["On Fire", "Fire damage per turn", "Extinguish action"],
      ["Unconscious", "Cannot act; helpless", "R39 recovery"],
    ],
  },

  // --- Spirit ---
  {
    id: "spirit-combat",
    category: "spirit",
    title: "Spirit Combat Pools",
    searchTerms: ["spirit", "willpower", "rage", "essence", "ephemeral"],
    rows: [
      ["Roll", "Pool", "Difficulty"],
      ["Attack", "Willpower", "6"],
      ["Damage", "Rage", "6"],
      ["Soak (spirit)", "Willpower", "6"],
      ["Soak (mage w/ Spirit Sphere)", "Stamina", "6"],
      ["Soak (mage w/o Spirit)", "Arete", "8"],
      ["HP", "Essence", "—"],
    ],
  },
];

/**
 * RulesReferenceIndex — Search and filter engine for rules tables.
 */
export class RulesReferenceIndex {
  /**
   * Search all tables for matching terms.
   * @param {string} query — 2+ character search string
   * @returns {RulesTable[]} — matching tables sorted by relevance
   */
  static search(query) {
    if (!query || query.length < 2) return TABLES;

    const q = query.toLowerCase();
    return TABLES.filter(table => {
      if (table.title.toLowerCase().includes(q)) return true;
      if (table.searchTerms.some(t => t.includes(q))) return true;
      // Search row content
      return table.rows.some(row => row.some(cell => String(cell).toLowerCase().includes(q)));
    });
  }

  /**
   * Get all tables in a category.
   * @param {string} categoryId
   * @returns {RulesTable[]}
   */
  static getByCategory(categoryId) {
    return TABLES.filter(t => t.category === categoryId);
  }

  /**
   * Get a specific table by ID.
   * @param {string} tableId
   * @returns {RulesTable|undefined}
   */
  static getTable(tableId) {
    return TABLES.find(t => t.id === tableId);
  }
}
