
import { WodActor } from "./module/actor/data/wod-actor.js";
import { WodActorSheet } from "./module/actor/template/wod-actor-sheet.js";
import { MortalSheet } from "./module/actor/template/mortal-sheet.js";
import { TechnocratSheet } from "./module/actor/template/technocrat-sheet.js";
import { MageSheet } from "./module/actor/template/mage-sheet.js";
import { SpiritSheet } from "./module/actor/template/spirit-sheet.js";
import { DemonSheet } from "./module/actor/template/demon-sheet.js";
import { EarthboundSheet } from "./module/actor/template/earthbound-sheet.js";
import { ParagonSheet } from "./module/actor/template/paragon-sheet.js";
import { AssimilateService } from "./module/services/assimilate-service.js";
import { CreaturePowersService } from "./module/services/creature-powers-service.js";
import { WodDicePool } from "./module/dice/wod-dice-pool.js";
import { WodRollDialog } from "./module/apps/wod-roll-dialog.js";
import { initializeApprovalSocket } from "./module/apps/wod-st-approval-dialog.js";
import { registerHandlebarsHelpers } from "./scripts/utilities.js";
import { WodCharacterWizard } from "./module/character-creation/wod-character-wizard.js";

// Import Services
import { GameDataService } from "./module/services/game-data-service.js"; // Game data by source (M20, D20)
import { EquipmentEffectsManager } from "./module/services/equipment-effects-manager.js"; // Equipment UI/token effects
import { MinimapManager } from "./module/services/minimap-manager.js"; // Minimap feature
import { WodMinimapConfigDialog } from "./module/apps/wod-minimap-config-dialog.js"; // Minimap config dialog
import { coreEffectsManager } from "./module/services/core-effects-manager.js"; // Core effects system
import { TriggerManager } from "./module/services/trigger-manager.js"; // Tile/Region trigger system
import { registerWodTriggerTabs } from "./module/ui/wod-trigger-tabs.js"; // Tile/Region config UI tabs
import { StatusEffectManager } from "./module/services/status-effect-manager.js"; // Status effect management
import { WodTokenManager } from "./module/services/wod-token-manager.js"; // Token management service
import { canvasEffectIndicators } from "./module/ui/canvas-effect-indicators.js"; // Canvas effect indicators
import { loginVideoSplash } from "./module/ui/login-video-splash.js"; // Login video splash screen
import { WodSettings } from "./module/settings/wod-settings.js"; // Centralized settings (PROP-004)
import { WodBookRulingsDialog } from "./module/apps/wod-book-rulings-dialog.js"; // PROP-016
import { WodCombat } from "./module/combat/wod-combat.js"; // Combat document (STORY-007)
import { WodCombatant } from "./module/combat/wod-combatant.js"; // Combatant document (STORY-007)
import { WodCombatTracker } from "./module/combat/wod-combat-tracker.js"; // Combat tracker UI (STORY-007)
import { WodActionPalettePanel } from "./module/combat/ui/wod-action-palette-panel.js"; // Floating action palette (STORY-040b)
import { MovementTracker } from "./module/combat/movement-tracker.js";
import { ConditionLifecycle } from "./module/combat/condition-lifecycle.js"; // Stunned expiry / heal // Drag movement: walk/jog/run limits + ruler colours
import { WodCombatManager } from "./module/combat/wod-combat-manager.js"; // Combat orchestrator stub (STORY-009)
import { CombatMemory } from "./module/combat/domain/combat-memory.js"; // STORY-084
import { SurroundedDetector } from "./module/combat/domain/surrounded-detector.js"; // STORY-086
import { SpatialDetector, registerSpatialEvaluators } from "./module/combat/domain/spatial-detector.js"; // ADR-022
import { RollRecord } from "./module/record/roll-record.js"; // Roll Record (Epic 16, PROP-013)
import { TurnFocus } from "./module/combat/ui/turn-focus.js"; // follow the turn in an encounter
import { ManeuverRegistry, registerManeuvers } from "./module/combat/domain/maneuver-registry.js"; // Epic 8/9
import { WodCombatActionRegistry } from "./module/combat/wod-combat-action-registry.js"; // Action registry (STORY-010)
import { registerActions } from "./module/combat/actions/register-actions.js"; // 12 action stubs (STORY-010)
import { WOD_HOOKS, WodHooks } from "./module/hooks/wod-hooks.js"; // System hook constants (ADR-010)
import { EffectRegistry } from "./module/effects/effect-registry.js"; // Effect modifier pipeline (ADR-003)
import { WoundPenaltyProvider } from "./module/effects/wound-penalty-provider.js"; // Wound penalty → dice mod
import { MovementPenaltyProvider } from "./module/effects/movement-penalty-provider.js";
import { WodActiveEffectProvider } from "./module/effects/wod-active-effect-provider.js"; // ActiveEffect → modifiers

// Import Item Classes
import { WodItem, WodWeapon, WodArmor, WodGear } from "./module/items/wod-item.js";
import { EquipmentLibrary } from "./module/items/equipment-library-service.js"; // STORY-13.1
import { WodEquipmentLibraryApp } from "./module/apps/wod-equipment-library-app.js"; // STORY-13.3
import { EquipmentProposals } from "./module/items/equipment-proposals-service.js"; // STORY-13.4
import { Disguise } from "./module/disguise/disguise.js"; // STORY-14.1: GM Disguise
import { Puzzles } from "./module/puzzle/puzzles.js";
import { registerPuzzleTable } from "./module/puzzle/puzzle-ui.js";

// Import Specialty Migration (STORY-10.1)
import { runPlayerMigration, runGmValidationPass } from "./module/migration/specialty-migration.js";
import { runPlayerWeaponMigration, runGmWeaponValidationPass } from "./module/migration/weapon-fields-migration.js";


