/**
 * VETO_FIELD_CONFIG — Data-driven configuration for veto-able Tier 3 maneuver fields.
 * STORY 9-5: Each entry maps a declaration field to a human-readable label and formatter.
 * New Tier 3 fields become veto-able by adding an entry here — zero dialog code changes.
 */
export const VETO_FIELD_CONFIG = [
  {
    key: "appliesEffect",
    label: "Effect on Target",
    format: (val) => val || "Unknown effect",
  },
  {
    key: "appliesEffectToSelf",
    label: "Effect on Self",
    format: (val) => val || "Unknown effect",
  },
  {
    key: "secondaryRoll",
    label: "Secondary Roll",
    format: (val) => {
      if (!val) return "Secondary roll";
      const attr = val.attribute ?? val.pool ?? "?";
      const diff = val.difficulty ?? 6;
      return `${attr} vs diff ${diff}${val.condition ? ` → ${val.condition}` : ""}`;
    },
  },
  {
    key: "selfEffect",
    label: "Self-Condition",
    format: (val) => {
      if (!val) return "Self-condition";
      return val.condition ?? val.effectId ?? "Condition on attacker";
    },
  },
  {
    key: "ongoingEffect",
    label: "Ongoing Effect",
    format: (val) => {
      if (!val) return "Ongoing effect";
      const dmg = val.damage ?? "?";
      const type = val.damageType ?? "B";
      return `${dmg} ${type} per round`;
    },
  },
  {
    key: "secondPhase",
    label: "Second Phase",
    format: (val) => {
      if (!val) return "Phase 2";
      const pool = val.pool ?? val.attribute ?? "?";
      const diff = val.difficulty ?? 6;
      return `Phase 2: ${pool} vs diff ${diff}`;
    },
  },
  // NOTE: armorInteraction, damageUsesTargetStat, and addsSuccessesToDamage are intentionally
  // excluded. These are pre-resolution modifiers baked into the damage pipeline before the roll
  // occurs. The GM can adjust pool/difficulty to account for them instead of vetoing.
];

/**
 * Get the veto-able items for a declaration by checking which Tier 3 fields are non-null.
 * @param {Object} declaration — an ActionDeclaration from the queue
 * @returns {Array<{ key: string, label: string, summary: string }>}
 */
export function getVetoableItems(declaration) {
  const items = [];
  for (const config of VETO_FIELD_CONFIG) {
    const val = declaration[config.key];
    if (val != null && val !== false && val !== "") {
      let summary;
      try {
        summary = config.format(val);
      } catch {
        summary = config.label;
      }
      items.push({ key: config.key, label: config.label, summary });
    }
  }
  return items;
}
