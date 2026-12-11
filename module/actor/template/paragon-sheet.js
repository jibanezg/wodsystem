import { SpiritSheet } from "./spirit-sheet.js";
import { computeSpecialAdvantageCapabilities, NATURAL_WEAPON_FORMS } from "../../combat/special-advantage-capabilities.js";
import { deadlyDemiseConfig, muskConfig, mutagenConfig } from "../../combat/domain/creature-powers.js";

/**
 * Paragon Hybrid sheet (Project Paragon, Anastasia campaign) — a human body rebuilt
 * around a bound spirit.
 *
 * Built by MERGING existing sheets, not by new UI:
 *  - class: extends SpiritSheet, so Charms / Special Advantages (pickers, descriptions,
 *    tooltips, chat cards), the Essence box and the select-width fix are the Spirit
 *    sheet's own code;
 *  - template: the Mortal sheet's partials for the human side (attributes, abilities,
 *    Willpower, backgrounds, health...) plus the Spirit partials for the spirit side;
 *  - styling: the form carries both `mortal` and `spirit` classes, theme = Spirit.
 *
 * Only two things are hybrid-specific:
 *  - Essence maximum = Willpower (Mortal track) + Rage + Gnosis + a Storyteller bonus, derived
 *    in WodActor; the Essence box's maximum +/- adjust that bonus (inherited from SpiritSheet);
 *  - the "hybrid details" block (Special Advantage points/forms/aggravated, variant notes,
 *    Assimilate) that the combat automation reads.
 */
export class ParagonSheet extends SpiritSheet {
    /** @override */
    static get defaultOptions() {
        return foundry.utils.mergeObject(super.defaultOptions, {
            classes: ["wod", "sheet", "actor", "mortal", "spirit", "paragon"],
            template: "systems/wodsystem/templates/actor/paragon-sheet.html"
        });
    }