Hooks.once("init", async function() {
    // Ways back to the combat action palette (toolbar button, token HUD, Shift+A)
    WodActionPalettePanel.registerAccessPoints();
    // Combat movement by dragging: walk / jog / run colours and the per-round limit
    MovementTracker.register();
    // When combat conditions come off: Stunned after the next turn, or when its wounds are healed
    ConditionLifecycle.register();
    // Register combat document classes (STORY-007)
    CONFIG.Combat.documentClass = WodCombat;
    CONFIG.Combatant.documentClass = WodCombatant;
    CONFIG.ui.combat = WodCombatTracker;
    WodCombatTracker.registerSettingsInjection();

    // Expose WodDicePool as a global — domain classes use it without import (ADR convention)
    globalThis.WodDicePool = WodDicePool;

    // Register centralized combat/system settings (PROP-004)
    WodSettings.register();

    // STORY-11.11 Phase 0: if the rollback flag is on, inject the frozen pre-cleanup
    // CSS bundle. The legacy bundle loads AFTER system.json's styles, so equal-specificity
    // rules in the legacy files override the live ones, restoring 2026-04-26 behavior.
    try {
        if (game.settings.get("wodsystem", "useLegacyStylesheets") === true) {
            const LEGACY_FILES = [
                "variables.css", "mortal-sheet.css", "mortal.css", "technocrat.css",
                "mage.css", "spirit.css", "demon.css", "earthbound.css",
                "equipment-effects-styles.css", "equipment-overrides.css", "visual-polish.css",
                "demon-sheet-overrides.css", "foundry-dialog-override.css",
                "quintessence-paradox-wheel.css", "character-wizard.css",
                "demon-wizard-overrides.css", "reference-system.css",
                "equipment-effects-dialog.css", "minimap.css", "status-effect-manager.css",
                "trigger-config.css", "combat-tracker.css",
            ];
            for (const file of LEGACY_FILES) {
                const link = document.createElement("link");
                link.rel = "stylesheet";
                link.href = `systems/wodsystem/styles/legacy/${file}`;
                link.dataset.wodLegacy = "1";
                document.head.appendChild(link);
            }
            console.info(`[WoD] STORY-11.11: legacy stylesheet bundle injected (${LEGACY_FILES.length} files).`);
        }
    } catch (e) {
        console.warn("[WoD] Legacy stylesheet injection failed:", e);
    }

    // STORY-12.3: When `useNewUI === true`, dynamically import the v2 entrypoint
    // and inject the v2 stylesheet bundle. Mirrors the legacy-stylesheet pattern.
    // All-or-nothing rollout per user direction (Epic 12 single global flag).
    // STORY-12.4: also pre-loads v2 Handlebars partials.
    // Sheet registration is deferred until AFTER the legacy registrations below
    // so the v2 default wins (Foundry's last-registered makeDefault wins).
    let _uiV2 = null;
    try {
        if (game.settings.get("wodsystem", "useNewUI") === true) {
            const uiV2 = await import("./module/ui-v2/index.js");
            uiV2.injectV2Stylesheets();
            uiV2.applyUserAccent();
            uiV2.applyWorldTheme();
            await uiV2.loadV2Partials();
            // Expose the v2 surface on game.wod for sheet/dialog stories that follow
            game.wod = game.wod ?? {};
            game.wod.uiV2 = uiV2;
            _uiV2 = uiV2;
            console.info("[WoD] STORY-12.3/12.4: v2 UI bundle loaded (useNewUI=true).");
        }
    } catch (e) {
        console.warn("[WoD] v2 UI injection failed:", e);
    }

    // Initialize WoD namespace and effect registry (ADR-003)
    game.wod = game.wod ?? {};
    game.wod.effects = new EffectRegistry();
    game.wod.combat = WodCombatManager;
    game.wod.record = RollRecord; // every roll + combat event → files → database at encounter end
    RollRecord.registerSettings();
    RollRecord.registerHooks();
    TurnFocus.registerHooks(); // pan to whose turn it is; select your own
    game.wod.actions = new WodCombatActionRegistry();
    registerActions(game.wod.actions);
    game.wod.maneuvers = new ManeuverRegistry();
    registerManeuvers(game.wod.maneuvers);
    game.wod.equipmentLibrary = EquipmentLibrary; // STORY-13.1: shared world-compendium library
    EquipmentLibrary.registerSettings(); // remembers M20 entries the GM deleted (code review 2026-12-11)
    game.wod.equipmentLibraryApp = WodEquipmentLibraryApp;
    WodEquipmentLibraryApp.registerAccessPoints(); // Token controls + Items sidebar (STORY-13.3)
    game.wod.equipmentProposals = EquipmentProposals;
    EquipmentProposals.registerHooks(); // STORY-13.4: proposal notifications
    game.wod.disguise = Disguise; // STORY-14.1: players see disguised allies as monsters (PROP-011)
    Disguise.registerHooks(); // token HUD mask + "Drop all disguises" (GM)
    game.wod.puzzles = Puzzles; // STORY-15.1: Puzzle Table (PROP-012)
    registerPuzzleTable(); // settings, player-input relay, windows, toolbar button
    registerSpatialEvaluators(); // ADR-022: flanked, rearExposed, highGround
    game.wod.effects.register(new WoundPenaltyProvider());
    game.wod.effects.register(new MovementPenaltyProvider()); // M20: moved past half run → −1 die/yard
    game.wod.effects.register(new WodActiveEffectProvider());

    // Register system settings FIRST (before any services that might use them)
    game.settings.register('wodsystem', 'debugMode', {
        name: 'Debug Mode',
        hint: 'Enable debug logging for WoD system',
        scope: 'world',
        config: true,
        default: false,
        type: Boolean
    });
    
    // Login Video Splash settings
    game.settings.register('wodsystem', 'loginVideoEnabled', {
        name: 'Enable Login Video',
        hint: 'Show a video splash screen when players log in',
        scope: 'world',
        config: true,
        default: false,
        type: Boolean
    });
    
    game.settings.register('wodsystem', 'loginVideoUrl', {
        name: 'Login Video URL',
        hint: 'URL of the video to show on login (must be accessible to all players)',
        scope: 'world',
        config: true,
        default: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
        type: String
    });
    
    game.settings.register('wodsystem', 'loginVideoForGM', {
        name: 'Show Login Video for GM',
        hint: 'Also show the login video to Game Masters (not just players)',
        scope: 'world',
        config: true,
        default: false,
        type: Boolean
    });

    // Minimap world setting (stores the full config object)
    game.settings.register('wodsystem', 'minimapConfig', {
        name: 'Minimap Configuration',
        hint: 'Minimap display settings for this world',
        scope: 'world',
        config: false,
        type: Object,
        default: {
            enabled: true,
            width: 200,
            height: 200,
            position: { vertical: 'top', horizontal: 'right' },
            tokenDisplay: 'all-visible',
            showSecretWalls: false,
            coordinateMapping: { autoDetect: true, boundingBox: { minX: 0, minY: 0, maxX: 0, maxY: 0 } },
            style: { fillColor: '#333333', strokeColor: '#ffffff', strokeWidth: 2 },
            markers: []
        }
    });

    // PROP-016 (19-3): the book rulings the GM chose to remember, with Forget
    game.settings.registerMenu('wodsystem', 'bookRulingsMenu', {
        name: game.i18n.localize('WODSYSTEM.Settings.bookRulingsMenu.Name'),
        label: game.i18n.localize('WODSYSTEM.Settings.bookRulingsMenu.Label'),
        hint: game.i18n.localize('WODSYSTEM.Settings.bookRulingsMenu.Hint'),
        icon: 'fas fa-scale-balanced',
        type: WodBookRulingsDialog,
        restricted: true
    });

    // Settings menu button — opens the minimap config dialog from Configure Settings
    game.settings.registerMenu('wodsystem', 'minimapConfig', {
        name: 'Minimap',
        label: 'Configure Minimap',
        hint: 'Configure the minimap display, position, style, and markers for this world',
        icon: 'fas fa-map',
        type: WodMinimapConfigDialog,
        restricted: true
    });
    
    // Register Actor Classes FIRST (before any async operations)
    CONFIG.Actor.documentClass = WodActor;
    
    // Register Item Classes
    CONFIG.Item.documentClass = WodItem;
    
    // Register Item types explicitly
    if (!CONFIG.Item.types) {
        CONFIG.Item.types = {};
    }
    CONFIG.Item.types["Trait"] = "Trait";
    CONFIG.Item.types["weapon"] = "Weapon";
    CONFIG.Item.types["armor"] = "Armor";
    CONFIG.Item.types["gear"] = "Gear";
    
    // Register Item type labels
    CONFIG.Item.typeLabels = CONFIG.Item.typeLabels || {};
    CONFIG.Item.typeLabels.weapon = "Weapon";
    CONFIG.Item.typeLabels.armor = "Armor";
    CONFIG.Item.typeLabels.gear = "Gear";
    
    // Register Actor Sheets EARLY (before async operations that might fail)
    Actors.registerSheet("wodsystem", MortalSheet, {
        types: ["Mortal", "Mortal-NPC"],
        makeDefault: true
    });
    
    Actors.registerSheet("wodsystem", TechnocratSheet, {
        types: ["Technocrat", "Technocrat-NPC"],
        makeDefault: true
    });
    
    Actors.registerSheet("wodsystem", MageSheet, {
        types: ["Mage", "Mage-NPC"],
        makeDefault: true
    });
    
    Actors.registerSheet("wodsystem", SpiritSheet, {
        types: ["Spirit"],
        makeDefault: true
    });
    
    Actors.registerSheet("wodsystem", DemonSheet, {
        types: ["Demon", "Demon-NPC"],
        makeDefault: true
    });
    
    Actors.registerSheet("wodsystem", EarthboundSheet, {
        types: ["Earthbound"],
        makeDefault: true
    });

    // Paragon Hybrid (Anastasia campaign): human body + bound spirit (Charms, Special Advantages)
    Actors.registerSheet("wodsystem", ParagonSheet, {
        types: ["Paragon-NPC"],
        makeDefault: true
    });

    // Assimilate (pack regeneration) — reflexive, GM-client only
    AssimilateService.register();
    // Deadly Demise (with cascade), Musk, mutagenic burst — GM-client only
    CreaturePowersService.register();

    // STORY-12.4: When useNewUI is on, register the v2 sheets AFTER legacy.
    // Foundry's last makeDefault wins, so the v2 sheet becomes the default for
    // its types. Other creature types keep using the legacy default until
    // their own stories land (12-5 / 12-6).
    if (_uiV2 && typeof _uiV2.registerV2Sheets === "function") {
        try { _uiV2.registerV2Sheets(); } catch (e) {
            console.warn("[WoD] v2 sheet registration failed:", e);
        }
    }

    // Make Character Wizard available globally
    game.wodsystem = game.wodsystem || {};
    game.wodsystem.WodCharacterWizard = WodCharacterWizard;
    
    // Now do async operations (these might fail but sheets are already registered)
    // Initialize game data service (organizes data by source: M20, D20)
    try {
        game.wod = game.wod || {};
        game.wod.referenceDataService = new GameDataService();
        game.wod.gameDataService = game.wod.referenceDataService;
        game.wod.coreEffectsManager = coreEffectsManager; // Add core effects manager
        game.wod.triggerManager = new TriggerManager(); // constructor calls initialize() internally
        game.wod.statusEffectManager = new StatusEffectManager();
        await game.wod.statusEffectManager.initialize();
        game.wod.tokenManager = WodTokenManager.getInstance();
        game.wod.tokenManager.initialize();
        registerWodTriggerTabs();
        await game.wod.referenceDataService.initialize();
    } catch (error) {
        console.error("WoD | CRITICAL: Failed to initialize Game Data Service:", error);
        // Create a minimal service to prevent complete failure
        game.wod = game.wod || {};
        game.wod.referenceDataService = {
            initialized: true,
            data: { m20: {}, d20: {}, shared: {} },
            trieIndices: {},
            search: () => [],
            getByName: () => null,
            getBackgroundsList: () => [],
            getArchetypes: () => []
        };
        game.wod.gameDataService = game.wod.referenceDataService;
        game.wod.coreEffectsManager = coreEffectsManager; // Add core effects manager even on error
        game.wod.triggerManager = new TriggerManager(); // constructor calls initialize() internally
        game.wod.statusEffectManager = new StatusEffectManager();
        game.wod.statusEffectManager.initialize();
        game.wod.tokenManager = WodTokenManager.getInstance();
        game.wod.tokenManager.initialize();
        registerWodTriggerTabs();
    }
    
    // Register Handlebars helpers
    registerHandlebarsHelpers();

    // Preload Handlebars partials
    await loadTemplates([
        "systems/wodsystem/templates/actor/partials/header.html",
        "systems/wodsystem/templates/actor/partials/technocrat-header.html",
        "systems/wodsystem/templates/actor/partials/mage-header.html",
        "systems/wodsystem/templates/actor/partials/spirit-header.html",
        "systems/wodsystem/templates/actor/partials/demon-header.html",
        "systems/wodsystem/templates/actor/partials/earthbound-header.html",
        "systems/wodsystem/templates/actor/partials/demon-advantages.html",
        "systems/wodsystem/templates/actor/partials/earthbound-advantages.html",
        "systems/wodsystem/templates/actor/partials/demon-lore.html",
        "systems/wodsystem/templates/actor/partials/demon-apocalyptic-form.html",
        "systems/wodsystem/templates/actor/partials/earthbound-apocalyptic-form.html",
        "systems/wodsystem/templates/actor/partials/technocrat-advantages.html",
        "systems/wodsystem/templates/actor/partials/mage-advantages.html",
        "systems/wodsystem/templates/actor/partials/technocrat-spheres.html",
        "systems/wodsystem/templates/actor/partials/mage-spheres.html",
        "systems/wodsystem/templates/actor/partials/spirit-spheres.html",
        "systems/wodsystem/templates/actor/partials/technocrat-backgrounds-expanded.html",
        "systems/wodsystem/templates/actor/partials/mage-backgrounds-expanded.html",
        "systems/wodsystem/templates/actor/partials/demon-backgrounds-expanded.html",
        "systems/wodsystem/templates/actor/partials/earthbound-backgrounds-expanded.html",
        "systems/wodsystem/templates/actor/partials/spirit-attributes.html",
        "systems/wodsystem/templates/actor/partials/spirit-essence.html",
        "systems/wodsystem/templates/actor/partials/spirit-charms.html",
        "systems/wodsystem/templates/actor/partials/spirit-advantages.html",
        "systems/wodsystem/templates/actor/partials/spirit-powers-summary.html",
        "systems/wodsystem/templates/actor/partials/paragon-spirit-attributes.html",
        "systems/wodsystem/templates/actor/partials/paragon-power-details.html",
        "systems/wodsystem/templates/actor/partials/backgrounds/bg-sanctum.html",
        "systems/wodsystem/templates/actor/partials/backgrounds/bg-construct.html",
        "systems/wodsystem/templates/actor/partials/backgrounds/bg-mentor.html",
        "systems/wodsystem/templates/actor/partials/backgrounds/bg-allies.html",
        "systems/wodsystem/templates/actor/partials/backgrounds/bg-contacts.html",
        "systems/wodsystem/templates/actor/partials/backgrounds/bg-resources.html",
        "systems/wodsystem/templates/actor/partials/backgrounds/bg-familiar.html",
        "systems/wodsystem/templates/actor/partials/backgrounds/bg-device.html",
        "systems/wodsystem/templates/actor/partials/backgrounds/bg-enhancement.html",
        "systems/wodsystem/templates/actor/partials/backgrounds/bg-custom.html",
        "systems/wodsystem/templates/actor/partials/attributes.html",
        "systems/wodsystem/templates/actor/partials/abilities.html",
        "systems/wodsystem/templates/actor/partials/health.html",
        "systems/wodsystem/templates/actor/partials/biography.html",
        "systems/wodsystem/templates/actor/partials/secondary-abilities.html",
        "systems/wodsystem/templates/actor/partials/virtues-humanity.html",
        "systems/wodsystem/templates/actor/partials/merits-flaws.html",
        "systems/wodsystem/templates/actor/partials/advantages-common.html",
        "systems/wodsystem/templates/actor/partials/mortal-numina.html",
        "systems/wodsystem/templates/actor/partials/experience.html",
        "systems/wodsystem/templates/actor/partials/equipment.html",
        "systems/wodsystem/templates/items/modes-editor.hbs", // STORY-13.10
        "systems/wodsystem/templates/actor/partials/active-effects.html",
        "systems/wodsystem/templates/apps/roll-dialog.html",
        "systems/wodsystem/templates/apps/effect-manager.html",
        "systems/wodsystem/templates/apps/st-approval-dialog.html",
        "systems/wodsystem/templates/apps/equipment-effects-dialog.html",
        "systems/wodsystem/templates/apps/wod-triggers-tab.html",
        "systems/wodsystem/templates/apps/wod-trigger-config-dialog.html",
        "systems/wodsystem/templates/apps/minimap-config-dialog.html",
        "systems/wodsystem/templates/apps/minimap-marker-dialog.html",
        "systems/wodsystem/templates/apps/status-effect-library.html",
        "systems/wodsystem/templates/apps/effect-assignment.html",
        "systems/wodsystem/templates/apps/wod-visual-rules-dialog.html",
        "systems/wodsystem/templates/dice/roll-card.html",
        "systems/wodsystem/templates/chat/reference-card.html",
        "systems/wodsystem/templates/chat/background-reference-card.html",
        // Character Creation Wizard
        "systems/wodsystem/templates/apps/wizard-steps/step-concept.html",
        "systems/wodsystem/templates/apps/wizard-steps/step-attributes.html",
        "systems/wodsystem/templates/apps/wizard-steps/step-abilities.html",
        "systems/wodsystem/templates/apps/wizard-steps/step-advantages.html",
        "systems/wodsystem/templates/apps/wizard-steps/step-merits-flaws.html",
        "systems/wodsystem/templates/apps/wizard-steps/step-freebies.html",
        "systems/wodsystem/templates/apps/wizard-steps/step-review.html"
    ]);
    
    });

