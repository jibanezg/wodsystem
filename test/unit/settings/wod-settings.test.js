import { WodSettings } from '../../../module/settings/wod-settings.js';

describe('WodSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('register()', () => {
    it('registers exactly 28 settings (incl. sheetRollWoundPenalties, recordRolls, bookRulings, bitOfSpirit, followTurn)', () => {
      WodSettings.register();
      expect(game.settings.register).toHaveBeenCalledTimes(28);
    });

    // STORY-11.11 Phase 0: legacy stylesheet rollback flag
    it('registers useLegacyStylesheets (Boolean, false, client-scoped)', () => {
      WodSettings.register();
      expect(game.settings.register).toHaveBeenCalledWith(
        "wodsystem",
        "useLegacyStylesheets",
        expect.objectContaining({
          type: Boolean,
          default: false,
          scope: "client",
          config: true,
        })
      );
    });

    // STORY-12.3: useNewUI global flag
    it('registers useNewUI (Boolean, false, client-scoped)', () => {
      WodSettings.register();
      expect(game.settings.register).toHaveBeenCalledWith(
        "wodsystem",
        "useNewUI",
        expect.objectContaining({
          type: Boolean,
          default: false,
          scope: "client",
          config: true,
        })
      );
    });

    // Core
    it('registers swiftMode (Boolean, false)', () => {
      WodSettings.register();
      expect(game.settings.register).toHaveBeenCalledWith(
        'wodsystem', 'swiftMode',
        expect.objectContaining({ type: Boolean, default: false })
      );
    });

    it('registers autoRerollInitiative (Boolean, true)', () => {
      WodSettings.register();
      expect(game.settings.register).toHaveBeenCalledWith(
        'wodsystem', 'autoRerollInitiative',
        expect.objectContaining({ type: Boolean, default: true })
      );
    });

    it('registers timerEnabled (Boolean, false)', () => {
      WodSettings.register();
      expect(game.settings.register).toHaveBeenCalledWith(
        'wodsystem', 'timerEnabled',
        expect.objectContaining({ type: Boolean, default: false })
      );
    });

    it('registers timerDuration (Number, 60)', () => {
      WodSettings.register();
      expect(game.settings.register).toHaveBeenCalledWith(
        'wodsystem', 'timerDuration',
        expect.objectContaining({ type: Number, default: 60, range: { min: 15, max: 300, step: 15 } })
      );
    });

    it('registers defenseTimeout (Number, 30)', () => {
      WodSettings.register();
      expect(game.settings.register).toHaveBeenCalledWith(
        'wodsystem', 'defenseTimeout',
        expect.objectContaining({ type: Number, default: 30 })
      );
    });

    // Damage & Soak
    it('registers cinematicDamage (Boolean, false)', () => {
      WodSettings.register();
      expect(game.settings.register).toHaveBeenCalledWith(
        'wodsystem', 'cinematicDamage',
        expect.objectContaining({ type: Boolean, default: false })
      );
    });

    it('registers weaponLengthEnabled (Boolean, false)', () => {
      WodSettings.register();
      expect(game.settings.register).toHaveBeenCalledWith(
        'wodsystem', 'weaponLengthEnabled',
        expect.objectContaining({ type: Boolean, default: false })
      );
    });

    // Combat Actions
    it('registers mookRules (Boolean, false)', () => {
      WodSettings.register();
      expect(game.settings.register).toHaveBeenCalledWith(
        'wodsystem', 'mookRules',
        expect.objectContaining({ type: Boolean, default: false })
      );
    });

    it('registers stuntsEnabled (Boolean, false)', () => {
      WodSettings.register();
      expect(game.settings.register).toHaveBeenCalledWith(
        'wodsystem', 'stuntsEnabled',
        expect.objectContaining({ type: Boolean, default: false })
      );
    });

    // Recovery
    it('registers patchEmUpEnabled (Boolean, false)', () => {
      WodSettings.register();
      expect(game.settings.register).toHaveBeenCalledWith(
        'wodsystem', 'patchEmUpEnabled',
        expect.objectContaining({ type: Boolean, default: false })
      );
    });

    // Magick
    it('registers hollywoodReality (Boolean, false)', () => {
      WodSettings.register();
      expect(game.settings.register).toHaveBeenCalledWith(
        'wodsystem', 'hollywoodReality',
        expect.objectContaining({ type: Boolean, default: false })
      );
    });

    it('registers advancedCountermagickEnabled (Boolean, false)', () => {
      WodSettings.register();
      expect(game.settings.register).toHaveBeenCalledWith(
        'wodsystem', 'advancedCountermagickEnabled',
        expect.objectContaining({ type: Boolean, default: false })
      );
    });

    it('registers magickDodgeEnabled (Boolean, false)', () => {
      WodSettings.register();
      expect(game.settings.register).toHaveBeenCalledWith(
        'wodsystem', 'magickDodgeEnabled',
        expect.objectContaining({ type: Boolean, default: false })
      );
    });

    // Spatial
    it('registers spatialAwarenessEnabled (Boolean, true)', () => {
      WodSettings.register();
      expect(game.settings.register).toHaveBeenCalledWith(
        'wodsystem', 'spatialAwarenessEnabled',
        expect.objectContaining({ type: Boolean, default: true })
      );
    });

    it('registers tokenFacingEnabled (Boolean, true)', () => {
      WodSettings.register();
      expect(game.settings.register).toHaveBeenCalledWith(
        'wodsystem', 'tokenFacingEnabled',
        expect.objectContaining({ type: Boolean, default: true })
      );
    });

    // Narrative
    it('registers psychologicalAftermath (Boolean, false)', () => {
      WodSettings.register();
      expect(game.settings.register).toHaveBeenCalledWith(
        'wodsystem', 'psychologicalAftermath',
        expect.objectContaining({ type: Boolean, default: false })
      );
    });
  });

  describe('getters', () => {
    it('swiftMode reads from game.settings', () => {
      game.settings.get.mockReturnValueOnce(true);
      expect(WodSettings.swiftMode).toBe(true);
      expect(game.settings.get).toHaveBeenCalledWith('wodsystem', 'swiftMode');
    });

    it('autoRerollInitiative reads from game.settings', () => {
      game.settings.get.mockReturnValueOnce(true);
      expect(WodSettings.autoRerollInitiative).toBe(true);
      expect(game.settings.get).toHaveBeenCalledWith('wodsystem', 'autoRerollInitiative');
    });

    it('timerEnabled reads from game.settings', () => {
      game.settings.get.mockReturnValueOnce(false);
      expect(WodSettings.timerEnabled).toBe(false);
    });

    it('timerDuration reads from game.settings', () => {
      game.settings.get.mockReturnValueOnce(60);
      expect(WodSettings.timerDuration).toBe(60);
    });

    it('defenseTimeout reads from game.settings', () => {
      game.settings.get.mockReturnValueOnce(30);
      expect(WodSettings.defenseTimeout).toBe(30);
    });

    it('mookRules reads from game.settings', () => {
      game.settings.get.mockReturnValueOnce(true);
      expect(WodSettings.mookRules).toBe(true);
    });

    it('hollywoodReality reads from game.settings', () => {
      game.settings.get.mockReturnValueOnce(false);
      expect(WodSettings.hollywoodReality).toBe(false);
    });

    it('spatialAwarenessEnabled reads from game.settings', () => {
      game.settings.get.mockReturnValueOnce(true);
      expect(WodSettings.spatialAwarenessEnabled).toBe(true);
    });

    it('psychologicalAftermath reads from game.settings', () => {
      game.settings.get.mockReturnValueOnce(false);
      expect(WodSettings.psychologicalAftermath).toBe(false);
    });

    it('useNewUI reads from game.settings', () => {
      game.settings.get.mockReturnValueOnce(true);
      expect(WodSettings.useNewUI).toBe(true);
      expect(game.settings.get).toHaveBeenCalledWith('wodsystem', 'useNewUI');
    });
  });
});

describe('WodSettings — book rulings (PROP-016, 19-3)', () => {
  it('registers bookRulings as a hidden world Object setting that syncs the catalog on change', () => {
    game.settings.register = vi.fn();
    WodSettings.register();
    const call = game.settings.register.mock.calls.find(c => c[1] === 'bookRulings');
    expect(call[2]).toMatchObject({ scope: 'world', config: false, type: Object, default: {} });
    expect(typeof call[2].onChange).toBe('function');
  });
});