    /** @override */
    async getData() {
        const context = await super.getData(); // Spirit: charm/S-Advantage lists + selected entries
        const system = this.actor.system;

        const essence = system.advantages?.essence ?? {};
        context.hybridEssence = {
            base: Number(essence.base) || 0,
            bonus: Number(essence.bonus) || 0,
            maximum: Number(essence.maximum) || 0,
        };

        const caps = computeSpecialAdvantageCapabilities(system);
        const demise = deadlyDemiseConfig(system);
        const musk = muskConfig(system);
        const mutagen = mutagenConfig(system);
        const formLabel = (f) => game.i18n.localize(`WODSYSTEM.Paragon.Form.${f}`);

        context.paragonSAdvantages = (context.selectedSAdvantages ?? []).map(sa => {
            const key = String(sa.name ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
            const isNaturalWeapons = key === "clawsfangsorhorns";
            const isArmor = key === "armor";
            const forms = Array.isArray(sa.forms) ? sa.forms : [];
            let combatNote = "";
            if (isNaturalWeapons) {
                combatNote = game.i18n.format("WODSYSTEM.Paragon.CombatNaturalWeapons", {
                    forms: caps.naturalWeaponForms.map(formLabel).join(" / "),
                    type: game.i18n.localize(caps.naturalWeaponDamageType === "A" ? "WODSYSTEM.Paragon.Aggravated" : "WODSYSTEM.Paragon.Lethal"),
                });
            } else if (isArmor) {
                combatNote = caps.naturalArmor > 0
                    ? game.i18n.format("WODSYSTEM.Paragon.CombatArmor", { dice: caps.naturalArmor })
                    : game.i18n.localize("WODSYSTEM.Paragon.CombatArmorNoPoints");
            } else if (key === "deadlydemise" && demise) {
                combatNote = game.i18n.format("WODSYSTEM.CreaturePowers.DeadlyDemiseNote", {
                    dice: demise.dice, type: demise.damageType, radius: demise.radiusMeters,
                    chain: demise.chain ? game.i18n.localize("WODSYSTEM.CreaturePowers.DeadlyDemiseChain") : "",
                });
            } else if (key === "musk" && musk) {
                combatNote = game.i18n.format("WODSYSTEM.CreaturePowers.MuskNote", { range: musk.rangeMeters });
            } else if (sa.mutagen && mutagen) {
                combatNote = game.i18n.format("WODSYSTEM.CreaturePowers.MutagenNote", { radius: mutagen.radiusMeters });
            } else if (key === "soaklethaldamage") {
                combatNote = game.i18n.localize("WODSYSTEM.Paragon.CombatSoakLethal");
            } else if (key === "soakaggravateddamage") {
                combatNote = game.i18n.localize("WODSYSTEM.Paragon.CombatSoakAggravated");
            }
            return {
                id: sa.id,
                name: sa.name,
                points: sa.points ?? "",
                notes: sa.notes ?? "",
                aggravated: !!sa.aggravated,
                isNaturalWeapons,
                isArmor,
                isDeadlyDemise: key === "deadlydemise",
                isMusk: key === "musk",
                isMutagen: !!sa.mutagen,
                radiusMeters: key === "deadlydemise" ? (demise?.radiusMeters ?? "") : (sa.mutagen ? (mutagen?.radiusMeters ?? "") : ""),
                rangeMeters: key === "musk" ? (musk?.rangeMeters ?? "") : "",
                chain: !!sa.chain,
                canBeAggravated: isNaturalWeapons || isArmor || key === "deadlydemise",
                formOptions: isNaturalWeapons
                    ? NATURAL_WEAPON_FORMS.map(f => ({ id: f, label: formLabel(f), checked: forms.includes(f) }))
                    : [],
                combatNote,
            };
        });

        context.paragonCharms = (context.selectedCharms ?? []).map(c => ({ id: c.id, name: c.name, notes: c.notes ?? "" }));

        return context;
    }

    /** @override */
    activateListeners(html) {
        super.activateListeners(html); // Spirit: charms, S-Advantages, Essence box, tooltips
        if (!this.isEditable) return;
        html.find('.paragon-power-field').on('change', this._onPowerFieldChange.bind(this));
    }

    /**
     * Edit a field on a Charm / Special Advantage entry (points, notes, forms, aggravated).
     * Arrays are replaced whole — Foundry can't address array indices by dot path.
     */
    async _onPowerFieldChange(event) {
        event.preventDefault();
        event.stopPropagation();
        const el = event.currentTarget;
        const { collection, entryId, field, form } = el.dataset;
        if (!["charms", "sAdvantages"].includes(collection) || !entryId || !field) return;

        const raw = this.actor.system.advantages?.[collection];
        const entries = Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : []);
        const updated = entries.map(entry => {
            if (entry.id !== entryId) return entry;
            const next = { ...entry };
            if (field === "forms") {
                const forms = new Set(Array.isArray(entry.forms) ? entry.forms : []);
                if (el.checked) forms.add(form); else forms.delete(form);
                next.forms = NATURAL_WEAPON_FORMS.filter(f => forms.has(f));
            } else if (field === "aggravated") {
                next.aggravated = el.checked;
            } else if (field === "points") {
                const n = parseInt(el.value, 10);
                next.points = Number.isFinite(n) && n >= 0 ? n : null;
            } else if (field === "notes") {
                next.notes = el.value;
            } else if (field === "radiusMeters" || field === "rangeMeters") {
                const n = Number(el.value);
                const value = Number.isFinite(n) && n > 0 ? n : null;
                if (field === "radiusMeters" && entry.mutagen) next.mutagen = { ...entry.mutagen, radiusMeters: value };
                else next[field] = value;
            } else if (field === "chain") {
                next.chain = el.checked;
            }
            return next;
        });
        await this.actor.update({ [`system.advantages.${collection}`]: updated });
    }
}