Hooks.on("setup", () => {
    // Ensure Item types are registered (Foundry loads these from template.json)
    // But we explicitly register them here to ensure they're available
    if (!CONFIG.Item.types) {
        CONFIG.Item.types = {};
    }
    
    // Register our Item types explicitly
    CONFIG.Item.types["Trait"] = "Trait";
    CONFIG.Item.types["weapon"] = "Weapon";
    CONFIG.Item.types["armor"] = "Armor";
    CONFIG.Item.types["gear"] = "Gear";
});

// Filter NPC types from actor creation dialog - only show to GMs
// Spirits are always NPCs and only available to GMs
Hooks.on("getActorTypes", (actorTypes) => {
    // If user is not GM, filter out NPC types and Spirits
    if (!game.user.isGM) {
        const filteredTypes = {};
        for (const [key, value] of Object.entries(actorTypes)) {
            // Filter out types ending with '-NPC' and also 'Spirit' (always NPC)
            if (!key.endsWith('-NPC') && key !== 'Spirit') {
                filteredTypes[key] = value;
            }
        }
        return filteredTypes;
    }
    // GMs see all types
    return actorTypes;
});

// Hook to recalculate Essence for Spirits after actor update (backup to _preUpdate)
Hooks.on("updateActor", async (actor, updateData, options, userId) => {
    // Only process for Spirit actors when willpower/rage/gnosis attributes actually changed.
    // _preUpdate already handles essence calculation inline, but this is a safety net.
    // Guard: skip if essence is already being updated (prevents loops), and only run when
    // the attributes that drive essence (willpower/rage/gnosis) actually changed.
    // Only the client that made the change writes the follow-up update (avoids N duplicate writes).
    if (userId !== game.user.id) return;
    if (actor.type === "Spirit" &&
        !updateData.system?.advantages?.essence && // Skip if essence is already being updated
        updateData.system?.attributes &&            // Only when attributes changed
        (updateData.system.attributes.willpower !== undefined ||
         updateData.system.attributes.rage !== undefined ||
         updateData.system.attributes.gnosis !== undefined)) {

        const willpowerCurrent = Number(actor.system.attributes?.willpower?.current) || 1;
        const rageCurrent = Number(actor.system.attributes?.rage?.current) || 1;
        const gnosisCurrent = Number(actor.system.attributes?.gnosis?.current) || 1;
        const essenceBonus = Math.max(0, Number(actor.system.advantages?.essence?.bonus) || 0);
        const newEssence = willpowerCurrent + rageCurrent + gnosisCurrent + essenceBonus;
        const currentEssenceMax = Number(actor.system.advantages?.essence?.maximum) || 0;

        if (newEssence !== currentEssenceMax) {
            await actor.update({
                "system.advantages.essence.maximum": newEssence,
                "system.advantages.essence.current": Math.min(Number(actor.system.advantages?.essence?.current) || 0, newEssence)
            }, { render: false });
        }
    }
    // Core effects on health change are handled by the GM-only updateActor hook
    // registered in the ready hook (a second, ungated call here raced it and
    // could create duplicate Wounded effects).
});

