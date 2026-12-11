/**
 * Special Advantage → combat capability flags.
 *
 * ADR-019: this is a capability SOURCE, called only from CombatSnapshot. Domain classes
 * (SoakCalculator, ManeuverRegistry gates) read the resulting `snapshot.capabilities.*`
 * flags and never look at Special Advantage names themselves.
 *
 * Entries live at `actor.system.advantages.sAdvantages[]` (Spirits and Paragon Hybrids):
 *   { id, refId?, name, points?, aggravated?, forms?: ["bite"|"claw"|"gore"], notes? }
 * Matching uses the reference id when present, else the normalised name, so entries
 * added before `refId` existed still count.
 */

const KEYS = {
  naturalWeapons: "clawsfangsorhorns",
  armor: "armor",
  soakLethal: "soaklethaldamage",
  soakAggravated: "soakaggravateddamage",
};

export const NATURAL_WEAPON_FORMS = ["bite", "claw", "gore"];

const normalise = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

function findEntry(entries, key) {
  return entries.find(e => normalise(e?.refId) === key || normalise(e?.name) === key) ?? null;
}

/**
 * @param {Object} system - actor.system
 * @param {(flag: string) => boolean} [hasEffectFlag] - effect flag lookup from the snapshot
 * @returns {{
 *   hasNaturalWeapons: boolean,
 *   naturalWeaponForms: string[],
 *   naturalWeaponDamageType: "L"|"A",
 *   naturalArmor: number,
 *   naturalArmorSoaksAggravated: boolean,
 *   soaksLethalDamage: boolean,
 *   soaksAggravatedDamage: boolean,
 * }}
 */
export function computeSpecialAdvantageCapabilities(system, hasEffectFlag = () => false) {
  const raw = system?.advantages?.sAdvantages;
  const entries = Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : []);

  // Claws, Fangs, or Horns — 3/5/7 pts buy 1/2/3 forms; double cost = aggravated.
  const cfh = findEntry(entries, KEYS.naturalWeapons);
  const pickedForms = Array.isArray(cfh?.forms)
    ? cfh.forms.filter(f => NATURAL_WEAPON_FORMS.includes(f))
    : [];
  const hasNaturalWeapons = !!cfh || hasEffectFlag("grantsNaturalWeapons");
  // No forms ticked = the GM hasn't narrowed it down; allow all three.
  const naturalWeaponForms = hasNaturalWeapons
    ? (pickedForms.length > 0 ? pickedForms : [...NATURAL_WEAPON_FORMS])
    : [];

  // Armor — one soak die per point; lets the creature soak lethal; double cost soaks aggravated.
  const armor = findEntry(entries, KEYS.armor);
  const naturalArmor = armor ? Math.max(0, Math.trunc(Number(armor.points) || 0)) : 0;

  const soakAgg = !!findEntry(entries, KEYS.soakAggravated);
  const soakLethal = soakAgg || !!findEntry(entries, KEYS.soakLethal);

  return {
    hasNaturalWeapons,
    naturalWeaponForms,
    naturalWeaponDamageType: cfh?.aggravated ? "A" : "L",
    naturalArmor,
    naturalArmorSoaksAggravated: !!(armor?.aggravated) && naturalArmor > 0,
    soaksLethalDamage: soakLethal || hasEffectFlag("soaksLethal"),
    soaksAggravatedDamage: soakAgg || hasEffectFlag("soaksAggravated"),
  };
}
