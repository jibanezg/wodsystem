# WoD System — Claude Code Project Context

## What This Is

A FoundryVTT v13 game system for World of Darkness (Mage: The Ascension 20th Anniversary Edition). It implements character sheets, a full combat system, magic/Paradox, items/inventory, and GM tools.

## Project Structure

```
wodsystem.js          — Entry point (Foundry init/ready hooks, global registrations)
template.json         — Actor/Item data schema (NOT yet TypeDataModel)
system.json           — Foundry system manifest
module/               — All JS source code
  actor/              — Actor sheets and data models
  apps/               — Dialogs and application windows
  combat/             — Combat system (resolvers, handlers, managers, UI)
  effects/            — Effect registry and providers
  hooks/              — Foundry hook handlers
  items/              — Item schema and resource gates
  migration/          — Data migration framework
  services/           — Singleton services (triggers, minimap, tokens, etc.)
  settings/           — WodSettings centralized settings
  ui/                 — UI components (login splash, trigger tabs)
  character-creation/ — Character creation wizards
  dice/               — WodDicePool (registered as Foundry global)
styles/               — CSS (core variables + per-creature theme files)
templates/            — Handlebars templates
lang/                 — i18n (en.json) — keys use camelCase
test/                 — Vitest unit + integration tests (1051 tests, 66 files)
docs/                 — BMAD artifacts (gitignored — local only, ADR-018)
datasource/           — Copyrighted M20 source data (gitignored — local only)
packs/                — Compendium packs (*.db gitignored when compiled)
_bmad/                — BMad Method v6.3.0 module configuration
```

## Key Architecture Rules

These are LOAD-BEARING decisions. Do not violate them.

- **ADR-017**: Players NEVER control difficulty. System computes all roll parameters. GM Intercept toggle pauses before every roll when ON; spell casts always intercept.
- **ADR-018**: Two-tier distribution. Public repo = free Dark Pack compliant BYOD (no M20 data shipped). `datasource/`, `docs/`, `packs/*.db` are gitignored.
- **ADR-019**: Capability-based gates. Domain classes NEVER check `actor.type`, sphere names, or attribute names. They read `snapshot.capabilities.*` flags from CombatSnapshot. Actor type checks only for routing (WodCombatManager) and UI (sheets).
- **ADR-024**: Combat declarations stored on `Actor.flags` (not `Combat.flags`) because players can write to their own Actor. No sockets needed.

## Technical Notes

- **WodDicePool** is a Foundry global (registered in `wodsystem.js` init hook). Domain classes use it without import. Tests mock it as `global.WodDicePool`.
- **Services** live on `game.wod`: TriggerManager, MinimapManager, WodTokenManager, GameDataService, StatusEffectManager, CoreEffectsManager, EquipmentEffectsManager.
- **i18n convention**: `WODSYSTEM.Settings.{camelCaseKey}.Name/.Hint` — keys in en.json use camelCase.
- **Actor types**: Mortal, Mage, Technocrat, Spirit, Demon, Earthbound (+ NPC variants).
- **Existing dialogs** use old `Application` class; new combat dialogs use `ApplicationV2`.
- **Strangler Fig pattern**: wrap/replace/retire, never full rewrites.

## BMAD Method Status

- **PRD**: `docs/bmad/prd.md` (complete)
- **Architecture (SDD)**: `docs/bmad/architecture.md` (complete, authoritative)
- **ADRs**: 25 locked decisions in `docs/bmad/decisions/`
- **Stories**: 82 stories across 7 epics + integration epic. 80 Done, 2 Approved (026, 028 — gated on play-testing).
- **Rules**: 9 reference docs in `docs/bmad/rules/`
- **Checkpoint Registry**: `docs/bmad/CHECKPOINT.md`
- **Stories Index**: `docs/bmad/stories/_INDEX.md` (authoritative status tracker)

## Testing

```bash
npx vitest run           # Run all tests
npx vitest run test/unit # Unit tests only
npx vitest run test/integration # Integration tests only
```

**Integration test standard (Epic 8/9 retro):** Integration tests MUST call public entry points (`resolveRound`, `resolveAction`, `queueAction`) — the same methods the UI calls. Tests that bypass entry points and call domain classes directly are unit tests, not integration tests. This rule exists because 14 production features were dead code despite 1051 passing unit tests.

## What NOT To Do

- Do not ship copyrighted M20 content in the public repo
- Do not check `actor.type` in domain/combat classes (use capabilities)
- Do not auto-commit — user commits manually
- Do not start Epic 7 migration stories (026, 028) until play-testing is complete