Hooks.on("ready", async () => {
    // Initialize socket for effect approval system
    initializeApprovalSocket();
    
    // Initialize floating combat action palette (STORY-040b / STORY-061)
    game.wod.actionPalette = new WodActionPalettePanel();
    WodActionPalettePanel.registerHooks(game.wod.actionPalette);
    if (game.combat?.started) game.wod.actionPalette.open();

    // Round resolution wiring (STORY-062 / STORY-065)
    // When the round wraps (Foundry increments round number), check if all combatants
    // have declared. If yes → auto-open review. If no → just track the round change.
    // GM can also trigger manually via "Resolve Round" button at any time.
    let _lastKnownRound = game.combat?.round ?? 0;
    // Round Review → resolve → chat report. Same options as the tracker's "Resolve Round"
    // button (GM roll-adjustment decisions, mass damage, pauses).
    const runRoundReview = async (combat) => {
      const { WodRoundReviewDialog } = await import("./module/combat/ui/wod-round-review-dialog.js");
      const reviewResult = await WodRoundReviewDialog.open(combat);
      if (!reviewResult.resolved) return;
      const roundResult = await WodCombatManager.resolveRound(combat, {
        adjustments: reviewResult.adjustments,
        pauseOn: reviewResult.pauseOn,
        vetos: reviewResult.vetos,
        rollAdjustments: reviewResult.rollAdjustments,
        massDamage: reviewResult.massDamage,
        castDecisions: reviewResult.castDecisions,
        onPause: (info) => WodRoundReviewDialog.pauseBeforeRoll(info),
      });
      if (!roundResult.skipped) {
        console.log(`[WoD Combat] Resolved: ${roundResult.resolutions.length} actions`);
        const { CombatNarrator } = await import("./module/combat/narrator/combat-narrator.js");
        await CombatNarrator.reportRound(roundResult, combat);
      }
    };
    Hooks.on("updateCombat", async (combat, updateData) => {
      if (!game.user?.isGM) return;
      const newRound = updateData.round;
      if (newRound !== undefined && newRound > _lastKnownRound) {
        _lastKnownRound = newRound;
        const queue = WodCombatManager.getActionQueue(combat);
        const defenses = WodCombatManager.getDefenseIntents(combat);

        console.log(`[WoD Combat] Round change detected: ${newRound}. Queue: ${queue.length} actions, ${defenses.length} defenses.`,
          queue.map(d => `${d.attackerName}→${d.actionId}`));

        if (queue.length > 0 || defenses.length > 0) {
          // Declared = queued an action OR declared a defense (a dodge is an action too)
          const { declared, active, allDeclared } = WodCombatManager.declarationStatus(combat);
          console.log(`[WoD Combat] Declared: ${declared}/${active}. allDeclared=${allDeclared}`);

          if (allDeclared && !WodCombatManager._isResolving) {
            console.log(`[WoD Combat] All ${active} combatants declared, opening review`);
            await runRoundReview(combat);
          } else {
            console.log(`[WoD Combat] Round wrapped but only ${declared}/${active} declared. Waiting for "Resolve Round".`);
          }
        }
      } else if (newRound !== undefined) {
        _lastKnownRound = newRound;
      }
    });

    // Socket listener: GM receives player declarations (STORY-065)
    // Players can't write to Combat document — they send via socket, GM writes (serialized).
    // Combat queue now uses actor flags (no sockets needed for declarations).
    // Players write to their own actor, Foundry syncs natively.

    // Auto-open review when ALL combatants have declared (fires from queue write)
    Hooks.on("wod.combat.allDeclared", async ({ combat }) => {
      if (!game.user?.isGM) return;
      if (WodCombatManager._isResolving) return;
      console.log(`[WoD Combat] ALL_DECLARED hook fired — opening review dialog`);
      await runRoundReview(combat);
    });

    // Initialize queue on combat start, clear on combat end
    Hooks.on("combatStart", async () => {
      const combat = game.combat;
      if (combat && game.user?.isGM) {
        await WodCombatManager.clearRoundQueue(combat);
      }
    });
    // Refresh wounded/core effects when actor health changes (sheet editing, healing)
    Hooks.on("updateActor", async (actor, changes) => {
      if (!game.user?.isGM) return;
      // Check if health-related data changed
      const healthChanged = changes?.system?.miscellaneous?.health || changes?.system?.health;
      if (healthChanged && game.wod?.coreEffectsManager) {
        try {
          await game.wod.coreEffectsManager.checkAndApplyCoreEffects(actor);
        } catch { /* non-critical */ }
      }
    });

    Hooks.on("deleteCombat", async (combat) => {
      if (game.user?.isGM) {
        try { await WodCombatManager.clearRoundQueue(combat); } catch { /* combat already gone */ }
        // STORY-084: Clear per-combatant combat memory
        try { await CombatMemory.clearAll(combat); } catch { /* actors may be gone */ }
        // Code review 2026-12-12: timed item statuses come off and lingering damage stops
        try { await WodCombatManager.endItemEffects(combat); } catch { /* actors may be gone */ }
        // PROP-009: casts lasting a turn or the scene end with the combat
        try { const { CastResultApplier } = await import("./module/combat/domain/cast-result-applier.js"); await CastResultApplier.endCombat(combat); } catch { /* actors may be gone */ }

        // Prompt GM to clear all combat status effects from combatants
        const actors = [];
        combat?.combatants?.forEach?.(c => { if (c.actor) actors.push(c.actor); });
        if (actors.length > 0 && game.wod?.coreEffectsManager) {
          const doClear = await Dialog.confirm({
            title: "Clear Combat Effects",
            content: `<p>Remove all combat status effects (grappled, stunned, cover, etc.) from ${actors.length} combatant${actors.length !== 1 ? "s" : ""}?</p><p><small>Wound penalties will re-apply automatically based on health.</small></p>`,
            yes: () => true,
            no: () => false,
            defaultYes: true,
          });
          if (doClear) {
            for (const actor of actors) {
              try {
                // Remove all ActiveEffects with coreEffectId flag (combat-applied effects)
                const coreEffects = actor.effects.filter(e => e.getFlag?.("wodsystem", "coreEffectId"));
                if (coreEffects.length > 0) {
                  await actor.deleteEmbeddedDocuments("ActiveEffect", coreEffects.map(e => e.id));
                }
                // Clear all core effect source entries so they don't re-apply
                await actor.unsetFlag("wodsystem", "coreEffectSources");
              } catch { /* actor may not be accessible */ }
            }
            ui.notifications?.info?.(`Cleared combat effects from ${actors.length} combatant${actors.length !== 1 ? "s" : ""}.`);
          }
        }
      }
    });

    // Remove Surrounded from world actors where it can't legitimately be: actors whose tokens are
    // unlinked (it lives on each token's copy), or anyone at all when no combat is running.
    const cleanupStaleSurrounded = async (actors, { behindUnlinkedTokens = false } = {}) => {
      const manager = game.wod?.coreEffectsManager;
      if (!manager?.clearCoreEffectSources) return;
      const noCombat = !game.combats?.some?.(c => c.started);
      for (const actor of new Set(actors.filter(Boolean))) {
        const has = actor.effects?.some?.(e => e.flags?.wodsystem?.coreEffectId === "surrounded")
          || !!actor.getFlag?.("wodsystem", "coreEffectSources")?.surrounded;
        if (!has) continue;
        if (noCombat || behindUnlinkedTokens || actor.prototypeToken?.actorLink === false) {
          await manager.clearCoreEffectSources(actor, "surrounded");
          RollRecord.log("spatial", "surrounded-stale-removed", { actorName: actor.name, noCombat });
        }
      }
    };
    if (game.users?.activeGM?.isSelf) {
      try { await cleanupStaleSurrounded([...(game.actors ?? [])]); } catch (err) { console.error("WoD | stale Surrounded cleanup failed", err); }
    }

    // STORY-086/097: Surrounded auto-detection
    // Extracted into reusable function — fires on token movement AND combat start
    const evaluateSurrounded = async (scene) => {
      if (!game.user?.isGM || !game.wod?.coreEffectsManager) return;
      try {
        if (!scene) return;
        // Only tokens that are combatants in the active combat (by TOKEN: unlinked NPC copies
        // share one actor id, e.g. eight Reverants)
        const combatantTokenIds = new Set();
        game.combat?.combatants?.forEach(c => { if (c.tokenId) combatantTokenIds.add(c.tokenId); });

        const gridSize = scene.grid?.size ?? 100;
        // The penalty the token's own actor carries now (0 = not surrounded). Without this the
        // detector could never see "was surrounded, no longer" and the effect never came off.
        const currentPenalty = (actor) => {
          const eff = actor?.effects?.find?.(e => e.flags?.wodsystem?.coreEffectId === "surrounded" && !e.disabled);
          return eff ? (Number(eff.flags?.wodsystem?.currentPenalty) || 1) : 0;
        };

        const combatTokens = scene.tokens.filter(t => combatantTokenIds.has(t.id));
        const tokenData = combatTokens.map(t => ({
            id: t.id,
            actorId: t.actorId,
            x: t.x,
            y: t.y,
            // Use actor ownership for hostility: player-owned = friendly(1), NPC = hostile(-1)
            disposition: t.actor?.hasPlayerOwner ? 1 : (t.disposition ?? -1),
            gridSize,
            currentSurroundedPenalty: currentPenalty(t.actor),
          }));

        // Tokens that left the combat keep nothing spatial
        for (const t of scene.tokens) {
          if (combatantTokenIds.has(t.id) || !t.actor || currentPenalty(t.actor) === 0) continue;
          await game.wod.coreEffectsManager.disableCoreEffect(t.actor, "surrounded", "spatial");
        }
        // Older versions put Surrounded on the WORLD actor behind unlinked tokens, so every copy
        // showed it and nothing ever took it off. It belongs on each token's own copy only.
        await cleanupStaleSurrounded(scene.tokens.filter(t => !t.actorLink).map(t => game.actors?.get(t.actorId)), { behindUnlinkedTokens: true });
        RollRecord.log("spatial", "surrounded-eval-input", {
          tokenCount: tokenData.length,
          gridSize,
          tokens: tokenData.map(t => `${t.id}(d:${t.disposition},x:${t.x},y:${t.y})`).join(" | "),
        });

        const suggestions = SurroundedDetector.evaluate(tokenData);

        // Diagnostic: show per-token adjacency results
        for (const token of tokenData) {
          const hostileCount = SurroundedDetector.countAdjacentHostiles(token, tokenData);
          if (hostileCount > 0 || tokenData.length <= 10) {
            RollRecord.log("spatial", "surrounded-per-token", {
              tokenId: token.id, actorId: token.actorId, disposition: token.disposition,
              adjacentHostiles: hostileCount, penalty: SurroundedDetector.computePenalty(hostileCount),
            });
          }
        }

        for (const suggestion of suggestions) {
          // The token's own actor (unlinked NPCs each have their own copy)
          const actor = scene.tokens.get(suggestion.tokenId)?.actor ?? null;
          if (!actor) continue;

          RollRecord.log("spatial", "surrounded-suggestion", {
            actorName: actor.name, penalty: suggestion.penalty,
            shouldApply: suggestion.shouldApply, shouldRemove: suggestion.shouldRemove,
          });

          // Apply, or update the penalty when the number of adjacent enemies changed
          if ((suggestion.shouldApply || suggestion.shouldUpdate) && suggestion.penalty > 0) {
            await game.wod.coreEffectsManager.enableCoreEffect(actor, "surrounded", "spatial", { penalty: suggestion.penalty });
          } else if (suggestion.shouldRemove) {
            await game.wod.coreEffectsManager.disableCoreEffect(actor, "surrounded", "spatial");
          }
        }
      } catch (err) {
        console.error("WoD Surrounded Detection error:", err);
      }
    };

    // Fire on token movement
    Hooks.on("updateToken", async (tokenDoc, changes) => {
      if (!game.combat?.started) return;
      if (changes.x === undefined && changes.y === undefined) return;
      await evaluateSurrounded(tokenDoc.parent);
    });

    // Fire on combat start (tokens already in position)
    Hooks.on("combatStart", async (combat) => {
      await evaluateSurrounded(canvas?.scene);
    });

    // Fire when combatants are added/removed
    Hooks.on("createCombatant", async () => {
      if (game.combat?.started) await evaluateSurrounded(canvas?.scene);
    });
    Hooks.on("deleteCombatant", async () => {
      if (game.combat?.started) await evaluateSurrounded(canvas?.scene);
    });

    // Initialize Equipment Effects Manager
    EquipmentEffectsManager.initialize();
    
    // Initialize Minimap Manager
    MinimapManager.initialize();
    
    // Initialize Canvas Effect Indicators (visual overlays for non-actor effects)
    canvasEffectIndicators.initialize();
    
    // Initialize Login Video Splash (shows video when players log in)
    loginVideoSplash.initialize();
    
        
    // Load Minimap dialogs and HUD
    game.wod.MinimapConfigDialog = WodMinimapConfigDialog;
    Promise.all([
        import("./module/apps/wod-minimap-marker-dialog.js"),
        import("./module/ui/minimap-hud.js")
    ]).then(async ([markerDialog, hud]) => {
        game.wod.MinimapMarkerDialog = markerDialog.WodMinimapMarkerDialog;

        // One-time migration from per-scene flags to world setting.
        // Only runs once (guarded by _migrated flag). After migration the stored
        // config always has _migrated: true so this block is skipped on later loads.
        try {
            const worldConfig = game.settings.get('wodsystem', 'minimapConfig');
            if (!worldConfig._migrated) {
                // Start from whatever scene flags we have (may be empty object)
                const sceneConfig = canvas?.scene?.flags?.wodsystem?.minimap || {};
                const merged = foundry.utils.mergeObject(
                    foundry.utils.deepClone(worldConfig),
                    sceneConfig,
                    { inplace: false }
                );
                // Always enable on first migration — the minimap should be visible
                merged.enabled = true;
                merged._migrated = true;
                await game.settings.set('wodsystem', 'minimapConfig', merged);
            }
        } catch (e) {
        }

        hud.MinimapHUD.initialize();
    });
});

