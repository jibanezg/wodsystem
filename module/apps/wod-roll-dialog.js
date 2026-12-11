import { EffectModifierConverter } from '../effects/effect-modifier-converter.js';
import { WodStApprovalDialog } from './wod-st-approval-dialog.js';
import { i18n } from '../helpers/i18n.js';
import { getTraitSpecialties } from '../migration/specialty-migration.js';
import { getSpendableWillpower, buildQuickModifiers, previewRoll, clampDifficulty, automaticPenalties } from '../dice/roll-adjustments.js';
import { armorDexPenalty } from '../combat/actions/weapon-stats.js';
import { woundsIgnoredThisRound } from '../combat/domain/willpower-wounds.js';

/**
 * Roll Dialog for World of Darkness System
 * Allows configuration of difficulty, modifiers, and specialty before rolling
 */
export class WodRollDialog extends Application {
    constructor(actor, poolData, options = {}) {
        // Add creature type class before calling super
        const creatureType = (actor?.type || 'mortal').toLowerCase();
        if (!options.classes) {
            options.classes = [];
        }
        if (!options.classes.includes("wod")) {
            options.classes.push("wod");
        }
        if (!options.classes.includes("dialog")) {
            options.classes.push("dialog");
        }
        if (!options.classes.includes("roll-dialog")) {
            options.classes.push("roll-dialog");
        }
        if (!options.classes.includes(creatureType)) {
            options.classes.push(creatureType);
        }
        
        // Set title in options if not provided, using i18n if available
        // This must be done BEFORE calling super() - exactly like WodEquipmentEffectsDialog
        if (!options.title) {
            if (game?.i18n) {
                const localized = game.i18n.localize("WODSYSTEM.RollDialog.ConfigureRoll");
                // Only use localized if it's not the same as the key (meaning translation was found)
                options.title = (localized !== "WODSYSTEM.RollDialog.ConfigureRoll") 
                    ? localized 
                    : "Configure Roll";
            } else {
                options.title = "Configure Roll";
            }
        }
        
        super(options);
        this.actor = actor;
        this.poolData = poolData;
        
        // Get effect modifiers from actor's active effects
        this.effectModifiers = EffectModifierConverter.getModifiersFromEffects(
            actor, 
            poolData.rollContext || {}
        );
        
        // Track which optional effects are enabled (default: all optional effects enabled)
        this.enabledOptionalEffects = new Set(
            this.effectModifiers
                .filter(m => !m.mandatory)
                .map(m => m.effectId)
        );

        // Quick adjustments (situational dice, difficulty, Willpower) - kept on the
        // instance so a re-render never loses what the player already set.
        this.quick = {
            difficulty: clampDifficulty(poolData.difficulty ?? 6),
            diceBonus: 0,
            spendWillpower: false,
            ignoreWounds: false,
        };
    }

    /** Wound penalty (negative) and worn armor's Dexterity penalty (positive dice) for this actor. */
    _penaltySources() {
        const health = this.actor?.system?.miscellaneous?.health;
        const wound = health?.derived?.isIncapacitated ? 0 : Number(health?.derived?.currentPenalty) || 0;
        const armor = (this.actor?.items ?? [])
            .filter(i => i.type === 'armor' && i.system?.equipped)
            .reduce((sum, i) => sum + armorDexPenalty(i.system), 0);
        let applyWounds = true;
        try { applyWounds = game.settings.get('wodsystem', 'sheetRollWoundPenalties') !== false; } catch { /* default on */ }
        // Already paid a Willpower point this combat round to ignore wounds
        if (woundsIgnoredThisRound(this.actor)) applyWounds = false;
        return { wound, armor, applyWounds };
    }

