import { WodCombatSettingsDialog } from '../../../module/combat/ui/wod-combat-settings-dialog.js';
import { WodSettings } from '../../../module/settings/wod-settings.js';

beforeEach(() => {
  vi.clearAllMocks();
  WodCombatSettingsDialog.close();
  game.user.isGM = true;
});

describe('WodCombatSettingsDialog', () => {

  describe('SECTIONS', () => {
    it('has 7 sections', () => {
      expect(WodCombatSettingsDialog.SECTIONS).toHaveLength(7);
    });

    it('covers all 20 setting keys (incl. sheetRollWoundPenalties)', () => {
      const keys = WodCombatSettingsDialog.getAllSettingKeys();
      expect(keys).toHaveLength(20);
    });

    it('section labels are correct', () => {
      const labels = WodCombatSettingsDialog.SECTIONS.map(s => s.label);
      expect(labels).toEqual([
        "Core", "Damage & Soak", "Combat Actions", "Recovery",
        "Magick", "Spatial Awareness", "Narrative",
      ]);
    });

    it('defenseTimeout is type number (not checkbox)', () => {
      const core = WodCombatSettingsDialog.SECTIONS[0];
      const timeout = core.settings.find(s => s.key === "defenseTimeout");
      expect(timeout.type).toBe("number");
    });
  });

  describe('open()', () => {
    it('returns an instance', () => {
      const dialog = WodCombatSettingsDialog.open();
      expect(dialog).not.toBeNull();
    });

    it('single-instance: calling twice returns same object', () => {
      const d1 = WodCombatSettingsDialog.open();
      const d2 = WodCombatSettingsDialog.open();
      expect(d1).toBe(d2);
    });

    it('returns null for non-GM users', () => {
      game.user.isGM = false;
      const dialog = WodCombatSettingsDialog.open();
      expect(dialog).toBeNull();
    });
  });

  describe('close()', () => {
    it('clears instance reference', () => {
      WodCombatSettingsDialog.open();
      expect(WodCombatSettingsDialog.instance).not.toBeNull();

      WodCombatSettingsDialog.close();
      expect(WodCombatSettingsDialog.instance).toBeNull();
    });
  });

  describe('onSettingChange()', () => {
    it('calls game.settings.set with correct key/value', async () => {
      await WodCombatSettingsDialog.onSettingChange("stuntsEnabled", true);
      expect(game.settings.set).toHaveBeenCalledWith("wodsystem", "stuntsEnabled", true);
    });

    it('handles number values', async () => {
      await WodCombatSettingsDialog.onSettingChange("defenseTimeout", 45);
      expect(game.settings.set).toHaveBeenCalledWith("wodsystem", "defenseTimeout", 45);
    });
  });

  describe('Settings registration alignment', () => {
    it('all dialog keys are registered by WodSettings', () => {
      WodSettings.register();
      const dialogKeys = WodCombatSettingsDialog.getAllSettingKeys();

      for (const key of dialogKeys) {
        expect(game.settings.register).toHaveBeenCalledWith(
          'wodsystem', key, expect.any(Object)
        );
      }
    });
  });
});