// Store roll data for each combatant so we can use it when the chat message is created
const initiativeRollData = new Map();

// Hook to intercept Combat Tracker initiative rolls
Hooks.on("rollInitiative", async (combat, combatant, roll) => {
    // This hook fires when initiative is rolled from the Combat Tracker
    const actor = combatant.actor;
    if (!actor || typeof actor.getInitiative !== "function") {
        return; // Not a WoD actor
    }
    
    // Ensure roll is evaluated
    if (roll && !roll._evaluated) {
        await roll.evaluate();
    }
    
    // Get individual components for breakdown
    const dexterity = Number(actor._findAttributeValue("Dexterity")) || 0;
    const wits = Number(actor._findAttributeValue("Wits")) || 0;
    const bonus = Number(actor.system.combat?.initiativeBonus) || 0;
    const initiativeValue = actor.getInitiative();
    
    // Get the d10 result from the roll - try multiple ways to access it
    let d10Result = 0;
    let rollTotal = roll?.total ?? 0;
    
    if (roll) {
        // Try accessing through roll.terms (newer Foundry API)
        if (roll.terms && roll.terms.length > 0) {
            const d10Term = roll.terms.find(t => t.faces === 10 || (t.number === 1 && t.faces === 10));
            if (d10Term && d10Term.results && d10Term.results.length > 0) {
                d10Result = d10Term.results[0].result ?? d10Term.results[0].value ?? 0;
            }
        }
        
        // Fallback: try roll.dice (older API)
        if (d10Result === 0 && roll.dice && roll.dice.length > 0) {
            const d10Die = roll.dice.find(d => d.faces === 10) || roll.dice[0];
            if (d10Die && d10Die.results && d10Die.results.length > 0) {
                d10Result = d10Die.results[0].result ?? d10Die.results[0].value ?? 0;
            }
        }
        
        // Last resort: calculate from total
        if (d10Result === 0 && rollTotal > 0) {
            d10Result = rollTotal - initiativeValue;
        }
    }
    
    // Ensure rollTotal includes the d10 result
    const expectedTotal = d10Result + initiativeValue;
    if (rollTotal !== expectedTotal) {
        rollTotal = expectedTotal;
    }
    
    // Store the roll data for this combatant so we can use it in createChatMessage
    initiativeRollData.set(combatant.id, {
        d10Result,
        rollTotal,
        dexterity,
        wits,
        bonus,
        initiativeValue,
        actorId: actor.id
    });
    
    // Create detailed breakdown
    let breakdown = `Dexterity: ${dexterity}`;
    breakdown += ` + Wits: ${wits}`;
    if (bonus !== 0) {
        breakdown += ` + Bonus: ${bonus}`;
    }
    breakdown += ` = Base: ${initiativeValue}`;
    breakdown += ` | Roll: 1d10 (${d10Result}) + ${initiativeValue} = ${rollTotal}`;
    
    // Wait a moment for the chat message to be created, then update it
    setTimeout(async () => {
        // Find the most recent chat message from this actor
        const messages = game.messages.filter(m => {
            const speaker = m.speaker;
            return speaker && speaker.actor === actor.id && 
                   (m.flavor?.toLowerCase().includes("initiative") || 
                    m.content?.toLowerCase().includes("initiative") ||
                    (m.roll && m.roll.formula && m.roll.formula.includes("1d10")));
        });
        
        if (messages.length > 0) {
            const lastMessage = messages[messages.length - 1];
            await lastMessage.update({
                content: "", // Clear default content to hide Foundry's roll display
                flavor: `<div class="wod-initiative-roll">
                    <strong>Initiative Roll</strong><br/>
                    <div class="initiative-breakdown">${breakdown}</div>
                </div>`
            });
        }
    }, 100);
});