    _automaticPenalties() {
        const src = this._penaltySources();
        return automaticPenalties({
            woundPenalty: src.wound,
            armorPenalty: src.armor,
            traits: this.poolData.traits ?? [],
            applyWounds: src.applyWounds,
            ignoreWounds: this.quick.ignoreWounds,
            labels: {
                wound: i18n('WODSYSTEM.RollDialog.WoundPenalty'),
                armor: i18n('WODSYSTEM.RollDialog.ArmorPenalty'),
            },
        });
    }
    
    static get defaultOptions() {
        return foundry.utils.mergeObject(super.defaultOptions, {
            classes: ["wod", "dialog", "roll-dialog"],
            template: "systems/wodsystem/templates/apps/roll-dialog.html",
            width: 450,
            height: "auto",
            resizable: false,
            title: "Configure Roll" // Static title, will be overridden in constructor if i18n is available
        });
    }
    
    async getData() {
        // Separate mandatory vs optional effects
        const mandatoryEffects = this.effectModifiers
            .filter(m => m.mandatory)
            .map(m => ({
                id: m.effectId,
                name: m.name,
                displayValue: this._formatModifierDisplay(m),
                modifierClass: m.value > 0 ? 'positive' : 'negative'
            }));
        
        const optionalEffects = this.effectModifiers
            .filter(m => !m.mandatory)
            .map(m => ({
                id: m.effectId,
                name: m.name,
                enabled: this.enabledOptionalEffects.has(m.effectId),
                displayValue: this._formatModifierDisplay(m),
                modifierClass: m.value > 0 ? 'positive' : 'negative'
            }));
        
        // Pre-check specialty: if any trait in the pool has any specialty AND value >= 4
        // STORY-10.1 (2026-04-24): multi-specialty — display all entries joined with commas.
        let specialtyPreChecked = false;
        let specialtyTooltip = "";
        if (this.actor && this.poolData.traits) {
            for (const trait of this.poolData.traits) {
                if ((trait.value ?? 0) >= 4) {
                    const specs = getTraitSpecialties(this.actor, trait.name);
                    if (specs.length > 0) {
                        specialtyPreChecked = true;
                        specialtyTooltip = `${trait.name}: ${specs.join(", ")}`;
                        break;
                    }
                }
            }
        }

        const willpower = getSpendableWillpower(this.actor);
        const auto = this._automaticPenalties();
        const src = this._penaltySources();
        const preview = this._computePreview();
        const netAuto = preview.autoSuccesses - preview.autoFails;
        preview.netAuto = netAuto;
        preview.netAutoLabel = `${netAuto > 0 ? '+' : ''}${netAuto}`;

        return {
            ...this.poolData,
            difficulty: this.quick.difficulty,
            diceBonus: this.quick.diceBonus,
            spendWillpower: this.quick.spendWillpower,
            willpowerAvailable: !!willpower && willpower.current > 0,
            willpowerTracked: !!willpower,
            willpowerCurrent: willpower?.current ?? 0,
            willpowerPermanent: willpower?.permanent ?? 0,
            preview,
            specialtyPreChecked,
            specialtyTooltip,
            mandatoryEffects,
            optionalEffects,
            // Automatic penalties (wounds / armor) and Willpower to ignore the wound penalty
            woundApplies: auto.woundApplies,
            woundPenalty: src.wound,
            ignoreWounds: this.quick.ignoreWounds,
            armorApplies: auto.armorApplies,
            armorPenalty: src.armor,
            hasAutoPenalties: auto.woundApplies || auto.armorApplies,
        };
    }

    /** Labels for the quick modifiers (shown as badges on the chat card). */
    _quickLabels() {
        return {
            dice: i18n('WODSYSTEM.RollDialog.SituationalDice'),
            willpower: i18n('WODSYSTEM.RollDialog.WillpowerSuccess'),
        };
    }

    _quickModifiers() {
        return buildQuickModifiers({
            diceBonus: this.quick.diceBonus,
            spendWillpower: this.quick.spendWillpower,
            labels: this._quickLabels(),
        });
    }

