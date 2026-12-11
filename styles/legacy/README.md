# Legacy CSS Bundle (STORY-11.11 Phase 0)

This directory holds a **frozen snapshot** of every CSS file under `styles/` as of **2026-04-26**, taken before Phase 1 of the character-sheet CSS cleanup begins.

## Purpose

The `useLegacyStylesheets` setting (registered in `WodSettings`) injects every file in this directory as `<link rel="stylesheet">` tags **after** the regular system.json bundle loads. CSS later in the document wins ties of equal specificity, so injecting these files restores pre-cleanup behavior on demand.

## When to use it

If a user enables `useLegacyStylesheets` in the WoD system settings:
- **Before any Phase 1+ changes ship:** the flag is a no-op (legacy is identical to live).
- **After Phase 1+ changes ship:** the flag rolls back the cleanup so the user sees the pre-cleanup CSS again.

## When to remove this directory

Per STORY-11.11 AC6, the legacy bundle stays available **for at least one major version cycle** after the cleanup completes. After that, this directory and the setting can be retired in a follow-up story.

## What's inside

| File | Source |
|---|---|
| `variables.css` | `styles/core/variables.css` |
| `mortal-sheet.css` | `styles/mortal-sheet.css` |
| `mortal.css`, `mage.css`, `technocrat.css`, `spirit.css`, `demon.css`, `earthbound.css` | `styles/themes/{type}.css` |
| `visual-polish.css`, `foundry-dialog-override.css` | `styles/themes/*.css` |
| `equipment-effects-styles.css`, `equipment-overrides.css`, `equipment-effects-dialog.css` | `styles/themes/*.css` |
| `demon-sheet-overrides.css`, `demon-wizard-overrides.css` | `styles/themes/*.css` |
| `quintessence-paradox-wheel.css`, `minimap.css`, `status-effect-manager.css`, `trigger-config.css` | `styles/themes/*.css` |
| `character-wizard.css`, `reference-system.css`, `combat-tracker.css` | `styles/*.css` |

22 files. Same order as `system.json:styles[]` so the override cascade matches.

## Do not edit

These files are a **frozen reference**. Edit the live files in `styles/` (and `styles/themes/`, `styles/core/`); never the copies here. If you need to update the legacy snapshot, replace the entire bundle in one operation and document why in the STORY-11.11 spec or a related ADR.