// Hook to intercept chat messages BEFORE they're created (to prevent default roll display)
Hooks.on("preCreateChatMessage", async (messageData, options, userId) => {
    // Check if this is an initiative roll message
    const flavor = messageData.flavor || "";
    const content = messageData.content || "";
    const roll = messageData.roll;
    
    // Check if this looks like an initiative roll
    const hasInitiativeKeyword = flavor.toLowerCase().includes("initiative") || 
                                  content.toLowerCase().includes("initiative") ||
                                  content.toLowerCase().includes("rolls for initiative");
    
    const hasInitiativeFormula = roll && roll.formula && 
                                  (roll.formula.includes("1d10") || roll.formula.match(/1d10\s*\+/));
    
    if (hasInitiativeKeyword || hasInitiativeFormula) {
        // Try to find the actor from the speaker
        const speaker = messageData.speaker;
        if (speaker && speaker.actor) {
            const actor = game.actors.get(speaker.actor);
            if (actor && typeof actor.getInitiative === "function") {
                // Store the roll data in flags so we can access it later
                messageData.flags = messageData.flags || {};
                messageData.flags.wodsystem = messageData.flags.wodsystem || {};
                messageData.flags.wodsystem.isInitiativeRoll = true;
                messageData.flags.wodsystem.initiativeRollData = {
                    formula: roll?.formula,
                    total: roll?.total
                };
                
                // Remove the roll from messageData to prevent Foundry from displaying it
                delete messageData.roll;
                
                // Set initial content to our custom breakdown structure (will be updated in createChatMessage)
                messageData.content = `<div class="wod-initiative-roll"><div class="initiative-breakdown">Calculating...</div></div>`;
            }
        }
    }
    
    return true;
});

// Fallback: Hook to intercept chat messages as they're created
Hooks.on("createChatMessage", async (message, options, userId) => {
    // Check if this is an initiative roll message
    const flavor = message.flavor || "";
    const content = message.content || "";
    const roll = message.roll;
    
    // Check if this looks like an initiative roll
    const hasInitiativeKeyword = flavor.toLowerCase().includes("initiative") || 
                                  content.toLowerCase().includes("initiative") ||
                                  content.toLowerCase().includes("rolls for initiative");
    
    const hasInitiativeFormula = roll && roll.formula && 
                                  (roll.formula.includes("1d10") || roll.formula.match(/1d10\s*\+/));
    
    if (!hasInitiativeFormula && !hasInitiativeKeyword) {
        return; // Not an initiative roll
    }
    
    // Try to find the actor from the speaker
    const speaker = message.speaker;
    if (!speaker || !speaker.actor) {
        return; // No actor
    }
    
    const actor = game.actors.get(speaker.actor);
    if (!actor || typeof actor.getInitiative !== "function") {
        return; // Not a WoD actor
    }
    
    // Try to find stored roll data from rollInitiative hook
    let rollData = null;
    let combatant = null;
    if (game.combat) {
        combatant = game.combat.combatants.find(c => c.actorId === actor.id);
        
        if (combatant && initiativeRollData.has(combatant.id)) {
            rollData = initiativeRollData.get(combatant.id);
        } else if (combatant && combatant.initiative !== null && combatant.initiative !== undefined) {
            // Try to get roll data from combatant's initiative value
            const baseInitiative = actor.getInitiative();
            
            // Calculate d10Result from combatant.initiative and actor's base
            const calculatedD10 = combatant.initiative - baseInitiative;
            
            // If the calculation makes sense (d10 between 1-10), use it
            let d10Result, rollTotal;
            
            if (calculatedD10 >= 1 && calculatedD10 <= 10) {
                // Normal case: combatant.initiative is the total
                d10Result = calculatedD10;
                rollTotal = combatant.initiative;
            } else if (combatant.initiative >= 1 && combatant.initiative <= 10) {
                // Alternative: combatant.initiative is just the d10
                d10Result = combatant.initiative;
                rollTotal = d10Result + baseInitiative;
            } else {
                // Fallback: use combatant.initiative as total anyway
                d10Result = Math.max(1, Math.min(10, calculatedD10));
                rollTotal = combatant.initiative;
            }
            
            rollData = {
                d10Result: d10Result,
                rollTotal: rollTotal,
                dexterity: Number(actor._findAttributeValue("Dexterity")) || 0,
                wits: Number(actor._findAttributeValue("Wits")) || 0,
                bonus: Number(actor.system.combat?.initiativeBonus) || 0,
                initiativeValue: baseInitiative,
                actorId: actor.id
            };
        }
    }
    
    // Get individual components for breakdown - use stored data if available
    let dexterity, wits, bonus, initiativeValue, d10Result, rollTotal;
    
    if (rollData) {
        // Use stored data from rollInitiative hook
        dexterity = rollData.dexterity;
        wits = rollData.wits;
        bonus = rollData.bonus;
        initiativeValue = rollData.initiativeValue;
        d10Result = rollData.d10Result;
        rollTotal = rollData.rollTotal;
    } else {
        // Fallback: calculate from actor and message roll
        dexterity = Number(actor._findAttributeValue("Dexterity")) || 0;
        wits = Number(actor._findAttributeValue("Wits")) || 0;
        bonus = Number(actor.system.combat?.initiativeBonus) || 0;
        initiativeValue = actor.getInitiative();
        rollTotal = roll?.total ?? 0;
        
        // Get the d10 result from the roll - try multiple ways to access it
        d10Result = 0;
        
        if (roll) {
            // Try accessing through roll.terms (newer Foundry API)
            if (roll.terms && roll.terms.length > 0) {
                const d10Term = roll.terms.find(t => t.faces === 10 || (t.number === 1 && t.faces === 10));
                if (d10Term && d10Term.results && d10Term.results.length > 0) {
                    d10Result = d10Term.results[0].result ?? d10Term.results[0].value ?? 0;
                }
            }
            
            // Fallback: try roll.dice (older API)
            if (d10Result === 0 && roll.dice && roll.dice.length > 0) {
                const d10Die = roll.dice.find(d => d.faces === 10) || roll.dice[0];
                if (d10Die && d10Die.results && d10Die.results.length > 0) {
                    d10Result = d10Die.results[0].result ?? d10Die.results[0].value ?? 0;
                }
            }
            
            // Last resort: calculate from total
            if (d10Result === 0 && rollTotal > 0) {
                d10Result = rollTotal - initiativeValue;
            }
        }
    }
    
    // CRITICAL: Ensure d10Result is correct BEFORE generating HTML
    // If d10Result is 0 or invalid, calculate from rollTotal
    if (!d10Result || d10Result === 0 || d10Result < 1 || d10Result > 10) {
        if (rollTotal > 0 && initiativeValue >= 0) {
            const calculatedD10 = rollTotal - initiativeValue;
            if (calculatedD10 >= 1 && calculatedD10 <= 10) {
                d10Result = calculatedD10;
            }
        }
    }
    
    // Ensure rollTotal includes the d10 result
    const expectedTotal = d10Result + initiativeValue;
    if (rollTotal !== expectedTotal) {
        rollTotal = expectedTotal;
    }
    
    // Final validation: d10Result MUST be between 1 and 10
    if (d10Result < 1 || d10Result > 10) {
        // Force a valid value - calculate from total
        if (rollTotal > initiativeValue) {
            d10Result = Math.max(1, Math.min(10, rollTotal - initiativeValue));
        }
    }
    
    // Create detailed breakdown - format nicely with structured layout similar to reference cards
    let baseParts = [`Dexterity: ${dexterity}`, `Wits: ${wits}`];
    if (bonus !== 0) {
        baseParts.push(`Bonus: ${bonus}`);
    }
    const baseCalculation = baseParts.join(' + ');
    
    const breakdown = `
        <div class="initiative-calculation">
            <div class="initiative-base">
                <span class="calc-label">Base:</span>
                <span class="calc-formula">${baseCalculation}</span>
                <span class="calc-equals">=</span>
                <span class="calc-result">${initiativeValue}</span>
            </div>
            <div class="initiative-roll">
                <span class="calc-label">Roll:</span>
                <span class="dice-notation">1d10</span>
                <span class="dice-result" data-d10-result="${d10Result}">(${d10Result >= 1 && d10Result <= 10 ? d10Result : '?'})</span>
                <span class="calc-formula">+ ${initiativeValue}</span>
                <span class="calc-equals">=</span>
                <span class="initiative-total">${rollTotal}</span>
            </div>
        </div>
    `;
    
    const htmlContent = `<div class="wod-initiative-card">
        <div class="initiative-header">
            <h3><i class="fas fa-bolt"></i> Initiative Roll</h3>
        </div>
        <div class="initiative-breakdown">${breakdown}</div>
    </div>`;
    
    // Update the message with our detailed breakdown
    // Only the GM or message author can update — skip for other users
    const canUpdate = game.user?.isGM || message.author?.id === game.user?.id;
    if (canUpdate) {
        try {
            await message.update({
                content: htmlContent,
                roll: null
            });
        } catch (error) {
            // Silently ignore permission errors
        }
    }
    
    // Also delete the roll from the message object directly to be safe
    if (message.roll) {
        delete message.roll;
    }
    
    // Clean up stored roll data — initiative is already set correctly by the rollInitiative hook.
    // Do NOT recalculate or override initiative here — it causes GM/player display mismatch.
    if (combatant?.id) {
        setTimeout(() => {
            initiativeRollData.delete(combatant.id);
        }, 1000);
    }
});