    _computePreview() {
        return previewRoll({
            basePool: this.poolData.totalPool,
            difficulty: this.quick.difficulty,
            modifiers: [...this._getActiveEffectModifiers(), ...this._automaticPenalties().modifiers, ...this._quickModifiers()],
        });
    }

    /**
     * Update the live summary line without a full re-render.
     * @param {boolean} [syncInputs=true] - false while the player is typing in an input
     */
    _refreshPreview(syncInputs = true) {
        if (!this.element?.length) return;
        const p = this._computePreview();
        const html = this.element;
        if (syncInputs) {
            html.find('[name="difficulty"]').val(this.quick.difficulty);
            html.find('[name="diceBonus"]').val(this.quick.diceBonus);
        }
        html.find('.preview-pool').text(p.pool);
        html.find('.preview-difficulty').text(p.difficulty);
        html.find('.preview-willpower').toggle(p.willpowerSuccesses > 0);
        const net = p.autoSuccesses - p.autoFails;
        html.find('.preview-auto').toggle(net !== 0);
        html.find('.preview-auto-value').text(`${net > 0 ? '+' : ''}${net}`);
    }
    
    activateListeners(html) {
        super.activateListeners(html);
        
        html.find('.roll-button').click(this._onRoll.bind(this));
        html.find('.cancel-button').click(() => this.close());
        html.find('#save-template-check').change(this._onToggleSaveTemplate.bind(this));
        html.find('.effect-toggle').change(this._onToggleEffect.bind(this));

        // Quick adjustments
        html.find('.quick-step').click(this._onQuickStep.bind(this));
        html.find('[name="difficulty"]').on('change input', (ev) => {
            const raw = ev.currentTarget.value;
            if (raw === '') return; // let the player finish typing
            this.quick.difficulty = clampDifficulty(raw);
            this._refreshPreview(ev.type === 'change');
        });
        html.find('[name="diceBonus"]').on('change input', (ev) => {
            const raw = ev.currentTarget.value;
            if (raw === '' || raw === '-') return;
            this.quick.diceBonus = Math.max(-20, Math.min(20, Math.trunc(Number(raw) || 0)));
            this._refreshPreview(ev.type === 'change');
        });
        html.find('[name="spendWillpower"]').change((ev) => {
            this.quick.spendWillpower = ev.currentTarget.checked;
            this._refreshPreview();
        });
        html.find('[name="ignoreWounds"]').change((ev) => {
            this.quick.ignoreWounds = ev.currentTarget.checked;
            html.find('.auto-penalty-wound').toggleClass('ignored', this.quick.ignoreWounds);
            this._refreshPreview();
        });
    }

    _onQuickStep(event) {
        event.preventDefault();
        const btn = event.currentTarget;
        const field = btn.dataset.field;
        const step = parseInt(btn.dataset.step, 10) || 0;
        if (field === 'difficulty') {
            this.quick.difficulty = clampDifficulty(this.quick.difficulty + step);
        } else if (field === 'diceBonus') {
            this.quick.diceBonus = Math.max(-20, Math.min(20, this.quick.diceBonus + step));
        }
        this._refreshPreview();
    }
    
    async _onRoll(event) {
        event.preventDefault();
        // Guard against double-clicks (would spend Willpower / roll twice)
        if (this._rolling) return;
        this._rolling = true;
        try {
            await this._doRoll();
        } finally {
            this._rolling = false;
        }
    }