// Function to clean up initiative roll display
function cleanupInitiativeRollDisplay(messageElement) {
    if (!messageElement || !messageElement.length) return;
    
    const initiativeRoll = messageElement.find('.wod-initiative-card, .wod-initiative-roll');
    if (initiativeRoll.length === 0) return;
    
    // Remove Foundry's default roll display elements
    const diceRollContainer = messageElement.find('.dice-roll');
    if (diceRollContainer.length > 0) {
        diceRollContainer.remove();
    }
    
    // Remove all dice-related elements individually
    // CRITICAL: Only remove Foundry's dice-result, NOT our custom one inside .wod-initiative-card
    messageElement.find('.dice-result').each(function() {
        const $el = $(this);
        // Skip if it's inside our custom initiative card
        if ($el.closest('.wod-initiative-card').length || $el.closest('.wod-initiative-roll').length) {
            return; // Skip this element
        }
        $el.remove();
    });
    
    messageElement.find('.dice-formula').remove();
    messageElement.find('.dice-total').remove();
    messageElement.find('.dice').not('.wod-initiative-card *').not('.wod-initiative-roll *').each(function() {
        if (!$(this).closest('.wod-initiative-card').length && !$(this).closest('.wod-initiative-roll').length) {
            $(this).remove();
        }
    });
    messageElement.find('.dice-formula-part').remove();
    messageElement.find('.dice-rolls').remove();
    messageElement.find('.dice-tooltip').remove();
    
    // Remove any elements with dice-related classes (be very specific)
    messageElement.find('[class*="dice-roll"]').not('.wod-initiative-card').not('.wod-initiative-card *').not('.wod-initiative-roll').not('.wod-initiative-roll *').each(function() {
        $(this).remove();
    });
    messageElement.find('[class*="dice-result"]').not('.wod-initiative-card').not('.wod-initiative-card *').not('.wod-initiative-roll').not('.wod-initiative-roll *').remove();
    messageElement.find('[class*="dice-formula"]').not('.wod-initiative-card').not('.wod-initiative-card *').not('.wod-initiative-roll').not('.wod-initiative-roll *').remove();
    
    // Get message content container
    const messageContent = messageElement.find('.message-content');
    if (messageContent.length > 0) {
        // Remove ALL direct children that are dice-related or just numbers
        messageContent.children().each(function() {
            const $child = $(this);
            const childClasses = this.className || '';
            
            // Keep our custom breakdown and message header
            if ($child.hasClass('wod-initiative-card') || $child.hasClass('wod-initiative-roll') || $child.hasClass('message-header')) {
                return;
            }
            
            // Remove if it has ANY dice-related classes
            if (childClasses.includes('dice') || 
                childClasses.includes('dice-roll') ||
                childClasses.includes('dice-result') ||
                $child.find('.dice').length > 0 ||
                $child.find('.dice-roll').length > 0) {
                $child.remove();
                return;
            }
            
            // Remove if it's just a number
            const text = $child.text().trim();
            if (/^\d+$/.test(text) && $child.children().length === 0) {
                $child.remove();
            }
        });
        
        // Also check for text nodes with just numbers
        messageContent.contents().each(function() {
            if (this.nodeType === 3) { // Text node
                const text = $(this).text().trim();
                if (/^\d+$/.test(text)) {
                    $(this).remove();
                }
            }
        });
    }
    
    // Also check the entire message for any remaining dice elements
    messageElement.find('*').each(function() {
        const $el = $(this);
        const classes = this.className || '';
        const text = $el.text().trim();
        
        // Skip if it's part of our custom breakdown
        if ($el.closest('.wod-initiative-card').length || $el.closest('.wod-initiative-roll').length) return;
        
        // Remove if it has dice-related classes
        if (classes.includes('dice')) {
            $el.remove();
            return;
        }
        
        // Remove if it's a simple div/span with just a number (likely the roll result)
        if (($el.is('div') || $el.is('span')) && 
            /^\d+$/.test(text) && 
            $el.children().length === 0) {
            $el.remove();
        }
    });
}

// Hook to clean up DOM after chat message is rendered (using new API)
Hooks.on("renderChatMessageHTML", (message, html, data) => {
    // Add actor-type class for chat theme CSS variables (STORY-055)
    const actorType = message.speaker?.actor
        ? game.actors.get(message.speaker.actor)?.type?.toLowerCase()
        : null;
    if (actorType) {
        html.classList.add(`actor-type-${actorType}`);
    }

    // Convert HTMLElement to jQuery for easier manipulation
    const $html = $(html);

    // Check if this message has our custom initiative breakdown
    const initiativeRoll = $html.find('.wod-initiative-card, .wod-initiative-roll');
    if (initiativeRoll.length > 0) {
        // Use native DOM manipulation for more reliable removal
        const diceRollElements = html.querySelectorAll('.dice-roll');
        diceRollElements.forEach((el) => {
            // Make sure it's not part of our custom breakdown
            if (!el.closest('.wod-initiative-card') && !el.closest('.wod-initiative-roll')) {
                el.remove();
            }
        });
        
        // Now use jQuery for the rest
        cleanupInitiativeRollDisplay($html);
        
        // Set up a single delayed cleanup and MutationObserver
        const messageElement = html;
        if (messageElement) {
            // Single delayed cleanup after a short delay (for elements added by Dice So Nice, etc.)
            const cleanupTimeout = setTimeout(() => {
                const diceRollElements = html.querySelectorAll('.dice-roll');
                diceRollElements.forEach((el) => {
                    if (!el.closest('.wod-initiative-card') && !el.closest('.wod-initiative-roll')) {
                        el.remove();
                    }
                });
                cleanupInitiativeRollDisplay($html);
            }, 300);
            
            // MutationObserver to catch elements added dynamically
            let observerActive = true;
            const observer = new MutationObserver((mutations) => {
                if (!observerActive) return;
                
                let shouldCleanup = false;
                mutations.forEach((mutation) => {
                    if (mutation.addedNodes.length > 0) {
                        mutation.addedNodes.forEach((node) => {
                            if (node.nodeType === 1) { // Element node
                                if (node.classList?.contains('dice') || 
                                    node.classList?.contains('dice-roll') || 
                                    node.classList?.contains('dice-result') ||
                                    node.querySelector('.dice') ||
                                    node.querySelector('.dice-roll')) {
                                    shouldCleanup = true;
                                }
                            }
                        });
                    }
                });
                
                if (shouldCleanup) {
                    const diceRollElements = html.querySelectorAll('.dice-roll');
                    diceRollElements.forEach((el) => {
                        if (!el.closest('.wod-initiative-card') && !el.closest('.wod-initiative-roll')) {
                            el.remove();
                        }
                    });
                    cleanupInitiativeRollDisplay($html);
                }
            });
            
            observer.observe(messageElement, {
                childList: true,
                subtree: true
            });
            
            // Clean up observer and timeout after a delay
            setTimeout(() => {
                observerActive = false;
                observer.disconnect();
                clearTimeout(cleanupTimeout);
            }, 2000);
        }
    }
});