    async _doRoll() {
        const form = this.element.find('form')[0];
        const difficulty = clampDifficulty(form.difficulty.value || this.quick.difficulty);
        this.quick.difficulty = difficulty;
        this.quick.diceBonus = Math.max(-20, Math.min(20, Math.trunc(Number(form.diceBonus?.value) || 0)));
        this.quick.spendWillpower = !!form.spendWillpower?.checked;
        this.quick.ignoreWounds = !!form.ignoreWounds?.checked && this._automaticPenalties().woundApplies;
        const specialty = form.specialty.checked;
        const saveTemplate = form.saveTemplate.checked;
        const templateName = form.templateName.value.trim();
        
        // Validate template name if saving
        if (saveTemplate && !templateName) {
            ui.notifications.error(i18n('WODSYSTEM.RollDialog.PleaseEnterTemplateName'));
            return;
        }
        
        // Check for player-created optional effects that need ST approval
        const playerEffectIds = Array.from(this.enabledOptionalEffects).filter(id => {
            const effect = this.actor.effects.get(id);
            return effect && effect.getFlag('wodsystem', 'createdBy') === 'player';
        });
        
        // Request ST approval if needed (only if player is not the GM)
        if (playerEffectIds.length > 0 && !game.user.isGM) {
            ui.notifications.info(i18n('WODSYSTEM.RollDialog.RequestingSTApproval'));
            const approved = await WodStApprovalDialog.requestApproval(this.actor, playerEffectIds);
            
            if (!approved) {
                ui.notifications.warn(i18n('WODSYSTEM.RollDialog.RollCancelled'));
                this.close();
                return;
            }
        }
        
        // Spend Willpower (M20: one point = one automatic success that 1s can't cancel).
        // Re-read the pool right before spending - it may have changed since the dialog opened.
        // Each use costs a point: the automatic success, and ignoring wound penalties.
        const wpCost = (this.quick.spendWillpower ? 1 : 0) + (this.quick.ignoreWounds ? 1 : 0);
        if (wpCost > 0) {
            const wp = getSpendableWillpower(this.actor);
            if (!wp || wp.current < wpCost) {
                ui.notifications.warn(i18n('WODSYSTEM.RollDialog.NoWillpowerLeft'));
                this.quick.spendWillpower = false;
                this.quick.ignoreWounds = false;
                this.render(false);
                return;
            }
            await this.actor.update({ [wp.path]: wp.current - wpCost });
        }

        // Effect modifiers (mandatory + enabled optional) + quick adjustments
        const quickModifiers = this._quickModifiers();
        const allModifiers = [...this._getActiveEffectModifiers(), ...this._automaticPenalties().modifiers, ...quickModifiers];
        
        // Execute roll
        await this.actor.rollPool(
            this.poolData.poolName,
            this.poolData.totalPool,
            {
                difficulty,
                specialty,
                modifiers: allModifiers,
                traits: this.poolData.traits
            }
        );
        
        // Save template if requested
        if (saveTemplate && templateName) {
            // Situational dice are saved with the template; Willpower is a per-roll choice.
            await this.actor.saveRollTemplate({
                name: templateName,
                traits: this.poolData.traits,
                difficulty,
                specialty,
                modifiers: quickModifiers.filter(m => m.type !== 'willpower')
            });
            ui.notifications.info(i18n('WODSYSTEM.RollDialog.TemplateSaved', {name: templateName}));
        }
        
        this.close();
    }
    
    _onToggleSaveTemplate(event) {
        const checked = event.currentTarget.checked;
        const nameInput = this.element.find('#template-name');
        if (checked) {
            nameInput.show().focus();
        } else {
            nameInput.hide().val('');
        }
    }
    
    _onToggleEffect(event) {
        const effectId = event.currentTarget.dataset.effectId;
        const enabled = event.currentTarget.checked;
        
        if (enabled) {
            this.enabledOptionalEffects.add(effectId);
        } else {
            this.enabledOptionalEffects.delete(effectId);
        }
        
        this._refreshPreview();
    }
    
    /**
     * Get active effect modifiers (mandatory + enabled optional)
     * @returns {Array}
     * @private
     */
    _getActiveEffectModifiers() {
        return this.effectModifiers.filter(m => 
            m.mandatory || this.enabledOptionalEffects.has(m.effectId)
        );
    }
    
    /**
     * Format modifier for display
     * @param {Object} modifier
     * @returns {string}
     * @private
     */
    _formatModifierDisplay(modifier) {
        return EffectModifierConverter.formatModifierDisplay(modifier);
    }
}