// Legacy hook for backwards compatibility (will be removed in Foundry v15)
// Note: This hook is deprecated but Foundry still calls it
// We do nothing here to avoid double-processing - renderChatMessageHTML handles everything
Hooks.on("renderChatMessage", (message, html, data) => {
    // Intentionally empty - renderChatMessageHTML does all the work
    // Calling it here would cause double-processing
});

Hooks.on("createActor", async (actor, options, userId) => {
    // Check core effects when a new actor is created (single writer: active GM)
    if (!game.users.activeGM?.isSelf) return;
    if (game.wod?.coreEffectsManager) {
        await game.wod.coreEffectsManager.checkAndApplyCoreEffects(actor);
    }
});

// ==================== Copy-Paste Trigger Sanitization ====================
// When tiles, regions, or walls are copy-pasted, sanitize their WoD triggers:
// - Generate new trigger IDs (prevent conflicts with original)
// - Clear element-specific IDs (stale references to doors, tiles, etc.)

/**
 * Sanitize triggers on a newly created document (copy-paste).
 * Only runs when the document has existing triggers (i.e. was copied from another).
 * @param {Document} doc - The pre-create document
 * @param {Object} data - The creation data
 * @param {Object} options - Creation options
 */
function _sanitizeCopiedTriggers(doc, data, options) {
    // Check both the source data and the document for triggers
    const triggers = data?.flags?.wodsystem?.triggers 
        || doc.getFlag?.('wodsystem', 'triggers');
    if (!Array.isArray(triggers) || triggers.length === 0) return;

    const sanitized = triggers.map(trigger => {
        const t = foundry.utils.deepClone(trigger);

        // New unique ID for the copied trigger
        t.id = foundry.utils.randomID();

        // Clear anchor documentId (will be the new document)
        if (t.anchor) {
            t.anchor.documentId = null;
        }

        // Clear element-specific IDs in actions so user can re-pick targets
        for (const outcome of ['always', 'success', 'failure']) {
            if (!Array.isArray(t.actions?.[outcome])) continue;
            for (const action of t.actions[outcome]) {
                if (action.target && typeof action.target === 'object') {
                    if (action.target.elementId) action.target.elementId = '';
                }
                // Legacy fields
                if (action.tileId) action.tileId = '';
                if (typeof action.target === 'string') action.target = '';
            }
        }

        // Clear target filter specific IDs
        if (t.trigger?.targetFilter?.ids) {
            t.trigger.targetFilter.ids = '';
        }

        return t;
    });

    // Use updateSource (Foundry v11+ recommended API for preCreate hooks)
    doc.updateSource({ 'flags.wodsystem.triggers': sanitized });
}

for (const hookName of ['preCreateTile', 'preCreateRegion', 'preCreateWall']) {
    Hooks.on(hookName, (doc, data, options) => {
        try {
            _sanitizeCopiedTriggers(doc, data, options);
        } catch (error) {
            console.error(`WoD Triggers | Error sanitizing copied triggers on ${hookName}:`, error);
        }
    });
}

// ==================== Non-Actor Effect Event Hooks ====================
// Fire trigger events when flag-based effects change on scene documents

/**
 * Helper: detect appliedEffects flag changes and fire trigger events
 * @param {Document} doc - The updated document
 * @param {Object} changes - The update delta
 * @param {string} docType - Document type label for logging
 */
function _checkFlagEffectChanges(doc, changes) {
    const flagChanges = changes?.flags?.wodsystem;
    if (!flagChanges || !('appliedEffects' in flagChanges)) return;
    
    const triggerManager = game.wod?.triggerManager;
    if (!triggerManager) return;
    
    const newEffects = flagChanges.appliedEffects || [];
    const oldEffects = doc._priorAppliedEffects || [];
    
    // Detect added effects
    const added = newEffects.filter(ne => !oldEffects.some(oe => oe.templateId === ne.templateId));
    for (const effect of added) {
        Hooks.callAll('wodEffectApplied', doc, effect);
    }
    
    // Detect removed effects
    const removed = oldEffects.filter(oe => !newEffects.some(ne => ne.templateId === oe.templateId));
    for (const effect of removed) {
        Hooks.callAll('wodEffectRemoved', doc, effect);
    }
}

// Cache prior effects before update so we can diff
for (const hookName of ['preUpdateWall', 'preUpdateTile', 'preUpdateRegion', 'preUpdateScene']) {
    Hooks.on(hookName, (doc, changes) => {
        if (changes?.flags?.wodsystem && 'appliedEffects' in changes.flags.wodsystem) {
            doc._priorAppliedEffects = doc.getFlag('wodsystem', 'appliedEffects') || [];
        }
    });
}

// Fire events after update
for (const hookName of ['updateWall', 'updateTile', 'updateRegion', 'updateScene']) {
    Hooks.on(hookName, (doc, changes) => {
        _checkFlagEffectChanges(doc, changes);
    });
}

// Also check when an actor is loaded (ready hook)
// PROP-016 (19-3): the GM's remembered book picks, into the Effect catalog
Hooks.once("ready", () => WodSettings.syncBookRulings());

Hooks.on("ready", async () => {
    // Single writer: only the active GM reconciles core effects on world load
    if (!game.users.activeGM?.isSelf) return;
    if (game.wod?.coreEffectsManager) {
        // Check ALL actors for core effects (players, NPCs, creatures, etc.)
        for (const actor of game.actors) {
            await game.wod.coreEffectsManager.checkAndApplyCoreEffects(actor);
        }
    }
});

// STORY-10.1: Specialty migration — progressive migration on login
// STORY-11.9 / STORY-11.10: Weapon fields migration — back-fills auto_capable / rate / weapon_category
Hooks.on("ready", async () => {
    try {
        if (game.user.isGM) {
            // GM: run deep validation across ALL world actors, trigger cutover if 100%
            const allActors = Array.from(game.actors);
            await runGmValidationPass(allActors);
            await runGmWeaponValidationPass(allActors);

            // STORY-11.10 (AC9): compendium-import assertion — warn loudly about any
            // actor-embedded weapon that doesn't carry a valid `weapon_category` after
            // migration. Catches datasource authoring mistakes that would otherwise
            // cause the weapon to be invisible to attack-melee / attack-ranged gates.
            const VALID_WEAPON_CATEGORIES = new Set([
                "melee-axe", "melee-blade", "melee-club", "melee-fist",
                "melee-improvised", "melee-whip",
                "ranged-gun", "ranged-bow", "ranged-thrown", "ranged-military",
            ]);
            for (const actor of allActors) {
                for (const item of actor.items ?? []) {
                    if (item.type !== "weapon") continue;
                    const cat = item.system?.weapon_category;
                    if (!VALID_WEAPON_CATEGORIES.has(cat)) {
                        console.warn(
                            `[WoD] Weapon "${item.name}" on actor "${actor.name}" has invalid weapon_category "${cat}". ` +
                            `Combat will treat this weapon as unclassified (attack-melee / attack-ranged will not offer it).`
                        );
                    }
                }
            }
        } else {
            // Player: migrate only their owned actors
            const ownedActors = game.actors.filter(a => a.isOwner);
            await runPlayerMigration(ownedActors);
            await runPlayerWeaponMigration(ownedActors);
        }
    } catch (e) {
        console.error("[WoD Migration] Error:", e);
    }
});
